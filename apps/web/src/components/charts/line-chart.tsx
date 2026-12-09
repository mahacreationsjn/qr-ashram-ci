"use client";

import { useState } from "react";

export type ChartProps = {
  /** Pre-computed axis labels — one per data point. No transformation applied. */
  labels: string[];
  /** Pre-computed numeric values — one per label. Must be aligned: labels[i] ↔ values[i]. */
  values: number[];
};

// ─── SVG viewport constants ────────────────────────────────────────────────
const VIEW_W = 480;
const VIEW_H = 200;
const PAD_TOP = 16;
const PAD_RIGHT = 16;
const PAD_BOTTOM = 40;
const PAD_LEFT = 8;
const PLOT_W = VIEW_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = VIEW_H - PAD_TOP - PAD_BOTTOM;
const GRID = [0, 0.25, 0.5, 0.75, 1] as const;
const TIP_W = 112;
const TIP_H = 22;

/** Clamp tooltip rect so it stays inside the SVG viewport. */
function clampTipX(cx: number): number {
  const right = VIEW_W - PAD_RIGHT;
  if (cx + TIP_W / 2 > right) return right - TIP_W;
  if (cx - TIP_W / 2 < PAD_LEFT) return PAD_LEFT;
  return cx - TIP_W / 2;
}

/**
 * Render-only line chart.
 *
 * Accepts pre-computed `{ labels, values }` from the data layer.
 * Does NOT compute percentages, sums, groupings, or domain aggregations.
 * Internal math is limited to mapping values → SVG pixel coordinates.
 */
export function LineChart({ labels, values }: ChartProps) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  if (values.length === 0) {
    return (
      <div className="flex h-[200px] items-center justify-center text-sm text-gray-inst">
        No data available
      </div>
    );
  }

  // ─── Coordinate mapping (rendering math only) ─────────────────────────────
  const max = Math.max(...values) || 1;
  const count = values.length;
  const step = count > 1 ? PLOT_W / (count - 1) : 0;

  const xOf = (i: number) => PAD_LEFT + i * step;
  const yOf = (v: number) => PAD_TOP + (1 - v / max) * PLOT_H;

  const linePoints = values.map((v, i) => `${xOf(i)},${yOf(v)}`).join(" ");
  const areaPoints = `${xOf(0)},${PAD_TOP + PLOT_H} ${linePoints} ${xOf(count - 1)},${PAD_TOP + PLOT_H}`;

  // Render at most 7 x-axis labels to avoid overlap on dense data sets.
  const labelInterval = count <= 10 ? 1 : Math.ceil(count / 7);

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className="w-full overflow-visible"
      role="img"
      aria-label="Line chart"
    >
      {/* Horizontal grid lines */}
      {GRID.map((t) => (
        <line
          key={t}
          x1={PAD_LEFT}
          y1={PAD_TOP + t * PLOT_H}
          x2={VIEW_W - PAD_RIGHT}
          y2={PAD_TOP + t * PLOT_H}
          stroke="#E5E7EB"
          strokeWidth={t === 1 ? 1.5 : 1}
        />
      ))}

      {/* Area fill under the line */}
      <polygon points={areaPoints} fill="#1F2A44" fillOpacity="0.07" />

      {/* Line */}
      <polyline
        points={linePoints}
        fill="none"
        stroke="#1F2A44"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />

      {/* Data points + hover hit areas */}
      {values.map((v, i) => (
        <g
          key={i}
          onMouseEnter={() => setActiveIdx(i)}
          onMouseLeave={() => setActiveIdx(null)}
          style={{ cursor: "default" }}
        >
          {/* Invisible hit area */}
          <circle cx={xOf(i)} cy={yOf(v)} r={14} fill="transparent" />
          <circle
            cx={xOf(i)}
            cy={yOf(v)}
            r={activeIdx === i ? 5 : 3.5}
            fill={activeIdx === i ? "#D6A84F" : "#1F2A44"}
            stroke="white"
            strokeWidth="1.5"
          />
        </g>
      ))}

      {/* X-axis labels */}
      {labels.map((label, i) =>
        i % labelInterval === 0 ? (
          <text
            key={i}
            x={xOf(i)}
            y={VIEW_H - 8}
            textAnchor="middle"
            fontSize="10"
            fill="#6B7280"
          >
            {label}
          </text>
        ) : null,
      )}

      {/* Tooltip */}
      {activeIdx !== null && (
        <g role="tooltip" aria-live="polite">
          <rect
            x={clampTipX(xOf(activeIdx))}
            y={yOf(values[activeIdx]) - TIP_H - 8}
            width={TIP_W}
            height={TIP_H}
            rx="4"
            fill="#1F2A44"
          />
          <text
            x={clampTipX(xOf(activeIdx)) + TIP_W / 2}
            y={yOf(values[activeIdx]) - TIP_H - 8 + 15}
            textAnchor="middle"
            fontSize="10"
            fill="white"
            fontWeight="500"
          >
            {labels[activeIdx]}: {values[activeIdx].toLocaleString()}
          </text>
        </g>
      )}
    </svg>
  );
}
