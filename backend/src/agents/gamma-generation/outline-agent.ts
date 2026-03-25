import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../../config/env";
import { createChatModel } from "../../lib/openai-chat";

export const outlineAgentOutputSchema = z.object({
  title: z.string().min(1),
  slides: z.array(
    z.object({
      title: z.string().min(1),
      objective: z.string().min(1),
    }),
  ),
});

export type OutlineAgentInput = {
  topic: string;
  tone?: "professional" | "casual" | "educational";
  slideCount: number;
};

export type OutlineAgentOutput = z.infer<typeof outlineAgentOutputSchema>;

function deterministicOutline(input: OutlineAgentInput): OutlineAgentOutput {
  const n = input.slideCount;
  const slides = Array.from({ length: n }).map((_, i) => {
    const k = i + 1;
    if (k === 1) {
      return { title: input.topic, objective: `Frame what the audience will learn about ${input.topic}.` };
    }
    if (k === n) {
      return { title: "Conclusion", objective: "Summarize outcomes and provide clear next actions." };
    }
    return {
      title: `Key concept ${k - 1}`,
      objective: `Explain one important part of ${input.topic} and its practical implication.`,
    };
  });
  return { title: input.topic, slides };
}

export async function outlineAgent(input: OutlineAgentInput): Promise<OutlineAgentOutput> {
  if (!env.OPENAI_API_KEY) return deterministicOutline(input);

  const model = createChatModel(0.35);

  const tone = input.tone ?? "professional";
  const schema = outlineAgentOutputSchema.refine(
    (v) => v.slides.length === input.slideCount,
    "slides array must match slideCount exactly",
  );

  const structured = model.withStructuredOutput(schema);

  try {
    const result = await structured.invoke([
      new SystemMessage(
        [
          "Outline Agent",
          "Generate a Gamma-inspired presentation outline.",
          "STRICT JSON only. No markdown, no commentary.",
          "",
          "Rules:",
          "- First slide must be the title slide (its objective frames the deck).",
          "- Last slide must be the conclusion slide (its objective summarizes outcomes + next actions).",
          "- slides.length must equal slideCount exactly.",
          "- Avoid duplicate phrasing across slide titles; keep each slide title outcome-oriented.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Topic: ${input.topic}`,
          `Tone: ${tone}`,
          `slideCount (exact): ${input.slideCount}`,
          "",
          "Return:",
          "- title: deck title",
          "- slides: array of { title, objective }",
        ].join("\n"),
      ),
    ]);

    // If model returns a valid schema, it already matches slideCount, but we defensively slice/pad.
    const slides = Array.isArray(result.slides) ? result.slides.slice(0, input.slideCount) : [];
    while (
      slides.length < input.slideCount
    )
      slides.push(slides[slides.length - 1] ?? { title: "Slide", objective: "Objective" });
    return { title: result.title, slides };
  } catch {
    // Fallback: still produce strict JSON output so the job can proceed.
    return deterministicOutline(input);
  }
}

