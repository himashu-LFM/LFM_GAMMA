import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";

export const styleProfileSchema = z.object({
  style: z.enum(["photo", "illustration"]),
  tone: z.enum(["dark", "light"]),
  colorPalette: z.array(z.string().min(1)).min(2).max(8),
  contrast: z.enum(["high", "medium"]),
});

export type StyleProfile = z.infer<typeof styleProfileSchema>;

export type StyleConsistencyInput = {
  presentationId: string;
  slides: Array<{ title: string; summary: string }>;
};

function fallbackProfile(): StyleProfile {
  return {
    style: "photo",
    tone: "light",
    colorPalette: ["#0f172a", "#f8fafc", "#38bdf8"],
    contrast: "medium",
  };
}

function profileToEmbeddingText(p: StyleProfile): string {
  return [
    `Visual style: ${p.style}.`,
    `Overall tone: ${p.tone} background mood.`,
    `Palette: ${p.colorPalette.join(", ")}.`,
    `Contrast: ${p.contrast}.`,
    "Maintain consistent look across all slide imagery.",
  ].join(" ");
}

/**
 * Analyzes early slides to lock a deck-wide visual style (enforced during image selection).
 */
export async function styleConsistencyAgent(input: StyleConsistencyInput): Promise<StyleProfile> {
  if (!env.OPENAI_API_KEY || input.slides.length === 0) {
    return fallbackProfile();
  }

  const model = createChatModel(0.15);
  const structured = model.withStructuredOutput(styleProfileSchema);

  const brief = input.slides
    .slice(0, 3)
    .map((s, i) => `Slide ${i + 1}: ${s.title}\n${s.summary}`)
    .join("\n---\n");

  try {
    return await structured.invoke([
      new SystemMessage(
        [
          "You are a design intelligence agent for presentation decks.",
          "Infer ONE coherent style profile for all images in this presentation.",
          "Prefer photo for business/real-world decks; illustration for conceptual/educational when appropriate.",
          "colorPalette: 3–6 hex or named colors that fit the deck (not random).",
          "Return STRICT JSON matching the schema.",
        ].join("\n"),
      ),
      new HumanMessage(`presentationId: ${input.presentationId}\n\nEarly slides:\n${brief}`),
    ]);
  } catch {
    return fallbackProfile();
  }
}

export { profileToEmbeddingText };
