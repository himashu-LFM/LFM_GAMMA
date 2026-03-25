import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";

const promptSchema = z.object({
  finalPrompt: z.string().min(12),
});

export type ImagePromptInput = {
  searchQuery: string;
  avoid: string[];
  style: "photo" | "illustration" | "minimal";
};

export type ImagePromptOutput = z.infer<typeof promptSchema>;

function fallbackPrompt(input: ImagePromptInput): ImagePromptOutput {
  const avoidTerms = Array.isArray(input.avoid) ? input.avoid.join(", ") : "";
  const style = input.style;
  return {
    finalPrompt: [
      `Professional ${style} visual of ${input.searchQuery}`,
      "Environment: realistic modern workspace or contextual setting",
      "Subject: clear focal subject aligned with slide intent",
      "Lighting: soft natural light, balanced exposure",
      "Style: presentation-grade, clean composition, editorial quality",
      `Avoid: ${avoidTerms || "cartoon, low quality, blurry, distorted, sci-fi robots"}`,
      "Negative: cartoon, low quality, blurry, text artifacts, watermark",
    ].join(". "),
  };
}

export async function imagePromptAgent(input: ImagePromptInput): Promise<ImagePromptOutput> {
  if (!env.OPENAI_API_KEY) return fallbackPrompt(input);
  const model = createChatModel(0.45);
  const structured = model.withStructuredOutput(promptSchema);
  try {
    return await structured.invoke([
      new SystemMessage(
        [
          "You are a prompt builder agent for presentation image generation.",
          "Return STRICT JSON only.",
          "Build a highly relevant, non-misleading image prompt.",
          "Must include: environment, subject, lighting, style.",
          "Must explicitly include negative terms: cartoon, low quality, blurry.",
          "Inject user-provided avoid terms in the final prompt.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Search query: ${input.searchQuery}`,
          `Avoid terms: ${JSON.stringify(input.avoid ?? [])}`,
          `Style: ${input.style}`,
        ].join("\n"),
      ),
    ]);
  } catch {
    return fallbackPrompt(input);
  }
}

