import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";
import type { VisualIntentOutput } from "./visualIntentAgent";

const outputSchema = z.object({
  queries: z.array(z.string().min(4)).min(3).max(5),
});

export type QueryExpansionOutput = z.infer<typeof outputSchema>;

function fallbackQueries(intent: VisualIntentOutput): QueryExpansionOutput {
  const base = `${intent.primarySubject} ${intent.context}`.trim();
  return {
    queries: [
      `${intent.primarySubject} professional ${intent.style} ${intent.mood}`,
      `${base} modern workplace authentic`,
      `${intent.primarySubject} industry context editorial`,
      `${intent.primarySubject} clean composition presentation`,
    ].slice(0, 4),
  };
}

/**
 * Step 2 — Query Expansion Agent: 3–5 high-quality search queries for stock APIs.
 */
export async function queryExpansionAgent(intent: VisualIntentOutput): Promise<QueryExpansionOutput> {
  if (!env.OPENAI_API_KEY) return fallbackQueries(intent);

  const model = createChatModel(0.35);
  const structured = model.withStructuredOutput(outputSchema);

  try {
    return await structured.invoke([
      new SystemMessage(
        [
          "You expand visual search queries for stock photo APIs (Unsplash/Pexels).",
          "Return STRICT JSON: { queries: string[] } with 3–5 distinct queries.",
          "Queries must be concrete, searchable, and aligned with primarySubject + context.",
          "Prefer: real environments, professional settings, specific roles or objects.",
          "Avoid: sci-fi, fantasy, vague words like 'success' alone, generic 'innovation' without subject.",
        ].join("\n"),
      ),
      new HumanMessage(JSON.stringify(intent, null, 2)),
    ]);
  } catch {
    return fallbackQueries(intent);
  }
}
