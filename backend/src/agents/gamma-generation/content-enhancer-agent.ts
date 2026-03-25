import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../../config/env";
import { createChatModel } from "../../lib/openai-chat";

export const contentEnhancerOutputSchema = z.object({
  improvedBullets: z.array(z.string().min(1)).min(4).max(6),
});

export type ContentEnhancerInput = {
  slideTitle: string;
  objective: string;
  tone: "professional" | "casual" | "educational";
  bullets: string[];
};

export type ContentEnhancerOutput = z.infer<typeof contentEnhancerOutputSchema>;

function deterministicEnhance(input: ContentEnhancerInput): ContentEnhancerOutput {
  const bullets = (input.bullets ?? []).filter((b) => typeof b === "string" && b.trim());
  const improved = bullets.slice(0, 6);
  while (improved.length < 4) improved.push("Why this matters");
  return { improvedBullets: improved };
}

export async function contentEnhancerAgent(input: ContentEnhancerInput): Promise<ContentEnhancerOutput> {
  if (!env.OPENAI_API_KEY) return deterministicEnhance(input);

  const model = createChatModel(0.35);

  const structured = model.withStructuredOutput(contentEnhancerOutputSchema);

  try {
    const result = await structured.invoke([
      new SystemMessage(
        [
          "Content Enhancer Agent",
          "Rewrite bullets to be clearer, more engaging, and more story-like while preserving meaning.",
          "Return STRICT JSON only.",
          "",
          "Rules:",
          "- improvedBullets length must remain 4–6.",
          "- each bullet should be around 8-14 words with concrete detail.",
          "- Avoid duplicating slideTitle words verbatim across bullets.",
          "- Keep bullets scannable (short clauses).",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Tone: ${input.tone}`,
          `Slide title: ${input.slideTitle}`,
          `Objective: ${input.objective}`,
          `Current bullets (JSON): ${JSON.stringify(input.bullets)}`,
        ].join("\n"),
      ),
    ]);

    const improvedBullets = Array.isArray(result.improvedBullets) ? result.improvedBullets.slice(0, 6) : [];
    while (improvedBullets.length < 4) improvedBullets.push("Why this matters");
    return { improvedBullets };
  } catch {
    return deterministicEnhance(input);
  }
}

