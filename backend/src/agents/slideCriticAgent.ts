import { z } from "zod";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";

export const criticInputSlideSchema = z.object({
  title: z.string().min(1),
  bullets: z.array(z.string()).default([]),
  description: z.string().optional(),
  imageQuery: z.string().optional(),
  layout: z.string().optional(),
});

export type CriticInputSlide = z.infer<typeof criticInputSlideSchema>;

export const criticOutputSchema = z.object({
  issues: z.array(z.string().min(3)).default([]),
  score: z.number().min(0).max(10),
});

export type CriticOutput = z.infer<typeof criticOutputSchema>;

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function deterministicCritic(slide: CriticInputSlide): CriticOutput {
  const issues: string[] = [];
  let score = 9.2;
  const title = slide.title.trim();
  const bullets = (slide.bullets ?? []).map((b) => b.trim()).filter(Boolean);
  const description = (slide.description ?? "").trim();
  const imageQuery = (slide.imageQuery ?? "").trim();
  const layout = (slide.layout ?? "").trim().toLowerCase();

  const genericTitle = /^(introduction|overview|summary|conclusion|key points|about|understanding)\b/i.test(title);
  if (genericTitle || title.length < 14) {
    issues.push("title too generic");
    score -= 1.1;
  }
  if (title.length > 90) {
    issues.push("title too long for visual balance");
    score -= 0.7;
  }

  if (bullets.length < 3) {
    issues.push("bullets lack depth");
    score -= 1.2;
  }
  if (bullets.length > 6) {
    issues.push("content overcrowded with too many bullets");
    score -= 0.8;
  }
  const shortBullets = bullets.filter((b) => b.split(/\s+/).length < 5).length;
  if (shortBullets >= Math.max(2, Math.floor(bullets.length / 2))) {
    issues.push("bullets too short and vague");
    score -= 0.9;
  }
  const normalized = bullets.map((b) => b.toLowerCase().replace(/[^\w\s]/g, "").trim());
  const unique = new Set(normalized).size;
  if (bullets.length > 0 && unique / bullets.length < 0.75) {
    issues.push("bullets repetitive");
    score -= 0.8;
  }

  if (!description && bullets.length <= 3) {
    issues.push("content lacks context line");
    score -= 0.6;
  }

  if (!imageQuery || imageQuery.split(/\s+/).length < 4) {
    issues.push("image too generic or missing");
    score -= 0.8;
  }
  if (/\b(business|team|meeting|office|technology|ai)\b/i.test(imageQuery) && imageQuery.split(/\s+/).length < 7) {
    issues.push("image not specific to slide meaning");
    score -= 0.6;
  }

  const hasMetrics = bullets.some((b) => /\d|%|\$/.test(b));
  if (hasMetrics && layout !== "stats_split") {
    issues.push("layout mismatch for data-heavy content");
    score -= 0.5;
  }
  if (!hasMetrics && layout === "stats_split") {
    issues.push("layout mismatch for narrative content");
    score -= 0.7;
  }

  return {
    issues,
    score: Math.max(0, Math.min(10, Number(score.toFixed(1)))),
  };
}

export async function slideCriticAgent(input: { slide: CriticInputSlide }): Promise<CriticOutput> {
  const slide = criticInputSlideSchema.parse(input.slide);
  const baseline = deterministicCritic(slide);
  if (!env.OPENAI_API_KEY) return baseline;

  try {
    const model = createChatModel(0.2);
    const structured = model.withStructuredOutput(criticOutputSchema);
    const out = await structured.invoke([
      new SystemMessage(
        [
          "You are a Slide Critic Agent for premium Gamma-quality decks.",
          "Return strict JSON only with issues[] and score.",
          "Criticize title, bullets, depth, image relevance/specificity, and layout fit.",
          "Do NOT propose full regeneration. Focus on weak parts only.",
        ].join("\n"),
      ),
      new HumanMessage(JSON.stringify(slide)),
    ]);
    return {
      issues: [...new Set([...(baseline.issues ?? []), ...(out.issues ?? [])])].slice(0, 8),
      score: Math.max(0, Math.min(10, Number(((baseline.score + out.score) / 2).toFixed(1)))),
    };
  } catch {
    return baseline;
  }
}

