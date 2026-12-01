import { useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Shield } from "lucide-react";
import { formatEther } from "viem";
import { shortAddress, type DeploymentManifest } from "../lib/chains";
import { tierLabel, type ReactiveSnapshot, type VaultSnapshot } from "../lib/telemetry";

interface LiveProofStepperProps {
  manifest: DeploymentManifest;
  reactive: ReactiveSnapshot | null;
  vault: VaultSnapshot | null;
}

function tierBadgeClass(tier: "GREEN" | "AMBER" | "RED"): string {
  if (tier === "RED") {
    return "text-[var(--ob-red)] bg-[var(--ob-red-tint)] border-[color-mix(in_oklch,var(--ob-red)_45%,transparent)]";
  }
  if (tier === "AMBER") {
    return "text-[var(--ob-amber)] bg-[var(--ob-amber-tint)] border-[color-mix(in_oklch,var(--ob-amber)_45%,transparent)]";
  }
  return "text-[var(--ob-green)] bg-[var(--ob-green-tint)] border-[color-mix(in_oklch,var(--ob-green)_45%,transparent)]";
}

function describeStep(seq: string, toTier: "GREEN" | "AMBER" | "RED"): { title: string; summary: string } {
  if (seq === "1") {
    return {
      title: "Moderate Swap Triggers AMBER Guard",
      summary:
        "A 2.5 oETH swap pushes Spot >3% away from the Lasna EWMA. SYSTEM dispatches requestCallbackV_1_0, tightening vault exits to 20% per tx with a 1.50% fee.",
    };
  }
  if (seq === "2" || toTier === "RED") {
    return {
      title: "35% Liquidity Drain Trips RED Circuit Break",
      summary:
        "A rapid LP withdrawal triggers an immediate RED posture callback. ContagionShieldVault locks all withdrawals (CircuitBreakerActive) while OmniBreakerReactive freezes EWMA updates to prevent flash-crash poisoning.",
    };
  }
  if (seq === "3") {
    return {
      title: "Cooldown-Gated Recovery: RED → AMBER",
      summary:
        "After rebalancing back within <1% of EWMA and waiting past the 30s timestamp cooldown, two consecutive healthy swaps step the vault down one tier—preventing oscillation.",
    };
  }
  return {
    title: "Full Recovery: AMBER → GREEN Nominal",
    summary:
      "After a second 30s timestamp cooldown and two more healthy ticks, ContagionShieldVault restores 100% withdrawals and the standard 0.10% fee.",
  };
}

