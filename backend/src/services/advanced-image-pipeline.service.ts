import { createHash } from "node:crypto";
import { prisma } from "../lib/prisma";
import { visualIntentAgent, type VisualIntentOutput } from "../agents/visualIntentAgent";
import { queryExpansionAgent } from "../agents/queryExpansionAgent";
import { imageStrategyAgent, type ImageStrategyOutput } from "../agents/imageStrategyAgent";
import { imageRankingAgent, type ImageCandidateInput } from "../agents/imageRankingAgent";
import { imagePromptAgent } from "../agents/imagePromptAgent";
import { fetchMultiSourceCandidates } from "./imageService";
import { styleConsistencyAgent, profileToEmbeddingText, type StyleProfile } from "../agents/styleConsistencyAgent";
import { generateEmbedding } from "./embeddingService";
import { processImageForLayout } from "./imageProcessingService";

const SCORE_THRESHOLD = 0.7;
const MAX_IMAGES = 3;
const CACHE_TTL_MS = 5 * 60 * 1000;
const STYLE_CACHE_TTL_MS = 15 * 60 * 1000;

export type PipelineImage = {
  url: string;
  confidence: number;
  source: "unsplash" | "pexels" | "ai";
  score: number;
  similarity: number;
  reason: string;
  croppedUrl?: string;
  aspectRatio?: "16:9" | "4:3" | "1:1";
  position?: "right" | "left" | "background";
  isBestMatch?: boolean;
};

export type AdvancedImagePipelineResult = {
  success: true;
  pipeline: "advanced-v2";
  action: "ok" | "skip";
  reason?: string;
  strategy: ImageStrategyOutput;
  visualIntent: VisualIntentOutput;
  queries: string[];
  candidateCount: number;
  ranked: Array<{ url: string; score: number; similarity: number; reason: string }>;
  images: PipelineImage[];
  promptUsed: string;
  styleProfile?: StyleProfile;
};

export type RunAdvancedImagePipelineInput = {
  slideId: string;
  presentationId?: string;
  slideTitle: string;
  bullets: string[];
  slideType?: string;
  presentationTopic?: string;
  persistToSlide?: boolean;
  /** Default true — embedding + style filter from deck profile. */
  enforceStyleConsistency?: boolean;
  /** Default true — Sharp crop + WebP under /local-exports/processed-images/. */
  processImages?: boolean;
  /** Slide content JSON for layout-aware crop (gammaStyle / layoutType). */
  slideContentForLayout?: Record<string, unknown>;
};

const cache = new Map<string, { expires: number; value: AdvancedImagePipelineResult }>();
const styleProfileCache = new Map<string, { expires: number; embedding: number[]; profile: StyleProfile }>();

function cacheKey(slideId: string, content: string, flags: string): string {
  const h = createHash("sha256").update(`${content}|${flags}`).digest("hex").slice(0, 24);
  return `${slideId}:${h}`;
}

function buildSlideText(title: string, bullets: string[]): string {
  return [title, ...bullets].join("\n");
}

async function resolveStyleEmbedding(presentationId: string): Promise<{ embedding: number[]; profile: StyleProfile }> {
  const hit = styleProfileCache.get(presentationId);
  if (hit && hit.expires > Date.now()) {
    return { embedding: hit.embedding, profile: hit.profile };
  }

  const slides = await prisma.slide.findMany({
    where: { presentationId },
    orderBy: { order: "asc" },
    take: 3,
  });

  const profile = await styleConsistencyAgent({
    presentationId,
    slides: slides.map((s) => {
      const c = s.content as { bullets?: unknown };
      const bullets = Array.isArray(c.bullets) ? c.bullets.map(String) : [];
      return { title: s.title, summary: bullets.join(" ").slice(0, 800) };
    }),
  });

  const text = profileToEmbeddingText(profile);
  const embedding = await generateEmbedding(text);
  styleProfileCache.set(presentationId, {
    expires: Date.now() + STYLE_CACHE_TTL_MS,
    embedding,
    profile,
  });
  return { embedding, profile };
}

