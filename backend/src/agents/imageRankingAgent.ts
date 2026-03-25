import { env } from "../config/env";
import type { VisualIntentOutput } from "./visualIntentAgent";
import {
  cosineSimilarity,
  generateEmbeddingsBatch,
  QUALITY_ANCHOR_TEXT,
} from "../services/embeddingService";

const SEMANTIC_MIN = 0.6;
const STYLE_MATCH_MIN = 0.52;

export type ImageCandidateInput = {
  url: string;
  source: "unsplash" | "pexels" | "ai";
  query: string;
};

export type RankedImageV2 = {
  url: string;
  similarity: number;
  score: number;
  reason: string;
};

export type ImageRankingInput = {
  slideTitle: string;
  slideBullets: string[];
  presentationTopic?: string;
  visualSummary: string;
  candidates: ImageCandidateInput[];
  visualIntent: VisualIntentOutput;
  /** Normalized embedding of `profileToEmbeddingText(styleProfile)`. */
  styleEmbedding?: number[] | null;
  enforceStyleConsistency?: boolean;
};

function buildSlideText(title: string, bullets: string[], topic?: string): string {
  return [topic ? `Topic: ${topic}` : "", `Title: ${title}`, `Bullets: ${bullets.join(" | ")}`].filter(Boolean).join("\n");
}

function buildIntentText(intent: VisualIntentOutput): string {
  return [
    `visualType: ${intent.visualType}`,
    `primarySubject: ${intent.primarySubject}`,
    `context: ${intent.context}`,
    `style: ${intent.style}`,
    `mood: ${intent.mood}`,
    `avoid: ${intent.avoid.join(", ")}`,
  ].join("\n");
}

function candidateEmbeddingText(c: ImageCandidateInput): string {
  return `${c.query}. Source: ${c.source}. Stock or generated image for presentation slide.`;
}

/**
 * Semantic ranking (embedding similarity, CLIP-style signal) + diversity.
 * score = 0.5*semanticSimilarity + 0.2*visualIntentMatch + 0.2*qualityScore + 0.1*diversityScore
 * Drops candidates with semantic similarity < 0.6 (embeddings path).
 */
export async function imageRankingAgent(input: ImageRankingInput): Promise<RankedImageV2[]> {
  if (input.candidates.length === 0) return [];

  const slice = input.candidates.slice(0, 18);

  if (!env.OPENAI_API_KEY) {
    return slice.map((c, i) => ({
      url: c.url,
      similarity: 0.65,
      score: Math.max(0.35, 0.75 - i * 0.03),
      reason: "Heuristic order (no OpenAI key for embeddings).",
    }));
  }

  try {
    const slideText = buildSlideText(input.slideTitle, input.slideBullets, input.presentationTopic);
    const intentText = buildIntentText(input.visualIntent);
    const candTexts = slice.map(candidateEmbeddingText);

    const all = await generateEmbeddingsBatch([slideText, intentText, QUALITY_ANCHOR_TEXT, ...candTexts]);
    const slideEmb = all[0]!;
    const intentEmb = all[1]!;
    const qualityEmb = all[2]!;
    const candEmbs = all.slice(3);

    let rows = slice.map((c, i) => ({
      c,
      emb: candEmbs[i]!,
    }));

    if (input.enforceStyleConsistency && input.styleEmbedding?.length) {
      rows = rows.filter((r) => cosineSimilarity(r.emb, input.styleEmbedding!) >= STYLE_MATCH_MIN);
    }

    if (rows.length === 0) {
      return [];
    }

    const scored: RankedImageV2[] = [];

    for (let i = 0; i < rows.length; i++) {
      const { c, emb } = rows[i]!;
      const semanticSimilarity = cosineSimilarity(slideEmb, emb);
      if (semanticSimilarity < SEMANTIC_MIN) {
        continue;
      }
      const visualIntentMatch = cosineSimilarity(intentEmb, emb);
      const qualityScore = cosineSimilarity(qualityEmb, emb);

      let diversityAcc = 0;
      let divN = 0;
      for (let j = 0; j < rows.length; j++) {
        if (i === j) continue;
        diversityAcc += 1 - cosineSimilarity(emb, rows[j]!.emb);
        divN += 1;
      }
      const diversityScore = divN > 0 ? Math.max(0, Math.min(1, diversityAcc / divN)) : 0.5;

      const score = Math.max(
        0,
        Math.min(
          1,
          0.5 * semanticSimilarity +
            0.2 * visualIntentMatch +
            0.2 * qualityScore +
            0.1 * diversityScore,
        ),
      );

      scored.push({
        url: c.url,
        similarity: semanticSimilarity,
        score,
        reason: [
          `semantic=${semanticSimilarity.toFixed(2)}`,
          `intent=${visualIntentMatch.toFixed(2)}`,
          `quality=${qualityScore.toFixed(2)}`,
          `diversity=${diversityScore.toFixed(2)}`,
        ].join("; "),
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn("[imageRankingAgent] embedding ranking failed, using fallback:", msg);
    return slice.map((c, i) => ({
      url: c.url,
      similarity: 0.62,
      score: 0.68 - i * 0.02,
      reason: `Fallback (${msg.slice(0, 80)})`,
    }));
  }
}
