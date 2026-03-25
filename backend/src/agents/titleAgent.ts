import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";

export const titleRewriteOutputSchema = z.object({
  rewrittenTitle: z.string().min(6),
  styleUsed: z.string().min(2),
  confidence: z.number().min(0).max(1),
  variations: z.array(z.string().min(6)).min(1).max(3).optional(),
});

export type TitleRewriteInput = {
  title: string;
  slideContext?: string;
  tone?: "professional" | "storytelling" | "educational" | "persuasive";
};

export type TitleRewriteOutput = z.infer<typeof titleRewriteOutputSchema>;

const FRAMEWORKS = [
  "How X is Transforming Y",
  "The Future of X in Y",
  "Why X Matters in Y",
  "Understanding X: A Deep Dive",
  "The Impact of X on Y",
  "X Explained Simply",
  "From X to Y: The Evolution",
  "Key Trends in X",
  "Exploring X in Modern Y",
  "X: Opportunities and Challenges",
];

function clampWords(text: string, min = 6, max = 12): string {
  const parts = text
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (parts.length > max) return parts.slice(0, max).join(" ");
  if (parts.length < min) return `${text.trim()} for Better Outcomes`.trim();
  return parts.join(" ");
}

function fallbackTitle(input: TitleRewriteInput): TitleRewriteOutput {
  const t = input.title.trim();
  let rewritten = `The Impact of ${t} on Modern Practice`;
  if (/\bin\b/i.test(t)) {
    rewritten = `How ${t} is Transforming Industries`;
  }
  rewritten = clampWords(rewritten);
  return {
    rewrittenTitle: rewritten,
    styleUsed: "impact",
    confidence: 0.72,
    variations: [rewritten, clampWords(`Why ${t} Matters Today`), clampWords(`${t}: Opportunities and Challenges`)],
  };
}

export async function titleAgent(input: TitleRewriteInput): Promise<TitleRewriteOutput> {
  if (!env.OPENAI_API_KEY) return fallbackTitle(input);

  const model = createChatModel(0.35);
  const structured = model.withStructuredOutput(titleRewriteOutputSchema);

  try {
    const result = await structured.invoke([
      new SystemMessage(
        [
          "You are a Smart Title Rewriting Agent for presentation slides.",
          "Return STRICT JSON only matching schema.",
          `Use one of these frameworks: ${FRAMEWORKS.join(" | ")}`,
          "Rules:",
          "- Keep title concise and impactful.",
          "- Keep rewrittenTitle between 6 and 12 words.",
          "- Avoid clickbait, sensationalism, and factual drift.",
          "- Do not repeat the same structure for all variations.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `title: ${input.title}`,
          `slideContext: ${input.slideContext ?? ""}`,
          `tone: ${input.tone ?? "professional"}`,
          "Return rewrittenTitle, styleUsed, confidence and 2-3 optional variations.",
        ].join("\n"),
      ),
    ]);

    const rewrittenTitle = clampWords(result.rewrittenTitle);
    const variations = Array.isArray(result.variations)
      ? result.variations.map((v) => clampWords(v)).slice(0, 3)
      : [rewrittenTitle];
    return { ...result, rewrittenTitle, variations };
  } catch {
    return fallbackTitle(input);
  }
}

