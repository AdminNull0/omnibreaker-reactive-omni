import { createPublicClient, formatEther, http, type Address } from "viem";
import { OMNI_POOL_ABI, OMNI_REACTIVE_ABI, SHIELD_VAULT_ABI } from "./abis";
import {
  DEFAULT_TESTNET_MANIFEST,
  isValidAddress,
  type DeploymentManifest,
  type NetworkMode,
} from "./chains";

export interface ChainHeartbeat {
  role: "origin" | "reactive" | "destination";
  name: string;
  chainId: number;
  rpcUrl: string;
  explorerUrl: string;
  online: boolean;
  blockNumber: bigint | null;
  blockTimestamp: bigint | null;
  rttMs: number | null;
  error: string | null;
}

export interface PoolSnapshot {
  address: Address;
  reserveA: bigint;
  reserveB: bigint;
  spotPriceE18: bigint;
  sequence: bigint;
}

export interface ReactiveSnapshot {
  address: Address;
  subscribed: boolean;
  ewmaPriceE18: bigint;
  currentTier: number;
  lastEventTimestamp: bigint;
  lastEscalationAt: bigint;
  cooldownSeconds: bigint;
  healthyStreak: number;
  requiredHealthyStreak: number;
  reactionSeq: bigint;
  totalReactions: bigint;
  totalCallbacks: bigint;
  transitions: Array<{
    reactionSeq: bigint;
    fromTier: number;
    toTier: number;
    spotPriceE18: bigint;
    ewmaPriceE18: bigint;
    deviationBps: bigint;
    velocityBpsPerSec: bigint;
    liquidityDeltaBps: bigint;
    originTimestamp: bigint;
  }>;
}

export interface VaultSnapshot {
  address: Address;
  currentTier: number;
  maxWithdrawBps: bigint;
  exitFeeBps: bigint;
  circuitBroken: boolean;
  lastReactionSeq: bigint;
  lastLatencySeconds: bigint;
  lastDeviationBps: bigint;
  lastLiquidityDeltaBps: bigint;
  totalUserDeposits: bigint;
  userBalance: bigint | null;
  history: Array<{
    reactionSeq: bigint;
    tier: number;
    maxWithdrawBps: bigint;
    exitFeeBps: bigint;
    deviationBps: bigint;
    liquidityDeltaBps: bigint;
    originTimestamp: bigint;
    callbackTimestamp: bigint;
    latencySeconds: bigint;
  }>;
}

export interface LiveTelemetry {
  manifest: DeploymentManifest;
  heartbeats: ChainHeartbeat[];
  pool: PoolSnapshot | null;
  reactive: ReactiveSnapshot | null;
  vault: VaultSnapshot | null;
  fetchedAtIso: string;
}

export async function loadManifest(mode: NetworkMode): Promise<DeploymentManifest> {
  const base = import.meta.env.BASE_URL || "./";
  const path = `${base}deployments/${mode === "local" ? "local.json" : "testnet.json"}`;
  try {
    const res = await fetch(path, { cache: "no-store" });
    if (!res.ok) return DEFAULT_TESTNET_MANIFEST;
    const parsed = (await res.json()) as DeploymentManifest;
    return parsed;
  } catch {
    return DEFAULT_TESTNET_MANIFEST;
  }
}

async function probeChain(
  role: "origin" | "reactive" | "destination",
  cfg: { chainId: number; name: string; rpcUrl: string; explorerUrl: string }
): Promise<ChainHeartbeat> {
  const client = createPublicClient({ transport: http(cfg.rpcUrl, { timeout: 6000 }) });
  const t0 = performance.now();
  try {
    const block = await client.getBlock({ blockTag: "latest" });
    const rttMs = Math.round(performance.now() - t0);
    return {
      role,
      name: cfg.name,
      chainId: cfg.chainId,
      rpcUrl: cfg.rpcUrl,
      explorerUrl: cfg.explorerUrl,
      online: true,
      blockNumber: block.number,
      blockTimestamp: block.timestamp,
      rttMs,
      error: null,
    };
  } catch (err) {
    return {
      role,
      name: cfg.name,
      chainId: cfg.chainId,
      rpcUrl: cfg.rpcUrl,
      explorerUrl: cfg.explorerUrl,
      online: false,
      blockNumber: null,
      blockTimestamp: null,
      rttMs: null,
      error: err instanceof Error ? err.message : "RPC unreachable",
    };
  }
}

