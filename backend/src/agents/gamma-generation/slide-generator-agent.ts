import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../../config/env";
import { createChatModel } from "../../lib/openai-chat";

export const slideGeneratorOutputSchema = z.object({
  title: z.string().min(1),
  bullets: z.array(z.string().min(1)).min(4).max(6),
  description: z.string().optional(),
});

export type SlideGeneratorInput = {
  slideTitle: string;
  objective: string;
  tone: "professional" | "casual" | "educational";
};

export type SlideGeneratorOutput = z.infer<typeof slideGeneratorOutputSchema>;

function deterministicSlide(input: SlideGeneratorInput): SlideGeneratorOutput {
  const topic = input.slideTitle;
  return {
    title: input.slideTitle,
    bullets: [
      `${topic} directly influences measurable outcomes across the target audience`,
      `Teams can apply this approach in phased, low-risk implementation cycles`,
      `A concrete example makes trade-offs and decisions easier to understand`,
      `Clear ownership and timelines turn strategy into repeatable execution`,
    ],
    description: input.objective,
  };
}

export async function slideGeneratorAgent(input: SlideGeneratorInput): Promise<SlideGeneratorOutput> {
  if (!env.OPENAI_API_KEY) return deterministicSlide(input);

  const model = createChatModel(0.4);

  const structured = model.withStructuredOutput(slideGeneratorOutputSchema);

  try {
    const result = await structured.invoke([
      new SystemMessage(
        [
          "Slide Generator Agent",
          "Write slide content in a Gamma-inspired style.",
          "Return STRICT JSON only.",
          "",
          "Rules:",
          "- bullets: 4-6 concise but descriptive bullet strings.",
          "- each bullet should be about 8-14 words and carry one specific idea.",
          "- bullets must support the objective (avoid unrelated filler).",
          "- title: keep it aligned with slideTitle meaning.",
          "- description: optional 1-2 sentence summary that adds depth beyond bullets.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Tone: ${input.tone}`,
          `Slide title: ${input.slideTitle}`,
          `Objective: ${input.objective}`,
        ].join("\n"),
      ),
    ]);

    const bullets = Array.isArray(result.bullets) ? result.bullets.slice(0, 6).filter(Boolean) : [];
    const fixedBullets = bullets.length < 4 ? [...bullets, "Key point"].slice(0, 4) : bullets;
    return { ...result, bullets: fixedBullets as string[] };
  } catch {
    return deterministicSlide(input);
  }
}

