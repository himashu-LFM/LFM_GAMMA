import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";

export const suggestionSchema = z.object({
  type: z.enum(["content", "design", "visual", "structure"]),
  message: z.string().min(1),
  action: z.enum(["improve", "grammar", "simplify", "visual", "layout"]).optional(),
});

export const suggestionOutputSchema = z.object({
  suggestions: z.array(suggestionSchema).min(1).max(6),
});

export type SuggestionInput = {
  slideContent: {
    title: string;
    bullets: string[];
  };
};

export type SuggestionOutput = z.infer<typeof suggestionOutputSchema>;

function fallbackSuggestions(input: SuggestionInput): SuggestionOutput {
  const bullets = input.slideContent.bullets ?? [];
  const suggestions: z.infer<typeof suggestionSchema>[] = [];
  if (input.slideContent.title.trim().split(/\s+/).length > 8) {
    suggestions.push({
      type: "content",
      message: "Headline is long. Consider a shorter, outcome-focused title.",
      action: "improve",
    });
  }
  if (bullets.length > 5) {
    suggestions.push({
      type: "structure",
      message: "This slide feels dense. Consider splitting into two slides.",
      action: "layout",
    });
  }
  suggestions.push({
    type: "visual",
    message: "Add a visual or chart to improve scanability.",
    action: "visual",
  });
  return { suggestions: suggestions.slice(0, 4) };
}

export async function suggestionAgent(input: SuggestionInput): Promise<SuggestionOutput> {
  if (!env.OPENAI_API_KEY) return fallbackSuggestions(input);
  const model = createChatModel(0.2);
  const structured = model.withStructuredOutput(suggestionOutputSchema);
  try {
    return await structured.invoke([
      new SystemMessage(
        [
          "You are Slide Suggestion Agent for Gamma-like decks.",
          "Return STRICT JSON only matching schema.",
          "Analyze clarity, engagement, and completeness.",
          "Provide actionable suggestions, no fluff.",
          "Do not invent slide facts.",
        ].join("\n"),
      ),
      new HumanMessage(`Slide JSON: ${JSON.stringify(input.slideContent)}`),
    ]);
  } catch {
    return fallbackSuggestions(input);
  }
}