export async function fetchLiveTelemetry(
  mode: NetworkMode,
  walletAddress: Address | null
): Promise<LiveTelemetry> {
  const manifest = await loadManifest(mode);

  const heartbeats = await Promise.all([
    probeChain("origin", manifest.chains.origin),
    probeChain("reactive", manifest.chains.reactive),
    probeChain("destination", manifest.chains.destination),
  ]);

  let pool: PoolSnapshot | null = null;
  let reactive: ReactiveSnapshot | null = null;
  let vault: VaultSnapshot | null = null;

  if (heartbeats[0].online && isValidAddress(manifest.contracts.omniPool)) {
    const client = createPublicClient({ transport: http(manifest.chains.origin.rpcUrl) });
    const addr = manifest.contracts.omniPool;
    try {
      const [reserveA, reserveB, spotPriceE18, sequence] = await Promise.all([
        client.readContract({ address: addr, abi: OMNI_POOL_ABI, functionName: "reserveA" }),
        client.readContract({ address: addr, abi: OMNI_POOL_ABI, functionName: "reserveB" }),
        client.readContract({ address: addr, abi: OMNI_POOL_ABI, functionName: "currentSpotPriceE18" }),
        client.readContract({ address: addr, abi: OMNI_POOL_ABI, functionName: "sequence" }),
      ]);
      pool = { address: addr, reserveA, reserveB, spotPriceE18, sequence };
    } catch {
      pool = null;
    }
  }

  if (heartbeats[1].online && isValidAddress(manifest.contracts.omniBreakerReactive)) {
    const client = createPublicClient({ transport: http(manifest.chains.reactive.rpcUrl) });
    const addr = manifest.contracts.omniBreakerReactive;
    try {
      const [
        subscribed,
        ewmaPriceE18,
        currentTier,
        lastEventTimestamp,
        lastEscalationAt,
        cooldownSeconds,
        healthyStreak,
        requiredHealthyStreak,
        reactionSeq,
        totalReactions,
        totalCallbacks,
        transitionCount,
      ] = await Promise.all([
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "subscribed" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "ewmaPriceE18" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "currentTier" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "lastEventTimestamp" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "lastEscalationAt" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "cooldownSeconds" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "healthyStreak" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "requiredHealthyStreak" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "reactionSeq" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "totalReactions" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "totalCallbacks" }),
        client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "getTransitionCount" }),
      ]);

      const count = Number(transitionCount);
      const start = Math.max(0, count - 25);
      const indices = Array.from({ length: count - start }, (_, i) => BigInt(start + i));
      const transitions = await Promise.all(
        indices.map((idx) =>
          client.readContract({ address: addr, abi: OMNI_REACTIVE_ABI, functionName: "getTransition", args: [idx] })
        )
      );

      reactive = {
        address: addr,
        subscribed,
        ewmaPriceE18,
        currentTier: Number(currentTier),
        lastEventTimestamp,
        lastEscalationAt,
        cooldownSeconds,
        healthyStreak: Number(healthyStreak),
        requiredHealthyStreak: Number(requiredHealthyStreak),
        reactionSeq,
        totalReactions,
        totalCallbacks,
        transitions: transitions.reverse(),
      };
    } catch {
      reactive = null;
    }
  }

  if (heartbeats[2].online && isValidAddress(manifest.contracts.contagionShieldVault)) {
    const client = createPublicClient({ transport: http(manifest.chains.destination.rpcUrl) });
    const addr = manifest.contracts.contagionShieldVault;
    try {
      const [
        currentTier,
        maxWithdrawBps,
        exitFeeBps,
        circuitBroken,
        lastReactionSeq,
        lastLatencySeconds,
        lastDeviationBps,
        lastLiquidityDeltaBps,
        totalUserDeposits,
        historyCount,
      ] = await Promise.all([
        client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "currentTier" }),
        client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "maxWithdrawBps" }),
        client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "exitFeeBps" }),
        client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "circuitBroken" }),
        client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "lastReactionSeq" }),
        client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "lastLatencySeconds" }),
        client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "lastDeviationBps" }),
        client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "lastLiquidityDeltaBps" }),
        client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "totalUserDeposits" }),
        client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "getHistoryCount" }),
      ]);

      let userBalance: bigint | null = null;
      if (walletAddress) {
        userBalance = await client.readContract({
          address: addr,
          abi: SHIELD_VAULT_ABI,
          functionName: "balances",
          args: [walletAddress],
        });
      }

      const count = Number(historyCount);
      const start = Math.max(0, count - 25);
      const indices = Array.from({ length: count - start }, (_, i) => BigInt(start + i));
      const history = await Promise.all(
        indices.map((idx) =>
          client.readContract({ address: addr, abi: SHIELD_VAULT_ABI, functionName: "getHistoryEntry", args: [idx] })
        )
      );

      vault = {
        address: addr,
        currentTier: Number(currentTier),
        maxWithdrawBps,
        exitFeeBps,
        circuitBroken,
        lastReactionSeq,
        lastLatencySeconds,
        lastDeviationBps,
        lastLiquidityDeltaBps,
        totalUserDeposits,
        userBalance,
        history: history.reverse(),
      };
    } catch {
      vault = null;
    }
  }

  return {
    manifest,
    heartbeats,
    pool,
    reactive,
    vault,
    fetchedAtIso: new Date().toISOString(),
  };
}

export function formatE18(value: bigint, decimals = 2): string {
  const num = Number(formatEther(value));
  if (!Number.isFinite(num)) return "0.00";
  return num.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function tierLabel(tier: number | null | undefined): "GREEN" | "AMBER" | "RED" | "UNCONFIGURED" {
  if (tier === 0) return "GREEN";
  if (tier === 1) return "AMBER";
  if (tier === 2) return "RED";
  return "UNCONFIGURED";
}
