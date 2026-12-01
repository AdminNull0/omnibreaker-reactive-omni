import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Command,
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wallet,
} from "lucide-react";
import {
  createWalletClient,
  custom,
  formatEther,
  parseEther,
  type Address,
  type EIP1193Provider,
} from "viem";
import { BrandMark } from "./components/BrandMark";
import { CommandPalette, type PaletteAction } from "./components/CommandPalette";
import { LiveProofStepper } from "./components/LiveProofStepper";
import { SignalFlowRail } from "./components/SignalFlowRail";
import { TelemetryChart } from "./components/TelemetryChart";
import { ERC20_APPROVE_ABI, OMNI_POOL_ABI, SHIELD_VAULT_ABI } from "./lib/abis";
import {
  BASE_SEPOLIA_CHAIN,
  DEFAULT_TESTNET_MANIFEST,
  LOCAL_HARDHAT_CHAIN,
  UNICHAIN_SEPOLIA_CHAIN,
  isValidAddress,
  shortAddress,
  type NetworkMode,
} from "./lib/chains";
import {
  fetchLiveTelemetry,
  formatE18,
  tierLabel,
  type LiveTelemetry,
} from "./lib/telemetry";

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

function getInitialMode(): NetworkMode {
  const params = new URLSearchParams(window.location.search);
  const q = params.get("mode");
  if (q === "local" || q === "testnet") return q;
  return import.meta.env.VITE_NETWORK_MODE === "local" ? "local" : "testnet";
}

function getTierStyles(tier: "GREEN" | "AMBER" | "RED" | "UNCONFIGURED") {
  if (tier === "GREEN") {
    return {
      color: "text-[var(--ob-green)]",
      bg: "bg-[var(--ob-green-tint)]",
      border: "border-[color-mix(in_oklch,var(--ob-green)_45%,transparent)]",
    };
  }
  if (tier === "AMBER") {
    return {
      color: "text-[var(--ob-amber)]",
      bg: "bg-[var(--ob-amber-tint)]",
      border: "border-[color-mix(in_oklch,var(--ob-amber)_45%,transparent)]",
    };
  }
  if (tier === "RED") {
    return {
      color: "text-[var(--ob-red)]",
      bg: "bg-[var(--ob-red-tint)]",
      border: "border-[color-mix(in_oklch,var(--ob-red)_45%,transparent)]",
    };
  }
  return {
    color: "text-[var(--ob-text-secondary)]",
    bg: "bg-[var(--ob-surface-recessed)]",
    border: "border-[var(--ob-border-subtle)]",
  };
}

