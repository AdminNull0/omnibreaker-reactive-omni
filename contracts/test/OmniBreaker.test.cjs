const { expect } = require("chai");
const { ethers, network } = require("hardhat");

const SYSTEM_ADDR = "0x8888888888888888888888888888888888888888";
const ORIGIN_CHAIN_ID = 84532n; // Base Sepolia
const DEST_CHAIN_ID = 1301n;   // Unichain Sepolia

async function expectCustomError(txPromise, contract, expectedName) {
  let failed = false;
  try {
    const tx = await txPromise;
    await tx.wait();
  } catch (err) {
    failed = true;
    const rawData = err?.data?.data || err?.data || err?.info?.error?.data;
    if (typeof rawData === "string" && rawData.startsWith("0x")) {
      const parsed = contract.interface.parseError(rawData);
      expect(parsed?.name, `Expected custom error ${expectedName}, got ${parsed?.name}`).to.equal(expectedName);
      return;
    }
    expect(String(err.message)).to.include(expectedName);
    return;
  }
  expect(failed, `Expected revert ${expectedName} but transaction succeeded`).to.equal(true);
}

describe("OmniBreaker End-to-End Reactive Omni Suite", function () {
  let owner, lpUser, attacker;
  let tokenA, tokenB, pool, reactive, vault, systemHarness, callbackProxy;

  async function installSystemHarness() {
    const HarnessFactory = await ethers.getContractFactory("ReactiveSystemHarness");
    const deployedHarness = await HarnessFactory.deploy();
    await deployedHarness.waitForDeployment();
    const runtimeCode = await ethers.provider.getCode(await deployedHarness.getAddress());
    await network.provider.send("hardhat_setCode", [SYSTEM_ADDR, runtimeCode]);
    await network.provider.send("hardhat_setBalance", [
      SYSTEM_ADDR,
      "0x56BC75E2D63100000",
    ]);
    return await ethers.getContractAt("ReactiveSystemHarness", SYSTEM_ADDR);
  }

  async function forwardLatestPoolLogToReactiveAndRelay() {
    const poolAddr = await pool.getAddress();
    const filter = pool.filters.PoolStateUpdated();
    const events = await pool.queryFilter(filter, "latest");
    expect(events.length > 0).to.equal(true);

    const ev = events[events.length - 1];
    const logRecord = {
      chainId: ORIGIN_CHAIN_ID,
      contractAddress: poolAddr,
      topic0: BigInt(ev.topics[0]),
      topic1: ev.topics[1] ? BigInt(ev.topics[1]) : 0n,
      topic2: ev.topics[2] ? BigInt(ev.topics[2]) : 0n,
      topic3: ev.topics[3] ? BigInt(ev.topics[3]) : 0n,
      data: ev.data,
      blockNumber: BigInt(ev.blockNumber),
      opCode: 0n,
      blockHash: BigInt(ev.blockHash),
      txHash: BigInt(ev.transactionHash),
      logIndex: BigInt(ev.index),
    };

    const prevCallbackCount = await systemHarness.getCallbackCount();

    await network.provider.request({
      method: "hardhat_impersonateAccount",
      params: [SYSTEM_ADDR],
    });
    const sysSigner = await ethers.getSigner(SYSTEM_ADDR);
    const tx = await reactive.connect(sysSigner).react(logRecord);
    await tx.wait();
    await network.provider.request({
      method: "hardhat_stopImpersonatingAccount",
      params: [SYSTEM_ADDR],
    });

    const newCallbackCount = await systemHarness.getCallbackCount();
    if (newCallbackCount > prevCallbackCount) {
      const cfg = await systemHarness.getCallback(newCallbackCount - 1n);
      await callbackProxy.relayCallback(
        await reactive.getAddress(),
        cfg.recipient,
        cfg.gasLimit,
        cfg.payload
      );
      return true;
    }
    return false;
  }

  beforeEach(async function () {
    [owner, lpUser, attacker] = await ethers.getSigners();
    systemHarness = await installSystemHarness();

    const ProxyFactory = await ethers.getContractFactory("CallbackProxyHarness");
    callbackProxy = await ProxyFactory.deploy();
    await callbackProxy.waitForDeployment();

    const TokenFactory = await ethers.getContractFactory("OmniToken");
    tokenA = await TokenFactory.deploy("Omni ETH", "oETH", ethers.parseEther("100000"), ethers.parseEther("20"));
    tokenB = await TokenFactory.deploy("Omni USD", "oUSD", ethers.parseEther("200000000"), ethers.parseEther("40000"));

    const PoolFactory = await ethers.getContractFactory("OmniPool");
    pool = await PoolFactory.deploy(await tokenA.getAddress(), await tokenB.getAddress());

    const ReactiveFactory = await ethers.getContractFactory("OmniBreakerReactive");
    reactive = await ReactiveFactory.deploy({ value: ethers.parseEther("1") });

    const VaultFactory = await ethers.getContractFactory("ContagionShieldVault");
    vault = await VaultFactory.deploy(
      await callbackProxy.getAddress(),
      await reactive.getAddress(),
      owner.address,
      { value: ethers.parseEther("0.5") }
    );

    await reactive.configureAndSubscribe(
      ORIGIN_CHAIN_ID,
      await pool.getAddress(),
      DEST_CHAIN_ID,
      await vault.getAddress(),
      300_000
    );

    await tokenA.approve(await pool.getAddress(), ethers.MaxUint256);
    await tokenB.approve(await pool.getAddress(), ethers.MaxUint256);
    await pool.seedLiquidity(ethers.parseEther("100"), ethers.parseEther("200000"));
    await forwardLatestPoolLogToReactiveAndRelay();

    await vault.connect(lpUser).deposit({ value: ethers.parseEther("10") });
  });

  it("registers subscription on SYSTEM 0x8888...8888 and initializes EWMA cleanly", async function () {
    expect(await systemHarness.getSubscriptionCount()).to.equal(1n);
    const sub = await systemHarness.subscriptions(0);
    expect(sub.subscriber).to.equal(await reactive.getAddress());
    expect(sub.chainId).to.equal(ORIGIN_CHAIN_ID);
    expect(sub.targetContract).to.equal(await pool.getAddress());
    expect(sub.active).to.equal(true);

    expect(await reactive.currentTier()).to.equal(0n);
    expect(await reactive.ewmaPriceE18()).to.equal(ethers.parseEther("2000"));
  });

  it("escalates GREEN -> AMBER -> RED, enforces real caps & freeze, and recovers via timestamp hysteresis", async function () {
    await network.provider.send("evm_increaseTime", [15]);
    await network.provider.send("evm_mine");
    await pool.swapAForB(ethers.parseEther("1"), 0);
    let triggered = await forwardLatestPoolLogToReactiveAndRelay();
    expect(triggered).to.equal(false);
    expect(await vault.currentTier()).to.equal(0n);

    await network.provider.send("evm_increaseTime", [20]);
    await network.provider.send("evm_mine");
    await pool.swapAForB(ethers.parseEther("2.5"), 0);
    triggered = await forwardLatestPoolLogToReactiveAndRelay();
    expect(triggered).to.equal(true);
    expect(await reactive.currentTier()).to.equal(1n);
    expect(await vault.currentTier()).to.equal(1n);
    expect(await vault.maxWithdrawBps()).to.equal(2000n);
    expect(await vault.exitFeeBps()).to.equal(150n);

    await expectCustomError(
      vault.connect(lpUser).withdraw(ethers.parseEther("5")),
      vault,
      "ExceedsAmberWithdrawCap"
    );

    await vault.connect(lpUser).withdraw(ethers.parseEther("2"));
    expect(await vault.balances(lpUser.address)).to.equal(ethers.parseEther("8"));

    await network.provider.send("evm_increaseTime", [2]);
    await network.provider.send("evm_mine");
    const ewmaBeforeRed = await reactive.ewmaPriceE18();
    await pool.removeLiquidity(3500);
    triggered = await forwardLatestPoolLogToReactiveAndRelay();
    expect(triggered).to.equal(true);
    expect(await reactive.currentTier()).to.equal(2n);
    expect(await vault.currentTier()).to.equal(2n);
    expect(await vault.circuitBroken()).to.equal(true);
    expect(await reactive.ewmaPriceE18()).to.equal(ewmaBeforeRed);

    await expectCustomError(
      vault.connect(lpUser).withdraw(ethers.parseEther("0.1")),
      vault,
      "CircuitBreakerActive"
    );

    await pool.swapBForA(ethers.parseEther("5000"), 0);
    await forwardLatestPoolLogToReactiveAndRelay();
    expect(await vault.currentTier()).to.equal(2n);

    await network.provider.send("evm_increaseTime", [35]);
    await network.provider.send("evm_mine");
    await pool.swapAForB(ethers.parseEther("0.05"), 0);
    await forwardLatestPoolLogToReactiveAndRelay();
    expect(await vault.currentTier()).to.equal(2n);

    await network.provider.send("evm_increaseTime", [5]);
    await network.provider.send("evm_mine");
    await pool.swapBForA(ethers.parseEther("100"), 0);
    triggered = await forwardLatestPoolLogToReactiveAndRelay();
    expect(triggered).to.equal(true);
    expect(await vault.currentTier()).to.equal(1n);
    expect(await vault.circuitBroken()).to.equal(false);

    await network.provider.send("evm_increaseTime", [35]);
    await network.provider.send("evm_mine");
    await pool.swapAForB(ethers.parseEther("0.05"), 0);
    await forwardLatestPoolLogToReactiveAndRelay();

    await network.provider.send("evm_increaseTime", [5]);
    await network.provider.send("evm_mine");
    await pool.swapBForA(ethers.parseEther("100"), 0);
    triggered = await forwardLatestPoolLogToReactiveAndRelay();
    expect(triggered).to.equal(true);
    expect(await vault.currentTier()).to.equal(0n);
    expect(await vault.maxWithdrawBps()).to.equal(10000n);
    expect(await vault.getHistoryCount()).to.equal(4n);

    await vault.connect(lpUser).withdraw(ethers.parseEther("8"));
    expect(await vault.balances(lpUser.address)).to.equal(0n);
  });

  it("blocks unauthorized react(), direct callback calls, spoofed reactive senders, and replayed sequences", async function () {
    const fakeLog = {
      chainId: ORIGIN_CHAIN_ID,
      contractAddress: await pool.getAddress(),
      topic0: 0n,
      topic1: 0n,
      topic2: 0n,
      topic3: 0n,
      data: "0x",
      blockNumber: 1n,
      opCode: 0n,
      blockHash: 1n,
      txHash: 1n,
      logIndex: 0n,
    };

    await expectCustomError(reactive.connect(attacker).react(fakeLog), reactive, "NotAuthorized");

    await expectCustomError(
      vault.connect(attacker).applyThreatPosture(await reactive.getAddress(), 2, 1000, 0, 100, 1),
      vault,
      "NotAuthorized"
    );

    const badPayload = vault.interface.encodeFunctionData("applyThreatPosture", [
      ethers.ZeroAddress,
      2,
      1000,
      0,
      100,
      1,
    ]);
    await expectCustomError(
      callbackProxy.relayCallback(attacker.address, await vault.getAddress(), 300_000, badPayload),
      callbackProxy,
      "CallbackExecutionFailed"
    );

    const validPayload = vault.interface.encodeFunctionData("applyThreatPosture", [
      ethers.ZeroAddress,
      1,
      350,
      0,
      100,
      1,
    ]);
    await callbackProxy.relayCallback(
      await reactive.getAddress(),
      await vault.getAddress(),
      300_000,
      validPayload
    );

    await expectCustomError(
      callbackProxy.relayCallback(
        await reactive.getAddress(),
        await vault.getAddress(),
        300_000,
        validPayload
      ),
      callbackProxy,
      "CallbackExecutionFailed"
    );
  });

  it("settles outstanding debt on ReactiveSystemHarness and CallbackProxyHarness", async function () {
    await systemHarness.setDebt(await reactive.getAddress(), ethers.parseEther("0.05"));
    await reactive.coverDebt();
    expect((await ethers.provider.getBalance(SYSTEM_ADDR)) > ethers.parseEther("100")).to.equal(true);

    await callbackProxy.setDebt(await vault.getAddress(), ethers.parseEther("0.02"));
    await vault.coverDebt();
    expect(await ethers.provider.getBalance(await callbackProxy.getAddress())).to.equal(
      ethers.parseEther("0.02")
    );
  });

  it("allows external judges to claim capped testnet tokens via claimFaucet()", async function () {
    await tokenA.connect(lpUser).claimFaucet(ethers.parseEther("10"));
    expect(await tokenA.balanceOf(lpUser.address)).to.equal(ethers.parseEther("10"));

    await expectCustomError(
      tokenA.connect(lpUser).claimFaucet(ethers.parseEther("25")),
      tokenA,
      "FaucetCapExceeded"
    );
  });
});
