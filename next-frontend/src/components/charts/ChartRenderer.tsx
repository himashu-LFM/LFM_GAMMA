"use client";

import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  Label,
} from "recharts";
import { useEffect, useRef, useState } from "react";

export type ChartPayload = {
  chartType: "bar" | "line" | "pie" | "donut" | "stacked_bar" | "area" | "stacked_area" | "horizontal_bar";
  title: string;
  xLabel?: string;
  yLabel?: string;
  legendTitle?: string;
  series?: Array<{ key: string; label: string }>;
  data: Array<{ label: string; value?: number; [k: string]: string | number | undefined }>;
};

type Props = {
  chart: ChartPayload;
  className?: string;
};

const PIE_COLORS = ["#60a5fa", "#34d399", "#f59e0b", "#f472b6", "#a78bfa", "#22d3ee"];
const SERIES_COLORS = ["#60a5fa", "#34d399", "#f59e0b", "#f472b6", "#a78bfa", "#22d3ee", "#fb7185"];

export function ChartRenderer({ chart, className }: Props) {
  const isPieLike = chart.chartType === "pie" || chart.chartType === "donut";
  const inferredSeries =
    chart.series?.length
      ? chart.series
      : Object.keys(chart.data?.[0] ?? {})
          .filter((k) => k !== "label")
          .map((k) => ({ key: k, label: k === "value" ? "Value" : k }));
  const series = inferredSeries.length ? inferredSeries : [{ key: "value", label: "Value" }];
  const primarySeriesKey = series[0]?.key ?? "value";

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [canRender, setCanRender] = useState(false);

  // Avoid Recharts warnings when the container is mounted but hidden/collapsed.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      setCanRender(rect.width > 0 && rect.height > 0);
    };

    update();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);

    const t = window.requestAnimationFrame(update);
    return () => {
      ro?.disconnect();
      window.cancelAnimationFrame(t);
    };
  }, []);

  return (
    <div className={className}>
      <div className="mb-2 text-xs font-semibold text-zinc-200">{chart.title}</div>
      <div
        ref={wrapRef}
        className="h-52 w-full rounded-xl border border-zinc-700/60 bg-zinc-900/70 p-2 min-w-0 min-h-0"
      >
        {canRender ? (
          <ResponsiveContainer width="100%" height="100%">
          {chart.chartType === "line" ? (
            <LineChart data={chart.data}>
              <CartesianGrid strokeDasharray="3 3" stroke="#3f3f46" />
              <XAxis dataKey="label" stroke="#a1a1aa">
                {chart.xLabel ? <Label value={chart.xLabel} position="insideBottom" offset={-2} fill="#a1a1aa" /> : null}
              </XAxis>
              <YAxis stroke="#a1a1aa">
                {chart.yLabel ? <Label value={chart.yLabel} angle={-90} position="insideLeft" fill="#a1a1aa" /> : null}
              </YAxis>
              <Tooltip />
              <Legend wrapperStyle={{ color: "#a1a1aa", fontSize: "11px" }} />
              {series.map((s, idx) => (
                <Line
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
              ))}
            </LineChart>
          ) : chart.chartType === "area" || chart.chartType === "stacked_area" ? (
            <AreaChart data={chart.data}>
              <CartesianGrid strokeDasharray="3 3" stroke="#3f3f46" />
              <XAxis dataKey="label" stroke="#a1a1aa">
                {chart.xLabel ? <Label value={chart.xLabel} position="insideBottom" offset={-2} fill="#a1a1aa" /> : null}
              </XAxis>
              <YAxis stroke="#a1a1aa">
                {chart.yLabel ? <Label value={chart.yLabel} angle={-90} position="insideLeft" fill="#a1a1aa" /> : null}
              </YAxis>
              <Tooltip />
              <Legend wrapperStyle={{ color: "#a1a1aa", fontSize: "11px" }} />
              {series.map((s, idx) => (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                  fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                  fillOpacity={0.22}
                  stackId={chart.chartType === "stacked_area" ? "stack-area-1" : undefined}
                />
              ))}
            </AreaChart>
          ) : isPieLike ? (
            <PieChart>
              <Tooltip />
              <Pie
                data={chart.data}
                dataKey={primarySeriesKey}
                nameKey="label"
                outerRadius={75}
                innerRadius={chart.chartType === "donut" ? 42 : 0}
                label={false}
                labelLine={false}
              >
                {chart.data.map((entry, index) => (
                  <Cell key={`${entry.label}-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                ))}
              </Pie>
            </PieChart>
          ) : chart.chartType === "horizontal_bar" ? (
            <BarChart data={chart.data} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" stroke="#3f3f46" />
              <XAxis type="number" stroke="#a1a1aa">
                {chart.yLabel ? <Label value={chart.yLabel} position="insideBottom" offset={-2} fill="#a1a1aa" /> : null}
              </XAxis>
              <YAxis dataKey="label" type="category" stroke="#a1a1aa" width={80}>
                {chart.xLabel ? <Label value={chart.xLabel} angle={-90} position="insideLeft" fill="#a1a1aa" /> : null}
              </YAxis>
              <Tooltip />
              <Legend wrapperStyle={{ color: "#a1a1aa", fontSize: "11px" }} />
              {series.map((s, idx) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                  radius={[0, 6, 6, 0]}
                />
              ))}
            </BarChart>
          ) : (
            <BarChart data={chart.data}>
              <CartesianGrid strokeDasharray="3 3" stroke="#3f3f46" />
              <XAxis dataKey="label" stroke="#a1a1aa">
                {chart.xLabel ? <Label value={chart.xLabel} position="insideBottom" offset={-2} fill="#a1a1aa" /> : null}
              </XAxis>
              <YAxis stroke="#a1a1aa">
                {chart.yLabel ? <Label value={chart.yLabel} angle={-90} position="insideLeft" fill="#a1a1aa" /> : null}
              </YAxis>
              <Tooltip />
              <Legend wrapperStyle={{ color: "#a1a1aa", fontSize: "11px" }} />
              {series.map((s, idx) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                  radius={chart.chartType === "stacked_bar" ? [0, 0, 0, 0] : [6, 6, 0, 0]}
                  stackId={chart.chartType === "stacked_bar" ? "stack-1" : undefined}
                />
              ))}
            </BarChart>
          )}
          </ResponsiveContainer>
        ) : (
          <div className="h-full w-full animate-pulse rounded-lg bg-white/5" />
        )}
      </div>
      {isPieLike ? (
        <div className="mt-2">
          {chart.legendTitle ? <div className="mb-1 text-[10px] text-zinc-400">{chart.legendTitle}</div> : null}
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
            {chart.data.map((entry, index) => (
              <div key={`${entry.label}-${index}`} className="inline-flex min-w-0 items-center gap-1.5 text-zinc-300">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                  style={{ backgroundColor: PIE_COLORS[index % PIE_COLORS.length] }}
                />
                <span className="max-w-[8.5rem] truncate" title={String(entry.label)}>
                  {String(entry.label)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

