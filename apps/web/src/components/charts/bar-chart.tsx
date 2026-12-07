"use client";

import { useState } from "react";

import type { ChartProps } from "./line-chart";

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
const MAX_BAR_W = 48;

/** Clamp tooltip rect so it stays inside the SVG viewport. */
function clampTipX(cx: number): number {
  const right = VIEW_W - PAD_RIGHT;
  if (cx + TIP_W / 2 > right) return right - TIP_W;
  if (cx - TIP_W / 2 < PAD_LEFT) return PAD_LEFT;
  return cx - TIP_W / 2;
}

/**
 * Render-only bar chart.
 *
 * Accepts pre-computed `{ labels, values }` from the data layer.
 * Does NOT compute percentages, sums, groupings, or domain aggregations.
 * Internal math is limited to mapping values → SVG pixel coordinates.
 */
export function BarChart({ labels, values }: ChartProps) {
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
  const slotW = PLOT_W / count;
  const barW = Math.max(4, Math.min(slotW * 0.6, MAX_BAR_W));

  const xCenter = (i: number) => PAD_LEFT + i * slotW + slotW / 2;
  const barH = (v: number) => (v / max) * PLOT_H;
  const barY = (v: number) => PAD_TOP + PLOT_H - barH(v);

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className="w-full overflow-visible"
      role="img"
      aria-label="Bar chart"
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

      {/* Bars + hit areas */}
      {values.map((v, i) => (
        <g
          key={i}
          onMouseEnter={() => setActiveIdx(i)}
          onMouseLeave={() => setActiveIdx(null)}
          style={{ cursor: "default" }}
        >
          {/* Full-slot invisible hit area for easy hover */}
          <rect
            x={PAD_LEFT + i * slotW}
            y={PAD_TOP}
            width={slotW}
            height={PLOT_H}
            fill="transparent"
          />
          <rect
            x={xCenter(i) - barW / 2}
            y={barY(v)}
            width={barW}
            height={barH(v)}
            rx="3"
            fill={activeIdx === i ? "#D6A84F" : "#1F2A44"}
            fillOpacity={activeIdx === i ? 1 : 0.85}
          />
        </g>
      ))}

      {/* X-axis labels */}
      {labels.map((label, i) => (
        <text
          key={i}
          x={xCenter(i)}
          y={VIEW_H - 8}
          textAnchor="middle"
          fontSize="10"
          fill="#6B7280"
        >
          {label}
        </text>
      ))}

      {/* Tooltip */}
      {activeIdx !== null && (
        <g role="tooltip" aria-live="polite">
          <rect
            x={clampTipX(xCenter(activeIdx))}
            y={barY(values[activeIdx]) - TIP_H - 8}
            width={TIP_W}
            height={TIP_H}
            rx="4"
            fill="#1F2A44"
          />
          <text
            x={clampTipX(xCenter(activeIdx)) + TIP_W / 2}
            y={barY(values[activeIdx]) - TIP_H - 8 + 15}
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
