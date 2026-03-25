import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";

export const themeSuggestionOutputSchema = z.object({
  themeName: z.enum(["default", "dark", "minimal"]),
  reasoning: z.string().min(1),
});

export type ThemeSuggestionInput = {
  presentationTitle: string;
  topic: string;
};

export type ThemeSuggestionOutput = z.infer<typeof themeSuggestionOutputSchema>;

function fallbackThemeSuggestion(input: ThemeSuggestionInput): ThemeSuggestionOutput {
  const text = `${input.presentationTitle} ${input.topic}`.toLowerCase();
  if (/\b(ai|tech|cloud|cyber|engineering|platform|data)\b/.test(text)) {
    return { themeName: "dark", reasoning: "Tech-heavy topic fits a dark modern theme." };
  }
  if (/\b(brand|design|creative|story|campaign|art)\b/.test(text)) {
    return { themeName: "default", reasoning: "Creative narrative fits a colorful premium look." };
  }
  return { themeName: "minimal", reasoning: "Business/professional topic favors a minimal style." };
}

export async function themeSuggestionAgent(input: ThemeSuggestionInput): Promise<ThemeSuggestionOutput> {
  if (!env.OPENAI_API_KEY) return fallbackThemeSuggestion(input);
  const model = createChatModel(0.2);
  const structured = model.withStructuredOutput(themeSuggestionOutputSchema);
  try {
    return await structured.invoke([
      new SystemMessage(
        [
          "You are a Theme Suggestion Agent.",
          "Return STRICT JSON only.",
          "Rules:",
          "- business or finance topics => minimal",
          "- creative or branding topics => default",
          "- technology topics => dark",
          "Use only: default | dark | minimal",
        ].join("\n"),
      ),
      new HumanMessage(`presentationTitle: ${input.presentationTitle}\ntopic: ${input.topic}`),
    ]);
  } catch {
    return fallbackThemeSuggestion(input);
  }
}

