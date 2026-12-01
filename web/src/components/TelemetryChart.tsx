import { useState } from "react";
import { formatEther } from "viem";
import { tierLabel, type ReactiveSnapshot } from "../lib/telemetry";

interface TelemetryChartProps {
  reactive: ReactiveSnapshot | null;
  liveSpotPriceE18: bigint | null;
}

interface ChartPoint {
  id: string;
  label: string;
  tier: "GREEN" | "AMBER" | "RED";
  spot: number;
  ewma: number;
  deviationPct: number;
  liquidityDeltaPct: number;
  timestampSec: number;
}

function toNum(val: bigint): number {
  const n = Number(formatEther(val));
  return Number.isFinite(n) ? n : 0;
}

function tierVar(tier: "GREEN" | "AMBER" | "RED"): string {
  if (tier === "RED") return "var(--ob-red)";
  if (tier === "AMBER") return "var(--ob-amber)";
  return "var(--ob-green)";
}

export function TelemetryChart({ reactive, liveSpotPriceE18 }: TelemetryChartProps) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  if (!reactive || reactive.ewmaPriceE18 === 0n) {
    return null;
  }

  // Build chronological points from real on-chain transitions + current live sample
  const ordered = [...reactive.transitions].reverse();
  const points: ChartPoint[] = ordered.map((tr) => ({
    id: `seq-${tr.reactionSeq.toString()}`,
    label: `Seq #${tr.reactionSeq.toString()}`,
    tier: tierLabel(tr.toTier) === "UNCONFIGURED" ? "GREEN" : (tierLabel(tr.toTier) as "GREEN" | "AMBER" | "RED"),
    spot: toNum(tr.spotPriceE18),
    ewma: toNum(tr.ewmaPriceE18),
    deviationPct: Number(tr.deviationBps) / 100,
    liquidityDeltaPct: Number(tr.liquidityDeltaBps) / 100,
    timestampSec: Number(tr.originTimestamp),
  }));

  const liveEwma = toNum(reactive.ewmaPriceE18);
  const liveSpot = liveSpotPriceE18 ? toNum(liveSpotPriceE18) : liveEwma;
  const liveDevPct = liveEwma > 0 ? (Math.abs(liveSpot - liveEwma) / liveEwma) * 100 : 0;
  const liveTier = tierLabel(reactive.currentTier);

  points.push({
    id: "live-head",
    label: "Live",
    tier: liveTier === "UNCONFIGURED" ? "GREEN" : liveTier,
    spot: liveSpot,
    ewma: liveEwma,
    deviationPct: liveDevPct,
    liquidityDeltaPct: 0,
    timestampSec: Number(reactive.lastEventTimestamp),
  });

  // Prepend baseline reference point if we have at least 1 transition so the trajectory opens cleanly
  if (ordered.length > 0 && points.length >= 2) {
    const first = points[0];
    points.unshift({
      id: "baseline-init",
      label: "Init",
      tier: "GREEN",
      spot: first.ewma,
      ewma: first.ewma,
      deviationPct: 0,
      liquidityDeltaPct: 0,
      timestampSec: first.timestampSec,
    });
  }

  const W = 640;
  const H = 200;
  const padStart = 54;
  const padEnd = 20;
  const padTop = 20;
  const padBottom = 32;
  const plotW = W - padStart - padEnd;
  const plotH = H - padTop - padBottom;

  const allValues = points.flatMap((p) => [p.spot, p.ewma, p.ewma * 1.035, p.ewma * 0.945]);
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const span = Math.max(rawMax - rawMin, 10);
  const yMin = rawMin - span * 0.12;
  const yMax = rawMax + span * 0.12;

  const xFor = (i: number) =>
    points.length <= 1 ? padStart + plotW / 2 : padStart + (i / (points.length - 1)) * plotW;
  const yFor = (val: number) =>
    padTop + ((yMax - val) / Math.max(yMax - yMin, 1)) * plotH;

  const spotPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${xFor(i).toFixed(1)},${yFor(p.spot).toFixed(1)}`)
    .join(" ");
  const ewmaPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${xFor(i).toFixed(1)},${yFor(p.ewma).toFixed(1)}`)
    .join(" ");

  // ±3% AMBER band around EWMA
  const bandTop = points.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.ewma * 1.03).toFixed(1)}`);
  const bandBot = [...points]
    .reverse()
    .map((p, ri) => {
      const i = points.length - 1 - ri;
      return `${xFor(i).toFixed(1)},${yFor(p.ewma * 0.97).toFixed(1)}`;
    });
  const amberBandPath = `M${bandTop.join(" L")} L${bandBot.join(" L")} Z`;

  const gridTicks = [yMax - span * 0.1, (yMax + yMin) / 2, yMin + span * 0.1];
  const activeIdx = selectedIdx !== null && selectedIdx < points.length ? selectedIdx : points.length - 1;
  const activePoint = points[activeIdx];

  return (
    <div className="ob-subpanel p-3.5 space-y-2.5" data-tour="chart">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-[var(--ob-text-primary)]">
            Spot vs Poison-Resistant EWMA
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ob-text-muted)]">
            <span className="inline-block h-0.5 w-3 bg-[var(--ob-accent)]" aria-hidden="true" />
            <span>Spot</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ob-text-muted)]">
            <span
              className="inline-block h-0.5 w-3 border-b border-dashed border-[var(--ob-text-secondary)]"
              aria-hidden="true"
            />
            <span>EWMA</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ob-text-muted)]">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm bg-[var(--ob-amber-tint)] border border-[color-mix(in_oklch,var(--ob-amber)_45%,transparent)]"
              aria-hidden="true"
            />
            <span>±3% AMBER Band</span>
          </span>
        </div>

        <div className="ob-tabular flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-semibold text-[var(--ob-text-primary)]">{activePoint.label}</span>
          <span
            className="rounded px-1.5 py-0.5 font-semibold"
            style={{
              color: tierVar(activePoint.tier),
              backgroundColor: "var(--ob-surface-panel)",
            }}
          >
            {activePoint.tier}
          </span>
          <span className="text-[var(--ob-text-secondary)]">
            Spot {activePoint.spot.toFixed(2)} · EWMA {activePoint.ewma.toFixed(2)} · Δ{" "}
            {activePoint.deviationPct.toFixed(2)}%
          </span>
        </div>
      </div>

      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Spot price versus poison-resistant EWMA chart"
        className="w-full h-auto block"
      >
        <title>Spot price versus poison-resistant EWMA chart</title>

        {gridTicks.map((tick, idx) => {
          const y = yFor(tick);
          return (
            <g key={idx}>
              <line
                x1={padStart}
                y1={y}
                x2={W - padEnd}
                y2={y}
                stroke="var(--ob-border-subtle)"
                strokeDasharray="3 4"
                strokeWidth="1"
              />
              <text
                x={padStart - 8}
                y={y + 4}
                textAnchor="end"
                fill="var(--ob-text-muted)"
                fontSize="10"
                fontFamily="ui-monospace, monospace"
              >
                {tick.toFixed(0)}
              </text>
            </g>
          );
        })}

        <path d={amberBandPath} fill="var(--ob-amber-tint)" />

        <path
          d={ewmaPath}
          fill="none"
          stroke="var(--ob-text-secondary)"
          strokeWidth="1.75"
          strokeDasharray="5 4"
        />

        <path
          d={spotPath}
          fill="none"
          stroke="var(--ob-accent)"
          strokeWidth="2.25"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {points.map((p, i) => {
          const cx = xFor(i);
          const cy = yFor(p.spot);
          const selected = i === activeIdx;
          const color = tierVar(p.tier);
          return (
            <g key={p.id}>
              {selected ? (
                <circle
                  cx={cx}
                  cy={cy}
                  r="9"
                  fill="none"
                  stroke={color}
                  strokeWidth="1.5"
                  opacity="0.6"
                />
              ) : null}
              <circle
                cx={cx}
                cy={cy}
                r={selected ? "5.5" : "4.25"}
                fill={color}
                stroke="var(--ob-surface-canvas)"
                strokeWidth="1.75"
                className="cursor-pointer"
                onMouseEnter={() => setSelectedIdx(i)}
                onClick={() => setSelectedIdx(i)}
              />
              <text
                x={cx}
                y={H - 10}
                textAnchor="middle"
                fill={selected ? "var(--ob-text-primary)" : "var(--ob-text-muted)"}
                fontSize="10"
                fontFamily="ui-monospace, monospace"
              >
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
