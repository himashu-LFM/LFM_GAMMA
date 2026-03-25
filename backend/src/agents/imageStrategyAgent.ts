import { z } from "zod";
import type { VisualIntentOutput } from "./visualIntentAgent";

export const imageStrategySchema = z.object({
  action: z.enum(["generate", "search", "skip"]),
  reason: z.string().min(1),
});

export type ImageStrategyOutput = z.infer<typeof imageStrategySchema>;

export function imageStrategyAgent(intent: VisualIntentOutput): ImageStrategyOutput {
  if (intent.visualType === "data") {
    return { action: "skip", reason: "Data slide should use chart visualization instead of decorative image." };
  }
  if (intent.confidence < 0.45 || intent.visualType === "none") {
    return { action: "skip", reason: "Low confidence visual intent; skipping image to avoid misleading output." };
  }
  if (intent.visualType === "real-world" || intent.visualType === "process") {
    return { action: "search", reason: "Real-world/process slides are more reliable with stock-style imagery." };
  }
  if (intent.visualType === "abstract" || intent.visualType === "concept") {
    return { action: "generate", reason: "Conceptual slide benefits from generated illustration." };
  }
  return { action: "search", reason: "Defaulting to search for professional relevance." };
}