export async function runAdvancedImagePipeline(input: RunAdvancedImagePipelineInput): Promise<AdvancedImagePipelineResult> {
  const enforceStyle = input.enforceStyleConsistency !== false;
  const doProcess = input.processImages !== false;
  const contentKey = buildSlideText(input.slideTitle, input.bullets);
  const flags = `v2|es=${enforceStyle ? 1 : 0}|pi=${doProcess ? 1 : 0}`;
  const ck = cacheKey(input.slideId, contentKey, flags);
  const hit = cache.get(ck);
  if (hit && hit.expires > Date.now()) {
    return hit.value;
  }

  const visualIntent = await visualIntentAgent({
    slideTitle: input.slideTitle,
    bullets: input.bullets,
    slideType: input.slideType,
    presentationTopic: input.presentationTopic,
  });

  const strategy = imageStrategyAgent(visualIntent);

  if (strategy.action === "skip") {
    const empty: AdvancedImagePipelineResult = {
      success: true,
      pipeline: "advanced-v2",
      action: "skip",
      reason: strategy.reason,
      strategy,
      visualIntent,
      queries: [],
      candidateCount: 0,
      ranked: [],
      images: [],
      promptUsed: "",
    };
    return empty;
  }

  const { queries } = await queryExpansionAgent(visualIntent);
  const searchQuery = queries[0] ?? visualIntent.primarySubject;

  const prompt = await imagePromptAgent({
    searchQuery,
    avoid: visualIntent.avoid,
    style: visualIntent.style,
  });

  const candidates = await fetchMultiSourceCandidates({
    queries,
    visualIntent,
    forceAiFromStrategy: strategy.action === "generate",
    generationPrompt: prompt.finalPrompt,
    maxPerQuery: 3,
  });

  if (candidates.length === 0) {
    const empty: AdvancedImagePipelineResult = {
      success: true,
      pipeline: "advanced-v2",
      action: "skip",
      reason: "No image candidates (configure Unsplash/Pexels keys and/or OpenAI for generation).",
      strategy,
      visualIntent,
      queries,
      candidateCount: 0,
      ranked: [],
      images: [],
      promptUsed: prompt.finalPrompt,
    };
    return empty;
  }

  let styleEmbedding: number[] | null = null;
  let styleProfile: StyleProfile | undefined;
  if (enforceStyle && input.presentationId) {
    const s = await resolveStyleEmbedding(input.presentationId);
    styleEmbedding = s.embedding;
    styleProfile = s.profile;
  }

  const visualSummary = [
    `type=${visualIntent.visualType}`,
    `subject=${visualIntent.primarySubject}`,
    `context=${visualIntent.context}`,
    `mood=${visualIntent.mood}`,
  ].join(" | ");

  const ranked = await imageRankingAgent({
    slideTitle: input.slideTitle,
    slideBullets: input.bullets,
    presentationTopic: input.presentationTopic,
    visualSummary,
    candidates: candidates as ImageCandidateInput[],
    visualIntent,
    styleEmbedding,
    enforceStyleConsistency: enforceStyle && !!input.presentationId,
  });

  const sorted = [...ranked].sort((a, b) => b.score - a.score);
  const passed = sorted.filter((r) => r.score >= SCORE_THRESHOLD).slice(0, MAX_IMAGES);

  const sourceByUrl = new Map(candidates.map((c) => [c.url, c.source]));

  let images: PipelineImage[] = passed.map((r, idx) => ({
    url: r.url,
    confidence: r.score,
    source: sourceByUrl.get(r.url) ?? "ai",
    score: r.score,
    similarity: r.similarity,
    reason: r.reason,
    isBestMatch: idx === 0,
  }));

  if (images.length === 0) {
    const reason =
      ranked.length === 0
        ? "No candidates passed semantic (≥0.6) and style filters, or ranking returned empty."
        : `No image passed the quality threshold (${SCORE_THRESHOLD}). Try Regenerate or relax slide text.`;
    const empty: AdvancedImagePipelineResult = {
      success: true,
      pipeline: "advanced-v2",
      action: "skip",
      reason,
      strategy,
      visualIntent,
      queries,
      candidateCount: candidates.length,
      ranked: sorted.map((r) => ({ url: r.url, score: r.score, similarity: r.similarity, reason: r.reason })),
      images: [],
      promptUsed: prompt.finalPrompt,
      styleProfile,
    };
    cache.set(ck, { expires: Date.now() + CACHE_TTL_MS, value: empty });
    return empty;
  }

  const layoutContent = input.slideContentForLayout ?? {};
  if (doProcess) {
    const processed = await Promise.all(
      images.map((img) =>
        processImageForLayout({
          sourceUrl: img.url,
          content: layoutContent,
        }),
      ),
    );
    images = images.map((img, i) => ({
      ...img,
      croppedUrl: processed[i]?.croppedUrl ?? img.url,
      aspectRatio: processed[i]?.aspectRatio,
      position: processed[i]?.position,
    }));
  }

  const result: AdvancedImagePipelineResult = {
    success: true,
    pipeline: "advanced-v2",
    action: "ok",
    strategy,
    visualIntent,
    queries,
    candidateCount: candidates.length,
    ranked: sorted.map((r) => ({ url: r.url, score: r.score, similarity: r.similarity, reason: r.reason })),
    images,
    promptUsed: prompt.finalPrompt,
    styleProfile,
  };

  cache.set(ck, { expires: Date.now() + CACHE_TTL_MS, value: result });

  if (input.persistToSlide) {
    const slide = await prisma.slide.findUnique({ where: { id: input.slideId } });
    if (slide) {
      const current = (slide.content as Record<string, unknown>) ?? {};
      const legacyOptions = images.map((img) => ({
        imageUrl: img.croppedUrl ?? img.url,
        source: img.source === "ai" ? ("generate" as const) : ("search" as const),
        promptUsed: img.reason.slice(0, 200),
        confidence: img.confidence,
        similarity: img.similarity,
        originalUrl: img.url,
        croppedUrl: img.croppedUrl,
        aspectRatio: img.aspectRatio,
        position: img.position,
        isBestMatch: img.isBestMatch,
      }));
      await prisma.slide.update({
        where: { id: input.slideId },
        data: {
          content: {
            ...current,
            generatedImageUrl: images[0]?.croppedUrl ?? images[0]?.url ?? null,
            generatedImagePrompt: prompt.finalPrompt,
            generatedImageOptions: legacyOptions,
            generatedImageConfidence: images[0]?.confidence ?? visualIntent.confidence,
            generatedImageStrategy: strategy,
            deckImageStyleProfile: styleProfile ?? null,
            advancedImagePipeline: {
              pipeline: "advanced-v2",
              queries,
              ranked: result.ranked.slice(0, 12),
              selectedAt: new Date().toISOString(),
            },
          },
        },
      });
    }
  }

  return result;
}