export default function App() {
  const [mode, setMode] = useState<NetworkMode>(getInitialMode);
  const [telemetry, setTelemetry] = useState<LiveTelemetry | null>(null);
  const [loading, setLoading] = useState(true);
  const [walletAddress, setWalletAddress] = useState<Address | null>(null);
  const [txStatus, setTxStatus] = useState<{ kind: "idle" | "pending" | "ok" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });
  const [density, setDensity] = useState<"compact" | "standard">("compact");
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [swapAmount, setSwapAmount] = useState("2.5");
  const [drainBps, setDrainBps] = useState("3500");
  const [vaultAmount, setVaultAmount] = useState("0.001");

  const paletteTriggerRef = useRef<HTMLButtonElement | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchLiveTelemetry(mode, walletAddress);
      setTelemetry(next);
    } finally {
      setLoading(false);
    }
  }, [mode, walletAddress]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function closePalette() {
    setPaletteOpen(false);
    requestAnimationFrame(() => paletteTriggerRef.current?.focus());
  }

  async function connectWallet() {
    if (!window.ethereum) {
      setTxStatus({
        kind: "error",
        message: "No EIP-1193 wallet detected. Install MetaMask or Rabby to submit live transactions.",
      });
      return;
    }
    try {
      const accounts = (await window.ethereum.request({
        method: "eth_requestAccounts",
      })) as Address[];
      if (accounts[0]) {
        setWalletAddress(accounts[0]);
        setTxStatus({ kind: "ok", message: `Connected wallet ${shortAddress(accounts[0])}` });
      }
    } catch (err) {
      setTxStatus({
        kind: "error",
        message: err instanceof Error ? err.message : "Wallet connection rejected.",
      });
    }
  }

  async function runWalletTx(targetChainId: number, action: () => Promise<`0x${string}`>, label: string) {
    if (!window.ethereum || !walletAddress) {
      setTxStatus({ kind: "error", message: "Connect an EIP-1193 wallet first." });
      return;
    }
    setTxStatus({ kind: "pending", message: `Submitting ${label}…` });
    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: `0x${targetChainId.toString(16)}` }],
      });
      const hash = await action();
      setTxStatus({ kind: "ok", message: `${label} submitted: ${hash}` });
      await refresh();
    } catch (err) {
      setTxStatus({
        kind: "error",
        message: err instanceof Error ? err.message : `${label} failed.`,
      });
    }
  }

  async function handleClaimFaucet() {
    if (!telemetry || !isValidAddress(telemetry.manifest.contracts.tokenA)) return;
    const chain = mode === "local" ? LOCAL_HARDHAT_CHAIN : BASE_SEPOLIA_CHAIN;
    const tokenA = telemetry.manifest.contracts.tokenA;
    await runWalletTx(
      chain.id,
      async () => {
        const client = createWalletClient({
          account: walletAddress!,
          chain,
          transport: custom(window.ethereum!),
        });
        return client.writeContract({
          address: tokenA,
          abi: ERC20_APPROVE_ABI,
          functionName: "claimFaucet",
          args: [parseEther("10")],
        });
      },
      "Claim 10 oETH from public faucet"
    );
  }

  async function handleSwapAForB() {
    if (!telemetry || !isValidAddress(telemetry.manifest.contracts.omniPool) || !isValidAddress(telemetry.manifest.contracts.tokenA)) {
      return;
    }
    const parsed = Number(swapAmount);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1000) {
      setTxStatus({ kind: "error", message: "Enter a swap amount between 0 and 1000 oETH." });
      return;
    }
    const chain = mode === "local" ? LOCAL_HARDHAT_CHAIN : BASE_SEPOLIA_CHAIN;
    const poolAddr = telemetry.manifest.contracts.omniPool;
    const tokenA = telemetry.manifest.contracts.tokenA;
    await runWalletTx(
      chain.id,
      async () => {
        const client = createWalletClient({
          account: walletAddress!,
          chain,
          transport: custom(window.ethereum!),
        });
        await client.writeContract({
          address: tokenA,
          abi: ERC20_APPROVE_ABI,
          functionName: "approve",
          args: [poolAddr, parseEther(swapAmount)],
        });
        return client.writeContract({
          address: poolAddr,
          abi: OMNI_POOL_ABI,
          functionName: "swapAForB",
          args: [parseEther(swapAmount), 0n],
        });
      },
      `OmniPool swap (${swapAmount} oETH)`
    );
  }

  async function handleRemoveLiquidity() {
    if (!telemetry || !isValidAddress(telemetry.manifest.contracts.omniPool)) return;
    const bps = Number(drainBps);
    if (!Number.isInteger(bps) || bps < 100 || bps > 9500) {
      setTxStatus({ kind: "error", message: "Drain share must be an integer between 100 and 9500 bps." });
      return;
    }
    const chain = mode === "local" ? LOCAL_HARDHAT_CHAIN : BASE_SEPOLIA_CHAIN;
    const poolAddr = telemetry.manifest.contracts.omniPool;
    await runWalletTx(
      chain.id,
      async () => {
        const client = createWalletClient({
          account: walletAddress!,
          chain,
          transport: custom(window.ethereum!),
        });
        return client.writeContract({
          address: poolAddr,
          abi: OMNI_POOL_ABI,
          functionName: "removeLiquidity",
          args: [BigInt(bps)],
        });
      },
      `Remove ${bps} bps LP liquidity`
    );
  }

  async function handleVaultAction(kind: "deposit" | "withdraw") {
    if (!telemetry || !isValidAddress(telemetry.manifest.contracts.contagionShieldVault)) return;
    const parsed = Number(vaultAmount);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) {
      setTxStatus({ kind: "error", message: "Enter a vault ETH amount between 0 and 100." });
      return;
    }
    const chain =
      mode === "local"
        ? LOCAL_HARDHAT_CHAIN
        : telemetry.manifest.chains.destination.chainId === 84532
          ? BASE_SEPOLIA_CHAIN
          : UNICHAIN_SEPOLIA_CHAIN;
    const vaultAddr = telemetry.manifest.contracts.contagionShieldVault;
    await runWalletTx(
      chain.id,
      async () => {
        const client = createWalletClient({
          account: walletAddress!,
          chain,
          transport: custom(window.ethereum!),
        });
        if (kind === "deposit") {
          return client.writeContract({
            address: vaultAddr,
            abi: SHIELD_VAULT_ABI,
            functionName: "deposit",
            value: parseEther(vaultAmount),
          });
        }
        return client.writeContract({
          address: vaultAddr,
          abi: SHIELD_VAULT_ABI,
          functionName: "withdraw",
          args: [parseEther(vaultAmount)],
        });
      },
      kind === "deposit" ? `Shield Vault deposit (${vaultAmount} ETH)` : `Shield Vault withdraw (${vaultAmount} ETH)`
    );
  }

  const activeTier = tierLabel(telemetry?.vault?.currentTier ?? telemetry?.reactive?.currentTier);
  const tierStyles = getTierStyles(activeTier);
  const hasDeployedContracts = Boolean(
    telemetry &&
      isValidAddress(telemetry.manifest.contracts.omniPool) &&
      isValidAddress(telemetry.manifest.contracts.omniBreakerReactive) &&
      isValidAddress(telemetry.manifest.contracts.contagionShieldVault)
  );

  const spotPrice = telemetry?.pool?.spotPriceE18 ?? 0n;
  const ewmaPrice = telemetry?.reactive?.ewmaPriceE18 ?? 0n;
  const deviationPct =
    ewmaPrice > 0n
      ? Number(((spotPrice >= ewmaPrice ? spotPrice - ewmaPrice : ewmaPrice - spotPrice) * 10000n) / ewmaPrice) / 100
      : null;

  const paletteActions = useMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      {
        id: "nav-posture",
        group: "Navigate",
        label: "Jump to Threat Posture Overview",
        hint: "#posture",
        onSelect: () => document.getElementById("posture")?.scrollIntoView({ behavior: "smooth" }),
      },
      {
        id: "nav-pipeline",
        group: "Navigate",
        label: "Jump to 3-Chain Pipeline",
        hint: "#pipeline",
        onSelect: () => document.getElementById("pipeline")?.scrollIntoView({ behavior: "smooth" }),
      },
      {
        id: "nav-ledger",
        group: "Navigate",
        label: "Jump to Callback Audit Ledger",
        hint: "#ledger",
        onSelect: () => document.getElementById("ledger")?.scrollIntoView({ behavior: "smooth" }),
      },
      {
        id: "mode-toggle",
        group: "Mode",
        label: mode === "testnet" ? "Switch to Local Hardhat EVM" : "Switch to Public Testnet",
        hint: mode === "testnet" ? "31337" : "84532 / 5318007 / 1301",
        onSelect: () => setMode((prev) => (prev === "testnet" ? "local" : "testnet")),
      },
      {
        id: "exp-reactscan",
        group: "Explorers",
        label: "Open Reactive Lasna Explorer (Reactscan)",
        hint: "lasna.reactscan.net",
        href: "https://lasna.reactscan.net/",
      },
      {
        id: "exp-basescan",
        group: "Explorers",
        label: "Open Base Sepolia Explorer",
        hint: "sepolia.basescan.org",
        href: "https://sepolia.basescan.org/",
      },
      {
        id: "exp-uniscan",
        group: "Explorers",
        label: "Open Unichain Sepolia Explorer",
        hint: "sepolia.uniscan.xyz",
        href: "https://sepolia.uniscan.xyz/",
      },
    ];
    return base;
  }, [mode]);

  return (
    <div className="min-h-screen ob-grid-bg bg-[var(--ob-surface-canvas)] text-[var(--ob-text-primary)]">
      <header className="sticky top-0 z-30 border-b border-[var(--ob-border-subtle)] bg-[color-mix(in_oklch,var(--ob-surface-canvas)_92%,transparent)] backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <BrandMark />

          <div className="flex flex-wrap items-center gap-2" data-tour="heartbeats">
            {(telemetry?.heartbeats ?? []).map((hb) => (
              <div
                key={hb.role}
                className="ob-subpanel ob-tabular flex items-center gap-2 px-2.5 py-1.5 text-xs"
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    hb.online ? "bg-[var(--ob-green)]" : "bg-[var(--ob-red)]"
                  }`}
                />
                <span className="font-medium text-[var(--ob-text-primary)]">{hb.name}</span>
                <span className="text-[var(--ob-text-muted)]">
                  {hb.online && hb.blockNumber !== null
                    ? `#${hb.blockNumber.toString()} · ${hb.rttMs ?? 0}ms`
                    : "Offline"}
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div
              role="group"
              aria-label="Network mode"
              className="ob-subpanel flex items-center p-0.5 text-xs"
            >
              <button
                type="button"
                onClick={() => setMode("testnet")}
                className={`rounded-md px-2.5 py-1.5 font-medium ${
                  mode === "testnet"
                    ? "bg-[var(--ob-accent-tint)] text-[var(--ob-text-primary)]"
                    : "text-[var(--ob-text-secondary)]"
                }`}
              >
                Testnet
              </button>
              <button
                type="button"
                onClick={() => setMode("local")}
                className={`rounded-md px-2.5 py-1.5 font-medium ${
                  mode === "local"
                    ? "bg-[var(--ob-accent-tint)] text-[var(--ob-text-primary)]"
                    : "text-[var(--ob-text-secondary)]"
                }`}
              >
                Local EVM
              </button>
            </div>

            <button
              ref={paletteTriggerRef}
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="ob-subpanel ob-interactive inline-flex min-h-9 items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--ob-text-secondary)] hover:text-[var(--ob-text-primary)]"
            >
              <Command className="h-3.5 w-3.5 text-[var(--ob-accent)]" aria-hidden="true" />
              <span>⌘K</span>
            </button>

            <button
              type="button"
              onClick={() => void refresh()}
              aria-label="Refresh telemetry"
              className="ob-subpanel ob-interactive inline-flex min-h-9 min-w-9 items-center justify-center px-2.5 text-[var(--ob-text-secondary)] hover:text-[var(--ob-text-primary)]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => void connectWallet()}
              className="ob-interactive inline-flex min-h-9 items-center gap-2 rounded-lg border border-[color-mix(in_oklch,var(--ob-accent)_50%,transparent)] bg-[var(--ob-accent-tint)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ob-text-primary)]"
            >
              <Wallet className="h-3.5 w-3.5 text-[var(--ob-accent)]" aria-hidden="true" />
              <span>{walletAddress ? shortAddress(walletAddress) : "Connect Wallet"}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {txStatus.kind !== "idle" ? (
          <div
            role="status"
            aria-live="polite"
            className={`ob-panel flex items-center justify-between gap-3 px-4 py-3 text-xs ${
              txStatus.kind === "error"
                ? "border-[color-mix(in_oklch,var(--ob-red)_50%,transparent)] text-[var(--ob-red)]"
                : "border-[color-mix(in_oklch,var(--ob-green)_40%,transparent)] text-[var(--ob-text-primary)]"
            }`}
          >
            <span className="font-mono break-all">{txStatus.message}</span>
            <button
              type="button"
              onClick={() => setTxStatus({ kind: "idle", message: "" })}
              className="text-[var(--ob-text-muted)] hover:text-[var(--ob-text-primary)]"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {/* Asymmetric Hero Strip: Threat Posture + Live EWMA Telemetry */}
        <section id="posture" className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div
            data-tour="posture"
            className="ob-panel p-5 lg:col-span-5 flex flex-col justify-between gap-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-[var(--ob-text-muted)]">
                  Cross-Chain Contagion Posture
                </p>
                <h1 className="mt-1 text-2xl font-semibold tracking-tight">
                  Autonomous Circuit Breaker
                </h1>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold tracking-wide ${tierStyles.bg} ${tierStyles.border} ${tierStyles.color}`}
              >
                {activeTier === "RED" ? (
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                ) : activeTier === "AMBER" ? (
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{activeTier}</span>
              </span>
            </div>

            <p className="text-sm leading-relaxed text-[var(--ob-text-secondary)]">
              Watches Base Sepolia AMM reserves on every block, filters flash-crash spikes with a
              poison-resistant EWMA + timestamp hysteresis engine on Reactive Lasna, and enforces
              withdrawal caps or hard freezes on{" "}
              {telemetry?.manifest.chains.destination.name ?? "Base Sepolia"} via{" "}
              <code className="font-mono text-xs text-[var(--ob-accent)]">
                requestCallbackV_1_0
              </code>
              .
            </p>

            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="ob-subpanel p-3">
                <div className="text-[var(--ob-text-muted)]">Max Withdraw</div>
                <div className="ob-tabular mt-1 text-base font-semibold">
                  {telemetry?.vault
                    ? `${(Number(telemetry.vault.maxWithdrawBps) / 100).toFixed(0)}%`
                    : "—"}
                </div>
              </div>
              <div className="ob-subpanel p-3">
                <div className="text-[var(--ob-text-muted)]">Exit Fee</div>
                <div className="ob-tabular mt-1 text-base font-semibold">
                  {telemetry?.vault
                    ? `${(Number(telemetry.vault.exitFeeBps) / 100).toFixed(2)}%`
                    : "—"}
                </div>
              </div>
              <div className="ob-subpanel p-3">
                <div className="text-[var(--ob-text-muted)]">Last Latency</div>
                <div className="ob-tabular mt-1 text-base font-semibold">
                  {telemetry?.vault && telemetry.vault.lastReactionSeq > 0n
                    ? `${telemetry.vault.lastLatencySeconds.toString()}s`
                    : "—"}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 border-t border-[var(--ob-border-subtle)] pt-3 text-[11px] ob-tabular">
              <div
                className={`rounded-md border px-2.5 py-2 ${
                  activeTier === "GREEN"
                    ? "border-[color-mix(in_oklch,var(--ob-green)_55%,transparent)] bg-[var(--ob-green-tint)]"
                    : "border-[var(--ob-border-subtle)] bg-[var(--ob-surface-recessed)] opacity-65"
                }`}
              >
                <div className="font-semibold text-[var(--ob-green)]">GREEN · Nominal</div>
                <div className="mt-0.5 text-[var(--ob-text-secondary)]">100% cap · 0.10%</div>
              </div>
              <div
                className={`rounded-md border px-2.5 py-2 ${
                  activeTier === "AMBER"
                    ? "border-[color-mix(in_oklch,var(--ob-amber)_55%,transparent)] bg-[var(--ob-amber-tint)]"
                    : "border-[var(--ob-border-subtle)] bg-[var(--ob-surface-recessed)] opacity-65"
                }`}
              >
                <div className="font-semibold text-[var(--ob-amber)]">AMBER · Guard</div>
                <div className="mt-0.5 text-[var(--ob-text-secondary)]">20% cap · 1.50%</div>
              </div>
              <div
                className={`rounded-md border px-2.5 py-2 ${
                  activeTier === "RED"
                    ? "border-[color-mix(in_oklch,var(--ob-red)_55%,transparent)] bg-[var(--ob-red-tint)]"
                    : "border-[var(--ob-border-subtle)] bg-[var(--ob-surface-recessed)] opacity-65"
                }`}
              >
                <div className="font-semibold text-[var(--ob-red)]">RED · Freeze</div>
                <div className="mt-0.5 text-[var(--ob-text-secondary)]">0% · Locked</div>
              </div>
            </div>
          </div>

          <div className="ob-panel p-5 lg:col-span-7 flex flex-col justify-between gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[var(--ob-accent)]" aria-hidden="true" />
                <h2 className="text-sm font-semibold tracking-tight">
                  Live EWMA &amp; Callback Telemetry
                </h2>
              </div>
              <span className="ob-tabular text-xs text-[var(--ob-text-muted)]">
                Mode: {mode === "local" ? "Local Hardhat EVM (31337)" : "Public Testnets"} · Polled{" "}
                {telemetry ? new Date(telemetry.fetchedAtIso).toLocaleTimeString() : "…"}
              </span>
            </div>

            {hasDeployedContracts ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="ob-subpanel p-3.5">
                    <div className="text-xs text-[var(--ob-text-muted)]">Pool Spot Price</div>
                    <div className="ob-tabular mt-1 text-lg font-semibold">
                      {telemetry?.pool ? formatE18(telemetry.pool.spotPriceE18, 2) : "—"}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--ob-text-muted)]">oUSD / oETH</div>
                  </div>
                  <div className="ob-subpanel p-3.5">
                    <div className="text-xs text-[var(--ob-text-muted)]">Lasna EWMA</div>
                    <div className="ob-tabular mt-1 text-lg font-semibold">
                      {telemetry?.reactive ? formatE18(telemetry.reactive.ewmaPriceE18, 2) : "—"}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--ob-text-muted)]">
                      20% α non-RED
                    </div>
                  </div>
                  <div className="ob-subpanel p-3.5">
                    <div className="text-xs text-[var(--ob-text-muted)]">Spot Deviation</div>
                    <div className="ob-tabular mt-1 text-lg font-semibold">
                      {deviationPct !== null ? `${deviationPct.toFixed(2)}%` : "—"}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--ob-text-muted)]">
                      AMBER ≥ 3% · RED ≥ 8%
                    </div>
                  </div>
                  <div className="ob-subpanel p-3.5">
                    <div className="text-xs text-[var(--ob-text-muted)]">Reactions / Callbacks</div>
                    <div className="ob-tabular mt-1 text-lg font-semibold">
                      {telemetry?.reactive
                        ? `${telemetry.reactive.totalReactions.toString()} / ${telemetry.reactive.totalCallbacks.toString()}`
                        : "—"}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--ob-text-muted)]">
                      Seq #{telemetry?.vault?.lastReactionSeq.toString() ?? "0"}
                    </div>
                  </div>
                </div>
                <TelemetryChart
                  reactive={telemetry?.reactive ?? null}
                  liveSpotPriceE18={telemetry?.pool?.spotPriceE18 ?? null}
                />
              </div>
            ) : (
              <div className="ob-subpanel p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <Terminal className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ob-accent)]" aria-hidden="true" />
                  <div>
                    <h3 className="text-sm font-semibold">
                      Testnet Contracts Awaiting Deployment
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--ob-text-secondary)]">
                      All three public RPC endpoints above are live. Deploy the contracts with your
                      funded testnet wallet to populate live pool reserves, EWMA telemetry, and
                      verified cross-chain TxIDs—or switch to{" "}
                      <button
                        type="button"
                        onClick={() => setMode("local")}
                        className="font-semibold text-[var(--ob-accent)] underline underline-offset-2"
                      >
                        Local EVM
                      </button>{" "}
                      while running <code className="font-mono">npm run deploy:local</code>.
                    </p>
                  </div>
                </div>
                <pre className="overflow-x-auto rounded-md border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-canvas)] p-3 font-mono text-xs text-[var(--ob-text-secondary)]">
{`cd submissions/reactive-omni-breaker/app
npm run fund:lasna
npm run deploy:testnet
npm run prove:loop`}
                </pre>
              </div>
            )}
          </div>
        </section>

        <SignalFlowRail
          originName={telemetry?.manifest.chains.origin.name ?? "Base Sepolia"}
          originChainId={telemetry?.manifest.chains.origin.chainId ?? 84532}
          destName={telemetry?.manifest.chains.destination.name ?? "Base Sepolia"}
          destChainId={telemetry?.manifest.chains.destination.chainId ?? 84532}
          activeTier={activeTier}
          totalReactions={telemetry?.reactive ? telemetry.reactive.totalReactions.toString() : "0"}
          totalCallbacks={telemetry?.reactive ? telemetry.reactive.totalCallbacks.toString() : "0"}
        />

        {/* 3-Column Pipeline Cards */}
        <section id="pipeline" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Origin: Base Sepolia */}
          <article data-tour="origin" className="ob-panel p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ob-accent)]">
                  1 · Origin Chain
                </span>
                <span className="ob-tabular text-xs text-[var(--ob-text-muted)]">
                  Chain {telemetry?.manifest.chains.origin.chainId ?? 84532}
                </span>
              </div>
              <h2 className="text-lg font-semibold">
                {telemetry?.manifest.chains.origin.name ?? "Base Sepolia"} · OmniPool
              </h2>
              <div className="ob-subpanel p-3 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--ob-text-muted)]">Contract</span>
                  <span className="font-mono">{shortAddress(telemetry?.manifest.contracts.omniPool ?? "")}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--ob-text-muted)]">Reserves (oETH / oUSD)</span>
                  <span className="ob-tabular font-medium">
                    {telemetry?.pool
                      ? `${formatE18(telemetry.pool.reserveA, 1)} / ${formatE18(telemetry.pool.reserveB, 0)}`
                      : "—"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--ob-text-muted)]">State Sequence</span>
                  <span className="ob-tabular font-medium">
                    {telemetry?.pool ? `#${telemetry.pool.sequence.toString()}` : "—"}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-2.5 border-t border-[var(--ob-border-subtle)] pt-3">
              <div className="flex items-center gap-2">
                <label htmlFor="swap-input" className="sr-only">
                  Swap oETH amount
                </label>
                <input
                  id="swap-input"
                  type="number"
                  step="0.1"
                  min="0.01"
                  value={swapAmount}
                  onChange={(e) => setSwapAmount(e.target.value)}
                  className="ob-subpanel ob-tabular w-24 px-2.5 py-2 text-xs"
                />
                <button
                  type="button"
                  disabled={!hasDeployedContracts || !walletAddress}
                  onClick={() => void handleSwapAForB()}
                  className="ob-subpanel ob-interactive flex-1 min-h-9 px-3 py-2 text-xs font-medium disabled:opacity-45"
                >
                  Swap oETH → oUSD
                </button>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="drain-input" className="sr-only">
                  Remove LP basis points
                </label>
                <input
                  id="drain-input"
                  type="number"
                  step="100"
                  min="100"
                  max="9500"
                  value={drainBps}
                  onChange={(e) => setDrainBps(e.target.value)}
                  className="ob-subpanel ob-tabular w-24 px-2.5 py-2 text-xs"
                />
                <button
                  type="button"
                  disabled={!hasDeployedContracts || !walletAddress}
                  onClick={() => void handleRemoveLiquidity()}
                  className="ob-interactive flex-1 min-h-9 rounded-lg border border-[color-mix(in_oklch,var(--ob-red)_45%,transparent)] bg-[var(--ob-red-tint)] px-3 py-2 text-xs font-medium text-[var(--ob-red)] disabled:opacity-45"
                >
                  Drain LP (bps)
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={!hasDeployedContracts || !walletAddress}
                  onClick={() => void handleClaimFaucet()}
                  className="ob-subpanel ob-interactive min-h-8 px-2.5 py-1 text-[11px] font-medium text-[var(--ob-accent)] disabled:opacity-45"
                >
                  Claim 10 oETH
                </button>
                {telemetry?.manifest.chains.origin.explorerUrl &&
                isValidAddress(telemetry.manifest.contracts.omniPool) ? (
                  <a
                    href={`${telemetry.manifest.chains.origin.explorerUrl}/address/${telemetry.manifest.contracts.omniPool}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ob-accent)]"
                  >
                    <span>Basescan</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                ) : null}
              </div>
            </div>
          </article>

          {/* Reactive Brain: Reactive Lasna */}
          <article data-tour="brain" className="ob-panel p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ob-accent)]">
                  2 · Reactive Brain
                </span>
                <span className="ob-tabular text-xs text-[var(--ob-text-muted)]">
                  Chain {telemetry?.manifest.chains.reactive.chainId ?? 5318007}
                </span>
              </div>
              <h2 className="text-lg font-semibold">
                {telemetry?.manifest.chains.reactive.name ?? "Reactive Lasna"} · OmniBreaker
              </h2>
              <div className="ob-subpanel p-3 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--ob-text-muted)]">Reactive Contract</span>
                  <span className="font-mono">
                    {shortAddress(telemetry?.manifest.contracts.omniBreakerReactive ?? "")}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--ob-text-muted)]">System Subscription</span>
                  <span className="font-medium">
                    {telemetry?.reactive
                      ? telemetry.reactive.subscribed
                        ? "Active (0x8888…8888)"
                        : "Inactive"
                      : "—"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--ob-text-muted)]">Hysteresis Recovery</span>
                  <span className="ob-tabular font-medium">
                    {telemetry?.reactive
                      ? `${telemetry.reactive.healthyStreak}/${telemetry.reactive.requiredHealthyStreak} healthy · ${telemetry.reactive.cooldownSeconds.toString()}s cooldown`
                      : "—"}
                  </span>
                </div>
              </div>
            </div>

            <div className="ob-subpanel p-3 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-[var(--ob-text-secondary)]">
                <AlertTriangle className="h-4 w-4 text-[var(--ob-accent)]" aria-hidden="true" />
                <span>Uses timestamp deltas (compliant with 200ms Base blocks)</span>
              </div>
              {telemetry?.manifest.chains.reactive.explorerUrl &&
              isValidAddress(telemetry.manifest.contracts.omniBreakerReactive) ? (
                <a
                  href={`${telemetry.manifest.chains.reactive.explorerUrl}/address/${telemetry.manifest.contracts.omniBreakerReactive}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[var(--ob-accent)]"
                >
                  <span>Reactscan</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              ) : null}
            </div>
          </article>

          {/* Destination: Base Sepolia Shield */}
          <article data-tour="vault" className="ob-panel p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ob-accent)]">
                  3 · Destination Shield
                </span>
                <span className="ob-tabular text-xs text-[var(--ob-text-muted)]">
                  Chain {telemetry?.manifest.chains.destination.chainId ?? 84532}
                </span>
              </div>
              <h2 className="text-lg font-semibold">
                {telemetry?.manifest.chains.destination.name ?? "Base Sepolia"} · ShieldVault
              </h2>
              <div className="ob-subpanel p-3 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--ob-text-muted)]">Vault Contract</span>
                  <span className="font-mono">
                    {shortAddress(telemetry?.manifest.contracts.contagionShieldVault ?? "")}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--ob-text-muted)]">Total Protected ETH</span>
                  <span className="ob-tabular font-medium">
                    {telemetry?.vault
                      ? `${Number(formatEther(telemetry.vault.totalUserDeposits)).toFixed(4)} ETH`
                      : "—"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--ob-text-muted)]">Your Deposit</span>
                  <span className="ob-tabular font-medium">
                    {telemetry?.vault && telemetry.vault.userBalance !== null
                      ? `${Number(formatEther(telemetry.vault.userBalance)).toFixed(4)} ETH`
                      : walletAddress
                        ? "0.0000 ETH"
                        : "Connect wallet"}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-2.5 border-t border-[var(--ob-border-subtle)] pt-3">
              <div className="flex items-center gap-2">
                <label htmlFor="vault-input" className="sr-only">
                  Vault ETH amount
                </label>
                <input
                  id="vault-input"
                  type="number"
                  step="0.001"
                  min="0.0001"
                  value={vaultAmount}
                  onChange={(e) => setVaultAmount(e.target.value)}
                  className="ob-subpanel ob-tabular w-24 px-2.5 py-2 text-xs"
                />
                <button
                  type="button"
                  disabled={!hasDeployedContracts || !walletAddress}
                  onClick={() => void handleVaultAction("deposit")}
                  className="ob-subpanel ob-interactive flex-1 min-h-9 px-3 py-2 text-xs font-medium disabled:opacity-45"
                >
                  Deposit
                </button>
                <button
                  type="button"
                  disabled={!hasDeployedContracts || !walletAddress}
                  onClick={() => void handleVaultAction("withdraw")}
                  className="ob-subpanel ob-interactive flex-1 min-h-9 px-3 py-2 text-xs font-medium disabled:opacity-45"
                >
                  Withdraw
                </button>
              </div>
              {telemetry?.manifest.chains.destination.explorerUrl &&
              isValidAddress(telemetry.manifest.contracts.contagionShieldVault) ? (
                <div className="flex justify-end pt-1">
                  <a
                    href={`${telemetry.manifest.chains.destination.explorerUrl}/address/${telemetry.manifest.contracts.contagionShieldVault}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ob-accent)]"
                  >
                    <span>Basescan Vault</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
              ) : null}
            </div>
          </article>
        </section>

        <LiveProofStepper
          manifest={telemetry?.manifest ?? DEFAULT_TESTNET_MANIFEST}
          reactive={telemetry?.reactive ?? null}
          vault={telemetry?.vault ?? null}
        />

        {/* High-Density Semantic Audit Ledger */}
        <section id="ledger" data-tour="ledger" className="ob-panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ob-border-subtle)] px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold tracking-tight">
                On-Chain Threat &amp; Callback Audit Ledger
              </h2>
              <p className="mt-0.5 text-xs text-[var(--ob-text-muted)]">
                Immutable posture history recorded on ContagionShieldVault via verified Reactive
                Omni callbacks.
              </p>
            </div>
            <div className="ob-subpanel flex items-center p-0.5 text-xs" role="group" aria-label="Table density">
              <button
                type="button"
                onClick={() => setDensity("compact")}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  density === "compact"
                    ? "bg-[var(--ob-accent-tint)] text-[var(--ob-text-primary)]"
                    : "text-[var(--ob-text-secondary)]"
                }`}
              >
                Compact
              </button>
              <button
                type="button"
                onClick={() => setDensity("standard")}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  density === "standard"
                    ? "bg-[var(--ob-accent-tint)] text-[var(--ob-text-primary)]"
                    : "text-[var(--ob-text-secondary)]"
                }`}
              >
                Standard
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-start text-xs">
              <thead>
                <tr className="border-b border-[var(--ob-border-subtle)] bg-[var(--ob-surface-recessed)] text-[var(--ob-text-secondary)]">
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">Seq</th>
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">Posture</th>
                  <th scope="col" className="px-4 py-2.5 text-end font-medium">Deviation</th>
                  <th scope="col" className="px-4 py-2.5 text-end font-medium">Liquidity Δ</th>
                  <th scope="col" className="px-4 py-2.5 text-end font-medium">Withdraw Cap</th>
                  <th scope="col" className="px-4 py-2.5 text-end font-medium">Exit Fee</th>
                  <th scope="col" className="px-4 py-2.5 text-end font-medium">Latency</th>
                  <th scope="col" className="px-4 py-2.5 text-end font-medium">Callback Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ob-border-subtle)] ob-tabular">
                {telemetry?.vault && telemetry.vault.history.length > 0 ? (
                  telemetry.vault.history.map((row) => {
                    const label = tierLabel(row.tier);
                    const styles = getTierStyles(label);
                    const padY = density === "compact" ? "py-2" : "py-3.5";
                    return (
                      <tr key={row.reactionSeq.toString()} className="hover:bg-[var(--ob-surface-recessed)]">
                        <td className={`px-4 ${padY} font-mono font-medium`}>
                          #{row.reactionSeq.toString()}
                        </td>
                        <td className={`px-4 ${padY}`}>
                          <span
                            className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${styles.bg} ${styles.border} ${styles.color}`}
                          >
                            {label}
                          </span>
                        </td>
                        <td className={`px-4 ${padY} text-end`}>
                          {(Number(row.deviationBps) / 100).toFixed(2)}%
                        </td>
                        <td className={`px-4 ${padY} text-end`}>
                          {(Number(row.liquidityDeltaBps) / 100).toFixed(2)}%
                        </td>
                        <td className={`px-4 ${padY} text-end`}>
                          {(Number(row.maxWithdrawBps) / 100).toFixed(0)}%
                        </td>
                        <td className={`px-4 ${padY} text-end`}>
                          {(Number(row.exitFeeBps) / 100).toFixed(2)}%
                        </td>
                        <td className={`px-4 ${padY} text-end font-medium text-[var(--ob-accent)]`}>
                          {row.latencySeconds.toString()}s
                        </td>
                        <td className={`px-4 ${padY} text-end text-[var(--ob-text-muted)]`}>
                          {new Date(Number(row.callbackTimestamp) * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-[var(--ob-text-muted)]">
                      {hasDeployedContracts
                        ? "No cross-chain posture transitions recorded yet. Trigger a swap or liquidity event on OmniPool."
                        : "Deploy contracts or switch to Local EVM to inspect live on-chain posture transitions."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {telemetry?.manifest.transactions?.proofSwaps &&
          telemetry.manifest.transactions.proofSwaps.length > 0 ? (
            <div data-tour="proofs" className="border-t border-[var(--ob-border-subtle)] bg-[var(--ob-surface-recessed)] px-5 py-3 space-y-2">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="font-semibold text-[var(--ob-text-secondary)]">
                  Origin Proof Transactions:
                </span>
                {telemetry.manifest.transactions.proofSwaps.map((p) => {
                  const explorer = telemetry.manifest.chains.origin.explorerUrl;
                  return explorer ? (
                    <a
                      key={p.originTxHash}
                      href={`${explorer}/tx/${p.originTxHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-panel)] px-2.5 py-1 font-mono text-[11px] hover:border-[var(--ob-accent)]"
                    >
                      <ArrowRight className="h-3 w-3 text-[var(--ob-accent)]" aria-hidden="true" />
                      <span>{p.label}:</span>
                      <span className="text-[var(--ob-text-secondary)]">{shortAddress(p.originTxHash)}</span>
                      <ExternalLink className="h-2.5 w-2.5 text-[var(--ob-text-muted)]" aria-hidden="true" />
                    </a>
                  ) : (
                    <span
                      key={p.originTxHash}
                      className="inline-flex items-center gap-1.5 rounded border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-panel)] px-2.5 py-1 font-mono text-[11px]"
                    >
                      <ArrowRight className="h-3 w-3 text-[var(--ob-accent)]" aria-hidden="true" />
                      <span>{p.label}:</span>
                      <span className="text-[var(--ob-text-secondary)]">{shortAddress(p.originTxHash)}</span>
                    </span>
                  );
                })}
              </div>
              {telemetry.manifest.transactions.destinationPostureLogs &&
              telemetry.manifest.transactions.destinationPostureLogs.length > 0 ? (
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-semibold text-[var(--ob-text-secondary)]">
                    Verified Callback TxIDs:
                  </span>
                  {telemetry.manifest.transactions.destinationPostureLogs.map((c) => {
                    const explorer = telemetry.manifest.chains.destination.explorerUrl;
                    return explorer ? (
                      <a
                        key={`${c.reactionSeq}-${c.txHash}`}
                        href={`${explorer}/tx/${c.txHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-panel)] px-2.5 py-1 font-mono text-[11px] hover:border-[var(--ob-accent)]"
                      >
                        <span>Seq #{c.reactionSeq} ({tierLabel(c.tier)} · {c.latencySeconds}s):</span>
                        <span className="text-[var(--ob-text-secondary)]">{shortAddress(c.txHash)}</span>
                        <ExternalLink className="h-2.5 w-2.5 text-[var(--ob-text-muted)]" aria-hidden="true" />
                      </a>
                    ) : null;
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      </main>

      <CommandPalette open={paletteOpen} onClose={closePalette} actions={paletteActions} />
    </div>
  );
}
