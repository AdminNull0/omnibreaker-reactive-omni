import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const MANIFEST_PATH = path.join(ROOT, "deployments", "testnet.json");
const WEB_MANIFEST_PATH = path.resolve(ROOT, "..", "web", "public", "deployments", "testnet.json");

function loadArtifact(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "artifacts", "contracts", relPath), "utf-8"));
}

async function queryLogsChunked(contract, filter, fromBlock, toBlock, chunkSize = 180) {
  const logs = [];
  for (let start = fromBlock; start <= toBlock; start += chunkSize) {
    const end = Math.min(start + chunkSize - 1, toBlock);
    const batch = await contract.queryFilter(filter, start, end);
    logs.push(...batch);
  }
  return logs;
}

function sqrtBigInt(value) {
  if (value <= 0n) return 0n;
  let z = (value + 1n) >> 1n;
  let y = value;
  while (z < y) {
    y = z;
    z = (value / z + z) >> 1n;
  }
  return y;
}

async function pollVaultTier(vault, targetTier, maxSeconds) {
  const iterations = Math.ceil(maxSeconds / 3);
  for (let i = 0; i < iterations; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const [tier, broken, seq] = await Promise.all([
      vault.currentTier(),
      vault.circuitBroken(),
      vault.lastReactionSeq(),
    ]);
    console.log(`    [${(i + 1) * 3}s] Vault tier=${tier} circuitBroken=${broken} seq=${seq}`);
    if (Number(tier) === targetTier) {
      return true;
    }
  }
  return false;
}

