import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ARTIFACTS = path.join(ROOT, "artifacts", "contracts");

const LASNA_RPC = process.env.LASNA_RPC_URL || "https://lasna-rpc.rnk.dev/";
const BASE_SEPOLIA_RPC = process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org";
const UNICHAIN_SEPOLIA_RPC = process.env.UNICHAIN_SEPOLIA_RPC_URL || "https://sepolia.unichain.org";

const BASE_CALLBACK_PROXY = "0x476F44b11F5C942c58f4c8E3d0300E5710743585";
const UNICHAIN_CALLBACK_PROXY = "0x775c9B990ADe401060B78D0e98684eEf8d2466C1";
const SYSTEM_CONTRACT = "0x8888888888888888888888888888888888888888";

const DEPOSIT_TO_ABI = [
  "function depositTo(address _contract) external payable",
  "function reserves(address _contract) external view returns (uint256)",
  "function debt(address _contract) external view returns (uint256)",
];

function loadArtifact(relPath) {
  const full = path.join(ARTIFACTS, relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing compiled artifact at ${full}. Run 'npm run compile' first.`);
  }
  return JSON.parse(fs.readFileSync(full, "utf-8"));
}

function requirePrivateKey() {
  const raw = (process.env.DEPLOYER_PRIVATE_KEY || "").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error("Missing valid 0x-prefixed 64-hex DEPLOYER_PRIVATE_KEY in contracts/.env");
  }
  return raw;
}

function writeDeploymentManifests(manifest) {
  const outPaths = [
    path.join(ROOT, "deployments", "testnet.json"),
    path.resolve(ROOT, "..", "web", "public", "deployments", "testnet.json"),
  ];
  for (const outPath of outPaths) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf-8");
    console.log(`Updated manifest: ${outPath}`);
  }
}

async function main() {
  const pk = requirePrivateKey();
  const useUnichainDest = (process.env.DEST_CHAIN || "").toLowerCase() === "unichain";

  const lasnaProvider = new ethers.JsonRpcProvider(LASNA_RPC, 5318007);
  const baseProvider = new ethers.JsonRpcProvider(BASE_SEPOLIA_RPC, 84532);
  const destProvider = useUnichainDest
    ? new ethers.JsonRpcProvider(UNICHAIN_SEPOLIA_RPC, 1301)
    : baseProvider;

  const destChainId = useUnichainDest ? 1301 : 84532;
  const destChainName = useUnichainDest ? "Unichain Sepolia" : "Base Sepolia";
  const destRpcUrl = useUnichainDest ? UNICHAIN_SEPOLIA_RPC : BASE_SEPOLIA_RPC;
  const destExplorerUrl = useUnichainDest ? "https://sepolia.uniscan.xyz" : "https://sepolia.basescan.org";
  const destCallbackProxy = useUnichainDest ? UNICHAIN_CALLBACK_PROXY : BASE_CALLBACK_PROXY;

  const lasnaWallet = new ethers.Wallet(pk, lasnaProvider);
  const baseWallet = new ethers.Wallet(pk, baseProvider);
  const destWallet = useUnichainDest ? new ethers.Wallet(pk, destProvider) : baseWallet;

  console.log(`Deployer address: ${lasnaWallet.address}`);
  console.log(`Origin: Base Sepolia (84532) | Reactive: Lasna (5318007) | Destination: ${destChainName} (${destChainId})`);

  const [lasnaBal, baseBal, destBal] = await Promise.all([
    lasnaProvider.getBalance(lasnaWallet.address),
    baseProvider.getBalance(baseWallet.address),
    destProvider.getBalance(destWallet.address),
  ]);
  console.log(
    `Balances -> Lasna: ${ethers.formatEther(lasnaBal)} lREACT | Base Sepolia: ${ethers.formatEther(baseBal)} ETH | ${destChainName}: ${ethers.formatEther(destBal)} ETH`
  );

  if (lasnaBal < ethers.parseEther("0.9")) {
    throw new Error("Insufficient Lasna lREACT (need >= 0.9 lREACT). Run npm run fund:lasna first.");
  }
  if (baseBal < ethers.parseEther("0.015") || destBal < ethers.parseEther("0.01")) {
    throw new Error("Insufficient Base Sepolia or destination ETH for deployment + reserves.");
  }

  const tokenArt = loadArtifact("OmniToken.sol/OmniToken.json");
  const poolArt = loadArtifact("OmniPool.sol/OmniPool.json");
  const reactiveArt = loadArtifact("OmniBreakerReactive.sol/OmniBreakerReactive.json");
  const vaultArt = loadArtifact("ContagionShieldVault.sol/ContagionShieldVault.json");

  // 1. Deploy OmniBreakerReactive on Reactive Lasna (5318007) + fund SYSTEM reserves
  console.log("1/4 Deploying OmniBreakerReactive on Reactive Lasna (5318007)...");
  const ReactiveFactory = new ethers.ContractFactory(reactiveArt.abi, reactiveArt.bytecode, lasnaWallet);
  const reactive = await ReactiveFactory.deploy({ value: ethers.parseEther("0.4") });
  await reactive.waitForDeployment();
  const reactiveAddr = await reactive.getAddress();
  console.log(`    OmniBreakerReactive: ${reactiveAddr}`);

  const sysContract = new ethers.Contract(SYSTEM_CONTRACT, DEPOSIT_TO_ABI, lasnaWallet);
  const sysFundTx = await sysContract.depositTo(reactiveAddr, { value: ethers.parseEther("0.4") });
  await sysFundTx.wait();
  console.log(`    Funded Lasna SYSTEM reserves (+0.4 lREACT, tx: ${sysFundTx.hash})`);

  // 2. Deploy OmniTokens & OmniPool on Base Sepolia (84532)
  console.log("2/4 Deploying OmniToken (oETH, oUSD) & OmniPool on Base Sepolia (84532)...");
  const TokenFactory = new ethers.ContractFactory(tokenArt.abi, tokenArt.bytecode, baseWallet);
  const tokenA = await TokenFactory.deploy("Omni ETH", "oETH", ethers.parseEther("100000"), ethers.parseEther("20"));
  await tokenA.waitForDeployment();
  const tokenB = await TokenFactory.deploy("Omni USD", "oUSD", ethers.parseEther("200000000"), ethers.parseEther("40000"));
  await tokenB.waitForDeployment();

  const assetAAddr = await tokenA.getAddress();
  const assetBAddr = await tokenB.getAddress();

  const PoolFactory = new ethers.ContractFactory(poolArt.abi, poolArt.bytecode, baseWallet);
  const pool = await PoolFactory.deploy(assetAAddr, assetBAddr);
  await pool.waitForDeployment();
  const poolAddr = await pool.getAddress();
  console.log(`    oETH: ${assetAAddr} | oUSD: ${assetBAddr} | OmniPool: ${poolAddr}`);

  await (await tokenA.approve(poolAddr, ethers.MaxUint256)).wait();
  await (await tokenB.approve(poolAddr, ethers.MaxUint256)).wait();
  const seedTx = await pool.seedLiquidity(ethers.parseEther("100"), ethers.parseEther("200000"));
  await seedTx.wait();
  console.log(`    Seeded OmniPool liquidity (tx: ${seedTx.hash})`);

  // 3. Deploy ContagionShieldVault on destination chain + fund CallbackProxy reserves
  console.log(`3/4 Deploying ContagionShieldVault on ${destChainName} (${destChainId})...`);
  const VaultFactory = new ethers.ContractFactory(vaultArt.abi, vaultArt.bytecode, destWallet);
  const vault = await VaultFactory.deploy(
    destCallbackProxy,
    reactiveAddr,
    destWallet.address,
    { value: ethers.parseEther("0.004") }
  );
  await vault.waitForDeployment();
  const vaultAddr = await vault.getAddress();
  console.log(`    ContagionShieldVault: ${vaultAddr}`);

  const proxyContract = new ethers.Contract(destCallbackProxy, DEPOSIT_TO_ABI, destWallet);
  const proxyFundTx = await proxyContract.depositTo(vaultAddr, { value: ethers.parseEther("0.005") });
  await proxyFundTx.wait();
  console.log(`    Funded CallbackProxy reserves (+0.005 ETH, tx: ${proxyFundTx.hash})`);

  const depositTx = await vault.deposit({ value: ethers.parseEther("0.003") });
  await depositTx.wait();
  console.log(`    Seeded shield vault user deposit (tx: ${depositTx.hash})`);

  // 4. Configure and subscribe on Reactive Lasna
  console.log("4/4 Calling OmniBreakerReactive.configureAndSubscribe on Lasna...");
  const subTx = await reactive.configureAndSubscribe(
    84532n,
    poolAddr,
    BigInt(destChainId),
    vaultAddr,
    500_000n
  );
  await subTx.wait();
  console.log(`    Subscribed (tx: ${subTx.hash})`);

  const manifest = {
    mode: "testnet",
    deployedAt: new Date().toISOString(),
    chains: {
      origin: {
        chainId: 84532,
        name: "Base Sepolia",
        rpcUrl: BASE_SEPOLIA_RPC,
        explorerUrl: "https://sepolia.basescan.org",
      },
      reactive: {
        chainId: 5318007,
        name: "Reactive Lasna",
        rpcUrl: LASNA_RPC,
        explorerUrl: "https://lasna.reactscan.net",
        systemContract: SYSTEM_CONTRACT,
      },
      destination: {
        chainId: destChainId,
        name: destChainName,
        rpcUrl: destRpcUrl,
        explorerUrl: destExplorerUrl,
        callbackProxy: destCallbackProxy,
      },
    },
    contracts: {
      tokenA: assetAAddr,
      tokenB: assetBAddr,
      omniPool: poolAddr,
      omniBreakerReactive: reactiveAddr,
      contagionShieldVault: vaultAddr,
    },
    transactions: {
      fundLasnaReservesTx: sysFundTx.hash,
      fundProxyReservesTx: proxyFundTx.hash,
      seedPoolTx: seedTx.hash,
      seedVaultTx: depositTx.hash,
      subscribeTx: subTx.hash,
      proofSwaps: [],
    },
  };

  writeDeploymentManifests(manifest);
  console.log("DONE! Next run: npm run prove:loop");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
