"use client";
// US07-2: horizontal bar chart of reply rate per channel. Decorative for screen readers:
// the same data is in the accessible table next to it.
// Colours come from the theme tokens in app/globals.css and follow the Light/Dark toggle.
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  LinearScale,
  Tooltip,
  type Plugin,
} from "chart.js";
import { useEffect, useRef, useState } from "react";

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip);

type Props = { rows: { name: string; replyRate: number }[] };

const BAR_THICKNESS = 20;
const ROW_HEIGHT = 32;
const AXIS_HEIGHT = 40;
/** Room right of the longest bar (100%) for its value label. */
const LABEL_SPACE = 44;

/** Draws each bar's value ("58%") just past the end of the bar, in the --chart-text colour. */
function valueLabels(color: string, font: string): Plugin<"bar"> {
  return {
    id: "valueLabels",
    afterDatasetsDraw(chart) {
      const { ctx } = chart;
      const dataset = chart.data.datasets[0];
      ctx.save();
      ctx.fillStyle = color;
      ctx.font = font;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      chart.getDatasetMeta(0).data.forEach((bar, i) => {
        ctx.fillText(`${dataset.data[i]}%`, bar.x + 6, bar.y);
      });
      ctx.restore();
    },
  };
}

/** Re-renders when the theme attribute on <html> changes. */
function useThemeVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setVersion((v) => v + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return version;
}

export function ChannelChart({ rows }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeVersion = useThemeVersion();

  useEffect(() => {
    if (!canvasRef.current) return;
    const css = getComputedStyle(document.documentElement);
    const token = (name: string) => css.getPropertyValue(name).trim();
    const bar = token("--chart-bar");
    const grid = token("--chart-grid");
    const text = token("--chart-text");
    const font = `600 12px ${getComputedStyle(document.body).fontFamily}`;
    // Chart only: highest reply rate first (stable, so ties keep the table's order). The table is unchanged.
    const sorted = [...rows].sort((a, b) => b.replyRate - a.replyRate);

    const chart = new Chart(canvasRef.current, {
      type: "bar",
      data: {
        labels: sorted.map((r) => r.name),
        datasets: [
          {
            label: "Reply rate (%)",
            data: sorted.map((r) => Math.round(r.replyRate * 100)),
            backgroundColor: bar,
            borderRadius: 4,
            barThickness: BAR_THICKNESS,
          },
        ],
      },
      plugins: [valueLabels(text, font)],
      options: {
        // Horizontal bars: channel names on the left, never rotated or cut
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        color: text,
        layout: { padding: { right: LABEL_SPACE } },
        scales: {
          x: {
            min: 0,
            max: 100,
            ticks: { color: text, stepSize: 25, callback: (v) => `${v}%` },
            grid: { color: grid },
            border: { color: grid },
          },
          y: { ticks: { color: text, autoSkip: false }, grid: { display: false }, border: { color: grid } },
        },
        plugins: { tooltip: { callbacks: { label: (ctx) => `${ctx.parsed.x}%` } } },
      },
    });
    return () => chart.destroy();
  }, [rows, themeVersion]);

  return (
    // One row per channel (32 px each) plus room for the axis, at least 160 px
    <div
      className="relative w-full"
      style={{ height: `${Math.max(160, rows.length * ROW_HEIGHT + AXIS_HEIGHT)}px` }}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} />
    </div>
  );
}
