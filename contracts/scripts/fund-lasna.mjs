import "dotenv/config";
import { createPublicClient, createWalletClient, formatEther, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const BASE_SEPOLIA_RPC = process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org";
const LASNA_RPC = process.env.LASNA_RPC_URL || "https://lasna-rpc.rnk.dev/";
const BASE_SEPOLIA_LASNA_FAUCET = "0x2afaFD298b23b62760711756088F75B7409f5967";

const FAUCET_ABI = [
  {
    type: "function",
    name: "request",
    inputs: [{ name: "receiver", type: "address" }],
    outputs: [],
    stateMutability: "payable",
  },
];

function requirePrivateKey() {
  const raw = (process.env.DEPLOYER_PRIVATE_KEY || "").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) {
    console.error("ERROR: Set a valid 0x-prefixed 64-hex DEPLOYER_PRIVATE_KEY in contracts/.env");
    process.exit(1);
  }
  return raw;
}

async function main() {
  const pk = requirePrivateKey();
  const account = privateKeyToAccount(pk);
  const amountEth = process.argv[2] || "0.05";
  const valueWei = parseEther(amountEth);

  const basePublic = createPublicClient({ transport: http(BASE_SEPOLIA_RPC) });
  const lasnaPublic = createPublicClient({ transport: http(LASNA_RPC) });
  const baseWallet = createWalletClient({ account, transport: http(BASE_SEPOLIA_RPC) });

  const baseBal = await basePublic.getBalance({ address: account.address });
  const lasnaBalBefore = await lasnaPublic.getBalance({ address: account.address });
  console.log(`Deployer: ${account.address}`);
  console.log(`Base Sepolia balance: ${formatEther(baseBal)} ETH`);
  console.log(`Lasna balance before: ${formatEther(lasnaBalBefore)} lREACT`);

  if (baseBal < valueWei) {
    console.error(`ERROR: Need at least ${amountEth} Base Sepolia ETH + gas.`);
    process.exit(1);
  }

  console.log(`Sending ${amountEth} Base Sepolia ETH to Lasna Faucet ${BASE_SEPOLIA_LASNA_FAUCET}...`);
  const hash = await baseWallet.writeContract({
    address: BASE_SEPOLIA_LASNA_FAUCET,
    abi: FAUCET_ABI,
    functionName: "request",
    args: [account.address],
    value: valueWei,
    chain: {
      id: 84532,
      name: "Base Sepolia",
      nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [BASE_SEPOLIA_RPC] } },
    },
  });

  console.log(`Faucet tx submitted on Base Sepolia: ${hash}`);
  await basePublic.waitForTransactionReceipt({ hash });
  console.log("Confirmed on Base Sepolia. Waiting up to 45s for Reactive Lasna credit...");

  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const current = await lasnaPublic.getBalance({ address: account.address });
    if (current > lasnaBalBefore) {
      console.log(`SUCCESS! Lasna balance is now ${formatEther(current)} lREACT`);
      return;
    }
  }
  console.log("Base Sepolia tx confirmed; check https://lasna.reactscan.net/ in a moment for lREACT arrival.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