export function LiveProofStepper({ manifest, reactive, vault }: LiveProofStepperProps) {
  const [activeIndex, setActiveIndex] = useState(0);

  if (!vault || vault.history.length === 0) {
    return null;
  }

  // Chronological order (Seq #1 -> Seq #4)
  const steps = [...vault.history].reverse();
  const transitionsBySeq = new Map(
    (reactive?.transitions ?? []).map((tr) => [tr.reactionSeq.toString(), tr])
  );
  const reactiveLogsBySeq = new Map(
    (manifest.transactions?.reactiveCallbackLogs ?? []).map((l) => [l.reactionSeq, l.txHash])
  );
  const destLogsBySeq = new Map(
    (manifest.transactions?.destinationPostureLogs ?? []).map((l) => [l.reactionSeq, l.txHash])
  );

  // Map proof swap hashes to each sequence cleanly when present
  const originHashForSeq = (seqStr: string): string | undefined => {
    const swaps = manifest.transactions?.proofSwaps ?? [];
    if (seqStr === "1") return swaps[1]?.originTxHash;
    if (seqStr === "2") return swaps[2]?.originTxHash;
    if (seqStr === "3") return swaps[4]?.originTxHash;
    if (seqStr === "4") return swaps[6]?.originTxHash;
    return undefined;
  };

  const safeIdx = Math.min(activeIndex, steps.length - 1);
  const current = steps[safeIdx];
  const seqStr = current.reactionSeq.toString();
  const tier = (tierLabel(current.tier) === "UNCONFIGURED"
    ? "GREEN"
    : tierLabel(current.tier)) as "GREEN" | "AMBER" | "RED";
  const tr = transitionsBySeq.get(seqStr);
  const meta = describeStep(seqStr, tier);

  const originTx = originHashForSeq(seqStr);
  const reactiveTx = reactiveLogsBySeq.get(seqStr);
  const callbackTx = destLogsBySeq.get(seqStr);

  const originExp = manifest.chains.origin.explorerUrl;
  const reactiveExp = manifest.chains.reactive.explorerUrl;
  const destExp = manifest.chains.destination.explorerUrl;

  return (
    <section
      id="walkthrough"
      data-tour="walkthrough"
      aria-label="Interactive On-Chain Proof Walkthrough"
      className="ob-panel p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Shield className="h-4 w-4 text-[var(--ob-accent)]" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold tracking-tight">
              Interactive On-Chain Proof Walkthrough (No Wallet Required)
            </h2>
            <p className="text-xs text-[var(--ob-text-muted)]">
              Step through all {steps.length} verified testnet transitions and inspect real
              Origin → Reactive → Callback proofs.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={safeIdx === 0}
            onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
            className="ob-subpanel ob-interactive inline-flex min-h-8 items-center gap-1 px-2.5 py-1 text-xs font-medium disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Prev</span>
          </button>
          <button
            type="button"
            disabled={safeIdx >= steps.length - 1}
            onClick={() => setActiveIndex((i) => Math.min(steps.length - 1, i + 1))}
            className="ob-subpanel ob-interactive inline-flex min-h-8 items-center gap-1 px-2.5 py-1 text-xs font-medium disabled:opacity-40"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="tablist" aria-label="Proof steps">
        {steps.map((s, idx) => {
          const sTier = (tierLabel(s.tier) === "UNCONFIGURED"
            ? "GREEN"
            : tierLabel(s.tier)) as "GREEN" | "AMBER" | "RED";
          const selected = idx === safeIdx;
          return (
            <button
              key={s.reactionSeq.toString()}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveIndex(idx)}
              className={`ob-interactive rounded-lg border px-3 py-2 text-start text-xs ob-tabular ${
                selected
                  ? "border-[color-mix(in_oklch,var(--ob-accent)_65%,transparent)] bg-[var(--ob-accent-tint)]"
                  : "border-[var(--ob-border-subtle)] bg-[var(--ob-surface-recessed)] hover:border-[var(--ob-border-strong)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-[var(--ob-text-primary)]">
                  Seq #{s.reactionSeq.toString()}
                </span>
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${tierBadgeClass(sTier)}`}
                >
                  {sTier}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-[var(--ob-text-muted)]">
                Latency: {s.latencySeconds.toString()}s · Cap {(Number(s.maxWithdrawBps) / 100).toFixed(0)}%
              </div>
            </button>
          );
        })}
      </div>

      <div className="ob-subpanel p-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-6 space-y-2">
          <div className="flex items-center gap-2">
            <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${tierBadgeClass(tier)}`}>
              {tier}
            </span>
            <h3 className="text-sm font-semibold text-[var(--ob-text-primary)]">{meta.title}</h3>
          </div>
          <p className="text-xs leading-relaxed text-[var(--ob-text-secondary)]">{meta.summary}</p>
        </div>

        <div className="lg:col-span-6 grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs ob-tabular">
          <div className="rounded-md border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-panel)] p-2.5">
            <div className="text-[11px] text-[var(--ob-text-muted)]">Spot / EWMA</div>
            <div className="mt-1 font-semibold">
              {tr
                ? `${Number(formatEther(tr.spotPriceE18)).toFixed(0)} / ${Number(formatEther(tr.ewmaPriceE18)).toFixed(0)}`
                : "—"}
            </div>
          </div>
          <div className="rounded-md border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-panel)] p-2.5">
            <div className="text-[11px] text-[var(--ob-text-muted)]">Deviation</div>
            <div className="mt-1 font-semibold">
              {(Number(current.deviationBps) / 100).toFixed(2)}%
            </div>
          </div>
          <div className="rounded-md border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-panel)] p-2.5">
            <div className="text-[11px] text-[var(--ob-text-muted)]">Liquidity Δ</div>
            <div className="mt-1 font-semibold">
              {(Number(current.liquidityDeltaBps) / 100).toFixed(2)}%
            </div>
          </div>
          <div className="rounded-md border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-panel)] p-2.5">
            <div className="text-[11px] text-[var(--ob-text-muted)]">E2E Latency</div>
            <div className="mt-1 font-semibold text-[var(--ob-accent)]">
              {current.latencySeconds.toString()}s
            </div>
          </div>
        </div>

        <div className="lg:col-span-12 flex flex-wrap items-center gap-2 border-t border-[var(--ob-border-subtle)] pt-3 text-[11px] font-mono">
          {originTx && originExp ? (
            <a
              href={`${originExp}/tx/${originTx}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-panel)] px-2.5 py-1 hover:border-[var(--ob-accent)]"
            >
              <span>1. Origin Tx: {shortAddress(originTx)}</span>
              <ExternalLink className="h-3 w-3 text-[var(--ob-accent)]" aria-hidden="true" />
            </a>
          ) : null}
          {reactiveTx && reactiveExp ? (
            <a
              href={`${reactiveExp}/tx/${reactiveTx}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-panel)] px-2.5 py-1 hover:border-[var(--ob-accent)]"
            >
              <span>2. Reactive Lasna: {shortAddress(reactiveTx)}</span>
              <ExternalLink className="h-3 w-3 text-[var(--ob-accent)]" aria-hidden="true" />
            </a>
          ) : null}
          {callbackTx && destExp ? (
            <a
              href={`${destExp}/tx/${callbackTx}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded border border-[var(--ob-border-subtle)] bg-[var(--ob-surface-panel)] px-2.5 py-1 hover:border-[var(--ob-accent)]"
            >
              <span>3. Shield Callback: {shortAddress(callbackTx)}</span>
              <ExternalLink className="h-3 w-3 text-[var(--ob-accent)]" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