async function main() {
  const pk = (process.env.DEPLOYER_PRIVATE_KEY || "").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(pk)) {
    throw new Error("Missing valid DEPLOYER_PRIVATE_KEY in contracts/.env");
  }
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error("Missing deployments/testnet.json. Run 'npm run deploy:testnet' first.");
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf-8"));
  if (!manifest.contracts?.omniPool || !manifest.contracts?.omniBreakerReactive || !manifest.contracts?.contagionShieldVault) {
    throw new Error("deployments/testnet.json has empty contract addresses. Run 'npm run deploy:testnet' first.");
  }

  const baseProvider = new ethers.JsonRpcProvider(manifest.chains.origin.rpcUrl, manifest.chains.origin.chainId);
  const lasnaProvider = new ethers.JsonRpcProvider(manifest.chains.reactive.rpcUrl, manifest.chains.reactive.chainId);
  const destProvider = new ethers.JsonRpcProvider(manifest.chains.destination.rpcUrl, manifest.chains.destination.chainId);

  const baseWallet = new ethers.Wallet(pk, baseProvider);
  const poolArt = loadArtifact("OmniPool.sol/OmniPool.json");
  const reactiveArt = loadArtifact("OmniBreakerReactive.sol/OmniBreakerReactive.json");
  const vaultArt = loadArtifact("ContagionShieldVault.sol/ContagionShieldVault.json");

  const pool = new ethers.Contract(manifest.contracts.omniPool, poolArt.abi, baseWallet);
  const reactive = new ethers.Contract(manifest.contracts.omniBreakerReactive, reactiveArt.abi, lasnaProvider);
  const vault = new ethers.Contract(manifest.contracts.contagionShieldVault, vaultArt.abi, destProvider);

  const [startBlockLasna, startBlockDest] = await Promise.all([
    lasnaProvider.getBlockNumber(),
    destProvider.getBlockNumber(),
  ]);

  const proofs = [];

  // 1. Baseline swap -> initializes EWMA
  console.log("1/5 Sending baseline swap (0.5 oETH) on Base Sepolia OmniPool...");
  const tx1 = await pool.swapAForB(ethers.parseEther("0.5"), 0);
  await tx1.wait();
  proofs.push({ label: "Baseline Swap (GREEN)", originTxHash: tx1.hash });
  console.log(`    Origin tx1: ${tx1.hash}`);
  await new Promise((r) => setTimeout(r, 18000));

  // 2. Moderate swap (~4.78% vs EWMA) -> Seq #1 AMBER
  console.log("2/5 Sending moderate swap (2.5 oETH) to trigger AMBER posture...");
  const tx2 = await pool.swapAForB(ethers.parseEther("2.5"), 0);
  await tx2.wait();
  proofs.push({ label: "Moderate Swap (AMBER)", originTxHash: tx2.hash });
  console.log(`    Origin tx2: ${tx2.hash}`);
  await pollVaultTier(vault, 1, 45);

  // 3. 35% liquidity drain -> Seq #2 RED circuit break
  console.log("3/5 Removing 35% LP liquidity to trigger RED circuit break...");
  const tx3 = await pool.removeLiquidity(3500);
  await tx3.wait();
  proofs.push({ label: "35% Liquidity Drain (RED)", originTxHash: tx3.hash });
  console.log(`    Origin tx3: ${tx3.hash}`);
  await pollVaultTier(vault, 2, 45);

  // 4. Rebalance pool back near EWMA and recover RED -> AMBER after 35s cooldown
  console.log("4/5 Waiting 35s cooldown then rebalancing pool for RED -> AMBER recovery...");
  await new Promise((r) => setTimeout(r, 35000));

  const [resA, resB, ewma] = await Promise.all([
    pool.reserveA(),
    pool.reserveB(),
    reactive.ewmaPriceE18(),
  ]);
  const targetB = sqrtBigInt((resA * resB / 10n ** 18n) * ewma);
  const amountBIn = targetB > resB ? ((targetB - resB) * 1000n) / 997n : ethers.parseEther("2500");

  const tx4a = await pool.swapBForA(amountBIn, 0);
  await tx4a.wait();
  proofs.push({ label: "Rebalance Healthy #1", originTxHash: tx4a.hash });
  console.log(`    Rebalance tx4a (${ethers.formatEther(amountBIn)} oUSD): ${tx4a.hash}`);
  await new Promise((r) => setTimeout(r, 5000));

  const tx4b = await pool.swapAForB(ethers.parseEther("0.05"), 0);
  await tx4b.wait();
  proofs.push({ label: "Healthy Tick #2 (RED -> AMBER)", originTxHash: tx4b.hash });
  console.log(`    Healthy tx4b: ${tx4b.hash}`);
  await pollVaultTier(vault, 1, 45);

  // 5. Wait second 35s cooldown and send 2 healthy ticks -> AMBER -> GREEN
  console.log("5/5 Waiting 35s cooldown then sending 2 healthy ticks for AMBER -> GREEN...");
  await new Promise((r) => setTimeout(r, 35000));

  const tx5a = await pool.swapBForA(ethers.parseEther("100"), 0);
  await tx5a.wait();
  proofs.push({ label: "Healthy Tick #3", originTxHash: tx5a.hash });
  console.log(`    Healthy tx5a: ${tx5a.hash}`);
  await new Promise((r) => setTimeout(r, 5000));

  const tx5b = await pool.swapAForB(ethers.parseEther("0.05"), 0);
  await tx5b.wait();
  proofs.push({ label: "Healthy Tick #4 (AMBER -> GREEN)", originTxHash: tx5b.hash });
  console.log(`    Healthy tx5b: ${tx5b.hash}`);
  await pollVaultTier(vault, 0, 45);

  const [endBlockLasna, endBlockDest] = await Promise.all([
    lasnaProvider.getBlockNumber(),
    destProvider.getBlockNumber(),
  ]);

  const [reactiveLogs, vaultLogs, rReactions, rCallbacks, rEwma] = await Promise.all([
    queryLogsChunked(reactive, reactive.filters.CallbackDispatched(), startBlockLasna, endBlockLasna),
    queryLogsChunked(vault, vault.filters.PostureApplied(), startBlockDest, endBlockDest),
    reactive.totalReactions(),
    reactive.totalCallbacks(),
    reactive.ewmaPriceE18(),
  ]);

  manifest.transactions.proofSwaps = proofs;
  manifest.transactions.reactiveCallbackLogs = reactiveLogs.map((l) => ({
    txHash: l.transactionHash,
    reactionSeq: l.args.reactionSeq.toString(),
    newTier: Number(l.args.newTier),
    deviationBps: l.args.deviationBps.toString(),
  }));
  manifest.transactions.destinationPostureLogs = vaultLogs.map((l) => ({
    txHash: l.transactionHash,
    reactionSeq: l.args.reactionSeq.toString(),
    tier: Number(l.args.tier),
    latencySeconds: l.args.latencySeconds.toString(),
  }));
  manifest.summary = {
    totalReactions: rReactions.toString(),
    totalCallbacks: rCallbacks.toString(),
    ewmaPriceE18: rEwma.toString(),
  };

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n", "utf-8");
  fs.mkdirSync(path.dirname(WEB_MANIFEST_PATH), { recursive: true });
  fs.writeFileSync(WEB_MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n", "utf-8");

  console.log("Captured proof summary:", JSON.stringify(manifest.summary));
  console.log("Reactive CallbackDispatched TxIDs:", manifest.transactions.reactiveCallbackLogs.length);
  console.log("Destination PostureApplied TxIDs:", manifest.transactions.destinationPostureLogs.length);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
