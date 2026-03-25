import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";

export const chartOutputSchema = z.object({
  chartType: z.enum(["bar", "line", "pie", "donut", "stacked_bar"]),
  title: z.string().min(1),
  xLabel: z.string().min(1).default("Category"),
  yLabel: z.string().min(1).default("Value"),
  legendTitle: z.string().min(1).default("Distribution"),
  series: z
    .array(
      z.object({
        key: z.string().min(1),
        label: z.string().min(1),
      }),
    )
    .optional(),
  data: z.array(z.record(z.string(), z.union([z.string(), z.number()]))).min(2).max(12),
});

export type ChartOutput = {
  chartType: "bar" | "line" | "pie" | "donut" | "stacked_bar";
  title: string;
  xLabel: string;
  yLabel: string;
  legendTitle: string;
  series?: Array<{ key: string; label: string }>;
  data: Array<Record<string, string | number>>;
};

function parseNumericDataFromText(text: string): Array<{ label: string; value: number }> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const extracted: Array<{ label: string; value: number }> = [];
  for (const line of lines) {
    const m = line.match(/^(.+?)[:\-]\s*(-?\d[\d,]*(?:\.\d+)?)\s*%?$/);
    if (!m) continue;
    const val = Number(String(m[2]).replace(/,/g, ""));
    if (!Number.isFinite(val)) continue;
    extracted.push({ label: m[1]!.trim().slice(0, 40), value: val });
  }
  return extracted;
}

function chooseChartType(text: string, data: Array<{ label: string; value: number }>): "bar" | "line" | "pie" | "donut" {
  const lower = text.toLowerCase();
  if (/\b(trend|growth|decline|over time|month|year|quarter|timeline)\b/.test(lower)) return "line";
  const sum = data.reduce((acc, d) => acc + d.value, 0);
  const likelyShare = sum > 0 && sum <= 105 && data.every((d) => d.value >= 0 && d.value <= 100);
  if (/\b(share|distribution|split|composition|mix|portion|breakdown)\b/.test(lower) || likelyShare) {
    return data.length >= 4 ? "donut" : "pie";
  }
  if (data.length >= 8) return "bar";
  return "bar";
}

function normalizeSeriesOutput(raw: ChartOutput): ChartOutput {
  const rows = raw.data
    .map((r, idx) => {
      const out: Record<string, number | string> = { ...(r as Record<string, string | number>) };
      const lbl = typeof out.label === "string" ? out.label.trim() : "";
      out.label = lbl || `Row ${idx + 1}`;
      for (const [k, v] of Object.entries(out)) {
        if (k === "label") continue;
        if (typeof v === "number") continue;
        const n = Number(String(v).replace(/,/g, "").trim());
        if (Number.isFinite(n)) out[k] = n;
        else delete out[k];
      }
      return out;
    })
    .filter((r) => typeof r.label === "string") as Array<Record<string, number | string>>;
  const numericKeys = new Set<string>();
  for (const row of rows) {
    for (const [k, v] of Object.entries(row)) {
      if (k === "label") continue;
      if (typeof v === "number" && Number.isFinite(v)) numericKeys.add(k);
    }
  }

  if (numericKeys.size === 0) {
    for (const row of rows) row.value = 0;
    numericKeys.add("value");
  }

  const orderedKeys = [...numericKeys];
  const series =
    raw.series && raw.series.length > 0
      ? raw.series.filter((s) => orderedKeys.includes(s.key))
      : orderedKeys.map((k) => ({ key: k, label: k === "value" ? "Value" : k }));

  const nextType =
    raw.chartType === "stacked_bar" && series.length <= 1
      ? "bar"
      : raw.chartType === "pie" || raw.chartType === "donut"
        ? raw.chartType
        : raw.chartType;

  return {
    ...raw,
    chartType: nextType,
    series,
    data: rows as ChartOutput["data"],
  };
}

function fallbackChart(text: string): ChartOutput {
  const data = parseNumericDataFromText(text);
  if (data.length < 2) {
    throw new Error("Not enough numeric context to generate chart data. Provide at least two labeled numeric values.");
  }
  const chartType = chooseChartType(text, data);
  return {
    chartType,
    title: "Data Insights",
    xLabel: chartType === "line" || chartType === "bar" ? "Category" : "Segments",
    yLabel: "Value",
    legendTitle: chartType === "donut" || chartType === "pie" ? "Share breakdown" : "Series",
    series: [{ key: "value", label: "Value" }],
    data,
  };
}

export async function chartAgent(slideContent: string): Promise<ChartOutput> {
  if (!env.OPENAI_API_KEY) return fallbackChart(slideContent);
  const model = createChatModel(0.1);
  const structured = model.withStructuredOutput(chartOutputSchema);
  try {
    const raw = await structured.invoke([
      new SystemMessage(
        [
          "You are a chart extraction agent for presentation slides.",
          "Return STRICT JSON only.",
          "Pick the MOST APPROPRIATE chartType by data intent:",
          "- comparison => bar",
          "- trend/time sequence => line",
          "- composition/distribution => pie or donut (prefer donut when 4+ segments)",
          "- if there are multiple numeric series per category, use stacked_bar (or line for multi-trend if time-based)",
          "When multi-series exists, include `series` with key/label and keep matching numeric keys in each data row.",
          "Also generate xLabel, yLabel, and legendTitle that are meaningful.",
          "Use only numbers present in provided content. Do not hallucinate numeric values.",
          "If content is ambiguous, keep labels generic but values must come from content.",
        ].join("\n"),
      ),
      new HumanMessage(`Slide content:\n${slideContent}`),
    ]);
    return normalizeSeriesOutput({
      ...raw,
      xLabel: raw.xLabel ?? "Category",
      yLabel: raw.yLabel ?? "Value",
      legendTitle: raw.legendTitle ?? "Distribution",
    });
  } catch {
    return fallbackChart(slideContent);
  }
}

