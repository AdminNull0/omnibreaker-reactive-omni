import type { Chain } from "viem";

export type NetworkMode = "testnet" | "local";

export interface DeploymentManifest {
  mode: NetworkMode;
  deployedAt: string | null;
  chains: {
    origin: { chainId: number; name: string; rpcUrl: string; explorerUrl: string };
    reactive: { chainId: number; name: string; rpcUrl: string; explorerUrl: string; systemContract: string };
    destination: { chainId: number; name: string; rpcUrl: string; explorerUrl: string; callbackProxy: string };
  };
  contracts: {
    tokenA: string;
    tokenB: string;
    omniPool: string;
    omniBreakerReactive: string;
    contagionShieldVault: string;
  };
  transactions?: {
    fundLasnaReservesTx?: string;
    fundProxyReservesTx?: string;
    seedPoolTx?: string;
    seedVaultTx?: string;
    subscribeTx?: string;
    proofSwaps?: Array<{ label: string; originTxHash: string }>;
    reactiveCallbackLogs?: Array<{ txHash: string; reactionSeq: string; newTier: number; deviationBps?: string }>;
    destinationPostureLogs?: Array<{ txHash: string; reactionSeq: string; tier: number; latencySeconds: string }>;
  };
}

export const BASE_SEPOLIA_CHAIN: Chain = {
  id: 84532,
  name: "Base Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://sepolia.base.org"] } },
  blockExplorers: { default: { name: "Basescan", url: "https://sepolia.basescan.org" } },
};

export const REACTIVE_LASNA_CHAIN: Chain = {
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "Lasna REACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: ["https://lasna-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "Reactscan", url: "https://lasna.reactscan.net" } },
};

export const UNICHAIN_SEPOLIA_CHAIN: Chain = {
  id: 1301,
  name: "Unichain Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://sepolia.unichain.org"] } },
  blockExplorers: { default: { name: "Uniscan", url: "https://sepolia.uniscan.xyz" } },
};

export const LOCAL_HARDHAT_CHAIN: Chain = {
  id: 31337,
  name: "Local Hardhat EVM",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
};

export const DEFAULT_TESTNET_MANIFEST: DeploymentManifest = {
  mode: "testnet",
  deployedAt: null,
  chains: {
    origin: {
      chainId: 84532,
      name: "Base Sepolia",
      rpcUrl: "https://sepolia.base.org",
      explorerUrl: "https://sepolia.basescan.org",
    },
    reactive: {
      chainId: 5318007,
      name: "Reactive Lasna",
      rpcUrl: "https://lasna-rpc.rnk.dev/",
      explorerUrl: "https://lasna.reactscan.net",
      systemContract: "0x8888888888888888888888888888888888888888",
    },
    destination: {
      chainId: 84532,
      name: "Base Sepolia",
      rpcUrl: "https://sepolia.base.org",
      explorerUrl: "https://sepolia.basescan.org",
      callbackProxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585",
    },
  },
  contracts: {
    tokenA: "",
    tokenB: "",
    omniPool: "",
    omniBreakerReactive: "",
    contagionShieldVault: "",
  },
};

export function isValidAddress(value: string | undefined): value is `0x${string}` {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

export function shortAddress(value: string): string {
  if (!value || value.length < 12) return value || "Not deployed";
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}
