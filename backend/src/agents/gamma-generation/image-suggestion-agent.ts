import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../../config/env";
import { createChatModel } from "../../lib/openai-chat";

export const imageSuggestionOutputSchema = z.object({
  imagePrompt: z.string().min(5),
  keywords: z.array(z.string().min(2)).min(1).max(6),
});

export type ImageSuggestionInput = {
  slideTitle: string;
  objective: string;
  bullets: string[];
  description?: string;
};

export type ImageSuggestionOutput = z.infer<typeof imageSuggestionOutputSchema>;

function deterministicImage(input: ImageSuggestionInput): ImageSuggestionOutput {
  const kw = [input.slideTitle.split(" ")[0] ?? "key", "premium", "presentation", input.objective.split(" ")[0] ?? "idea"].filter(
    Boolean,
  ) as string[];
  return {
    imagePrompt: `A high-quality editorial photo representing: ${input.slideTitle}`,
    keywords: kw.slice(0, 5),
  };
}

export async function imageSuggestionAgent(input: ImageSuggestionInput): Promise<ImageSuggestionOutput> {
  if (!env.OPENAI_API_KEY) return deterministicImage(input);

  const model = createChatModel(0.35);
  const structured = model.withStructuredOutput(imageSuggestionOutputSchema);

  try {
    return await structured.invoke([
      new SystemMessage(
        [
          "Image Suggestion Agent",
          "Suggest a stock-photo search prompt and vivid keywords.",
          "Return STRICT JSON only.",
          "",
          "Rules:",
          "- imagePrompt: 1 sentence, no quotes.",
          "- keywords: 1–4 vivid phrases (2–5 words each) for stock image search. No URLs.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Slide title: ${input.slideTitle}`,
          `Objective: ${input.objective}`,
          `Bullets: ${JSON.stringify(input.bullets)}`,
          `Description: ${input.description ?? ""}`,
        ].join("\n"),
      ),
    ]);
  } catch {
    return deterministicImage(input);
  }
}

