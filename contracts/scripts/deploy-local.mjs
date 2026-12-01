import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ARTIFACTS = path.join(ROOT, "artifacts", "contracts");
const LOCAL_RPC = "http://127.0.0.1:8545";
const SYSTEM_ADDR = "0x8888888888888888888888888888888888888888";

function loadArtifact(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ARTIFACTS, relPath), "utf-8"));
}

async function main() {
  const provider = new ethers.JsonRpcProvider(LOCAL_RPC, 31337);
  const deployer = await provider.getSigner(0);
  const user = await provider.getSigner(1);

  const systemHarnessArt = loadArtifact("test-harness/ReactiveSystemHarness.sol/ReactiveSystemHarness.json");
  const proxyHarnessArt = loadArtifact("test-harness/CallbackProxyHarness.sol/CallbackProxyHarness.json");
  const tokenArt = loadArtifact("OmniToken.sol/OmniToken.json");
  const poolArt = loadArtifact("OmniPool.sol/OmniPool.json");
  const reactiveArt = loadArtifact("OmniBreakerReactive.sol/OmniBreakerReactive.json");
  const vaultArt = loadArtifact("ContagionShieldVault.sol/ContagionShieldVault.json");

  // Install ReactiveSystemHarness at 0x8888...8888 on the local Hardhat EVM
  const tempSysFactory = new ethers.ContractFactory(systemHarnessArt.abi, systemHarnessArt.bytecode, deployer);
  const tempSys = await tempSysFactory.deploy();
  await tempSys.waitForDeployment();
  const runtimeCode = await provider.getCode(await tempSys.getAddress());
  await provider.send("hardhat_setCode", [SYSTEM_ADDR, runtimeCode]);
  await provider.send("hardhat_setBalance", [SYSTEM_ADDR, "0x56BC75E2D63100000"]);
  const systemHarness = new ethers.Contract(SYSTEM_ADDR, systemHarnessArt.abi, deployer);

  const ProxyFactory = new ethers.ContractFactory(proxyHarnessArt.abi, proxyHarnessArt.bytecode, deployer);
  const proxy = await ProxyFactory.deploy();
  await proxy.waitForDeployment();
  const proxyAddr = await proxy.getAddress();

  const TokenFactory = new ethers.ContractFactory(tokenArt.abi, tokenArt.bytecode, deployer);
  const tokenA = await TokenFactory.deploy("Omni ETH", "oETH", ethers.parseEther("100000"), ethers.parseEther("20"));
  await tokenA.waitForDeployment();
  const tokenB = await TokenFactory.deploy("Omni USD", "oUSD", ethers.parseEther("200000000"), ethers.parseEther("40000"));
  await tokenB.waitForDeployment();

  const PoolFactory = new ethers.ContractFactory(poolArt.abi, poolArt.bytecode, deployer);
  const pool = await PoolFactory.deploy(await tokenA.getAddress(), await tokenB.getAddress());
  await pool.waitForDeployment();
  const poolAddr = await pool.getAddress();

  const ReactiveFactory = new ethers.ContractFactory(reactiveArt.abi, reactiveArt.bytecode, deployer);
  const reactive = await ReactiveFactory.deploy({ value: ethers.parseEther("2") });
  await reactive.waitForDeployment();
  const reactiveAddr = await reactive.getAddress();

  const VaultFactory = new ethers.ContractFactory(vaultArt.abi, vaultArt.bytecode, deployer);
  const vault = await VaultFactory.deploy(proxyAddr, reactiveAddr, await deployer.getAddress(), {
    value: ethers.parseEther("1"),
  });
  await vault.waitForDeployment();
  const vaultAddr = await vault.getAddress();

  await (await reactive.configureAndSubscribe(31337n, poolAddr, 31337n, vaultAddr, 300_000n)).wait();
  await (await tokenA.approve(poolAddr, ethers.MaxUint256)).wait();
  await (await tokenB.approve(poolAddr, ethers.MaxUint256)).wait();
  await (await pool.seedLiquidity(ethers.parseEther("100"), ethers.parseEther("200000"))).wait();
  await (await vault.connect(user).deposit({ value: ethers.parseEther("5") })).wait();

  async function pumpLatestPoolEvent() {
    const events = await pool.queryFilter(pool.filters.PoolStateUpdated(), -10);
    const ev = events[events.length - 1];
    const logRecord = {
      chainId: 31337n,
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
    const beforeCb = await systemHarness.getCallbackCount();
    await provider.send("hardhat_impersonateAccount", [SYSTEM_ADDR]);
    const sysSigner = new ethers.JsonRpcSigner(provider, SYSTEM_ADDR);
    await (await reactive.connect(sysSigner).react(logRecord)).wait();
    await provider.send("hardhat_stopImpersonatingAccount", [SYSTEM_ADDR]);

    const afterCb = await systemHarness.getCallbackCount();
    if (afterCb > beforeCb) {
      const cfg = await systemHarness.getCallback(afterCb - 1n);
      await provider.send("evm_increaseTime", [1]);
      await provider.send("evm_mine", []);
      await (await proxy.relayCallback(reactiveAddr, cfg.recipient, cfg.gasLimit, cfg.payload)).wait();
    }
  }

  // Pump seed -> calm swap -> moderate AMBER swap -> RED drain
  await pumpLatestPoolEvent();
  await provider.send("evm_increaseTime", [15]);
  await provider.send("evm_mine", []);
  const txCalm = await (await pool.swapAForB(ethers.parseEther("0.8"), 0)).wait();
  await pumpLatestPoolEvent();

  await provider.send("evm_increaseTime", [15]);
  await provider.send("evm_mine", []);
  const txAmber = await (await pool.swapAForB(ethers.parseEther("2.6"), 0)).wait();
  await pumpLatestPoolEvent();

  await provider.send("evm_increaseTime", [2]);
  await provider.send("evm_mine", []);
  const txRed = await (await pool.removeLiquidity(3500)).wait();
  await pumpLatestPoolEvent();

  const manifest = {
    mode: "local",
    deployedAt: new Date().toISOString(),
    chains: {
      origin: { chainId: 31337, name: "Local EVM (Origin)", rpcUrl: LOCAL_RPC, explorerUrl: "" },
      reactive: { chainId: 31337, name: "Local EVM (Reactive)", rpcUrl: LOCAL_RPC, explorerUrl: "", systemContract: SYSTEM_ADDR },
      destination: { chainId: 31337, name: "Local EVM (Shield)", rpcUrl: LOCAL_RPC, explorerUrl: "", callbackProxy: proxyAddr },
    },
    contracts: {
      tokenA: await tokenA.getAddress(),
      tokenB: await tokenB.getAddress(),
      omniPool: poolAddr,
      omniBreakerReactive: reactiveAddr,
      contagionShieldVault: vaultAddr,
    },
    transactions: {
      proofSwaps: [
        { label: "Calm Swap (GREEN)", originTxHash: txCalm.hash },
        { label: "Moderate Swap (AMBER)", originTxHash: txAmber.hash },
        { label: "35% Liquidity Drain (RED)", originTxHash: txRed.hash },
      ],
    },
  };

  const outPaths = [
    path.join(ROOT, "deployments", "local.json"),
    path.resolve(ROOT, "..", "web", "public", "deployments", "local.json"),
  ];
  for (const outPath of outPaths) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf-8");
    console.log(`Wrote local deployment manifest: ${outPath}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
