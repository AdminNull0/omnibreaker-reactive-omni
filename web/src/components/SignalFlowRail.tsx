import { ArrowRight, Cpu, Layers, Shield } from "lucide-react";

interface SignalFlowRailProps {
  originName: string;
  originChainId: number;
  destName: string;
  destChainId: number;
  activeTier: "GREEN" | "AMBER" | "RED" | "UNCONFIGURED";
  totalReactions: string;
  totalCallbacks: string;
}

export function SignalFlowRail({
  originName,
  originChainId,
  destName,
  destChainId,
  activeTier,
  totalReactions,
  totalCallbacks,
}: SignalFlowRailProps) {
  return (
    <section
      aria-label="Cross-chain reactive signal pipeline"
      data-tour="rail"
      className="ob-panel px-5 py-4"
    >
      <div className="grid grid-cols-1 items-center gap-3 lg:grid-cols-11">
        <div className="ob-subpanel flex items-center gap-3 px-3.5 py-2.5 lg:col-span-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--ob-accent-tint)] text-[var(--ob-accent)]">
            <Layers className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-[var(--ob-text-muted)]">
              Origin · {originChainId}
            </div>
            <div className="truncate text-xs font-semibold text-[var(--ob-text-primary)]">
              {originName} · OmniPool (200ms)
            </div>
          </div>
        </div>

        <div className="flex items-center justify-center gap-2 text-[11px] text-[var(--ob-text-muted)] lg:col-span-1">
          <span className="ob-pulse-dot h-2 w-2 rounded-full bg-[var(--ob-accent)]" aria-hidden="true" />
          <ArrowRight className="h-4 w-4 text-[var(--ob-accent)]" aria-hidden="true" />
        </div>

        <div className="ob-subpanel flex items-center gap-3 px-3.5 py-2.5 lg:col-span-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--ob-accent-tint)] text-[var(--ob-accent)]">
            <Cpu className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-[var(--ob-text-muted)]">
              Reactive Lasna · 5318007 (~1s)
            </div>
            <div className="ob-tabular truncate text-xs font-semibold text-[var(--ob-text-primary)]">
              SYSTEM 0x8888… · {totalReactions} evals → {totalCallbacks} callbacks
            </div>
          </div>
        </div>

        <div className="flex items-center justify-center gap-2 text-[11px] text-[var(--ob-text-muted)] lg:col-span-1">
          <span className="ob-pulse-dot h-2 w-2 rounded-full bg-[var(--ob-green)]" aria-hidden="true" />
          <ArrowRight className="h-4 w-4 text-[var(--ob-green)]" aria-hidden="true" />
        </div>

        <div className="ob-subpanel flex items-center gap-3 px-3.5 py-2.5 lg:col-span-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--ob-green-tint)] text-[var(--ob-green)]">
            <Shield className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-[var(--ob-text-muted)]">
              Shield · {destChainId}
            </div>
            <div className="truncate text-xs font-semibold text-[var(--ob-text-primary)]">
              {destName} · Proxy Guard ({activeTier})
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
