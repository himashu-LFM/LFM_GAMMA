import { prisma } from "../lib/prisma";
import {
  runSlideQualityEnhancerSingleSlide,
  type SlideQualitySnapshot,
} from "../agents/slideQualityEnhancer";
import type { SlideContentSlide } from "../types/ai";

export type { SlideQualitySnapshot };

export function prismaSlideToSlideContentSlide(slide: {
  order: number;
  title: string;
  content: unknown;
}): SlideContentSlide {
  const c = (slide.content ?? {}) as Record<string, unknown>;
  const bullets = Array.isArray(c.bullets) ? c.bullets.filter((b): b is string => typeof b === "string") : [];
  return {
    slideNumber: slide.order,
    slideTitle: slide.title,
    bullets,
    keyMessage: typeof c.keyMessage === "string" ? c.keyMessage : "",
    speakerNotes: typeof c.speakerNotes === "string" ? c.speakerNotes : "",
    references: Array.isArray(c.references)
      ? (c.references.filter((r): r is string => typeof r === "string") as string[]).slice(0, 2)
      : [],
    slideType: c.slideType as SlideContentSlide["slideType"],
    subtitle: typeof c.subtitle === "string" ? c.subtitle : undefined,
    description: typeof c.description === "string" ? c.description : undefined,
    highlight: typeof c.highlight === "string" ? c.highlight : undefined,
    visualPriority: c.visualPriority as SlideContentSlide["visualPriority"],
    contentDensity: c.contentDensity as SlideContentSlide["contentDensity"],
    imageQuery: typeof c.imageQuery === "string" ? c.imageQuery : undefined,
    gammaStyle: c.gammaStyle as SlideContentSlide["gammaStyle"],
    qualityScore: typeof c.qualityScore === "number" ? c.qualityScore : undefined,
    qualityClarity: typeof c.qualityClarity === "number" ? c.qualityClarity : undefined,
    qualityEngagement: typeof c.qualityEngagement === "number" ? c.qualityEngagement : undefined,
    qualityVisualBalance: typeof c.qualityVisualBalance === "number" ? c.qualityVisualBalance : undefined,
    qualityVisualType: c.qualityVisualType as SlideContentSlide["qualityVisualType"],
  };
}

function layoutTypeFromMerged(slide: SlideContentSlide): string {
  const preset = slide.gammaStyle?.layoutPreset;
  if (preset === "three_cards") return "title_bullets";
  if (preset === "stats_split") return "summary";
  if (preset === "hero_split" || preset === "two_column") return "two_column";
  return "title_bullets";
}

export function mergedSlideToContentRecord(
  merged: SlideContentSlide,
  prev: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...prev,
    bullets: merged.bullets,
    keyMessage: merged.keyMessage,
    speakerNotes: merged.speakerNotes,
    references: merged.references,
    layoutType: layoutTypeFromMerged(merged),
  };
  if (merged.subtitle !== undefined) next.subtitle = merged.subtitle;
  if (merged.description !== undefined) next.description = merged.description;
  if (merged.highlight !== undefined) next.highlight = merged.highlight;
  if (merged.visualPriority !== undefined) next.visualPriority = merged.visualPriority;
  if (merged.contentDensity !== undefined) next.contentDensity = merged.contentDensity;
  if (merged.imageQuery !== undefined) next.imageQuery = merged.imageQuery;
  if (merged.gammaStyle !== undefined) next.gammaStyle = merged.gammaStyle;
  if (merged.slideType !== undefined) next.slideType = merged.slideType;
  if (merged.qualityScore != null) next.qualityScore = merged.qualityScore;
  if (merged.qualityClarity != null) next.qualityClarity = merged.qualityClarity;
  if (merged.qualityEngagement != null) next.qualityEngagement = merged.qualityEngagement;
  if (merged.qualityVisualBalance != null) next.qualityVisualBalance = merged.qualityVisualBalance;
  if (merged.qualityVisualType !== undefined) next.qualityVisualType = merged.qualityVisualType;
  return next;
}

export async function enhanceSlideQualityOne(args: {
  slideId: string;
  tone?: "professional" | "storytelling" | "educational";
}) {
  const slide = await prisma.slide.findUnique({
    where: { id: args.slideId },
    include: { presentation: true },
  });
  if (!slide) throw new Error("Slide not found");

  const prevContent = (slide.content ?? {}) as Record<string, unknown>;
  const s = prismaSlideToSlideContentSlide(slide);
  const { merged, before, after } = await runSlideQualityEnhancerSingleSlide({
    slide: s,
    presentationTopic: slide.presentation.prompt,
    tone: args.tone,
  });

  const nextContent = mergedSlideToContentRecord(merged, prevContent);

  await prisma.slide.update({
    where: { id: slide.id },
    data: {
      title: merged.slideTitle,
      content: nextContent as object,
    },
  });

  const updated = await prisma.slide.findUnique({ where: { id: slide.id } });
  if (!updated) throw new Error("Slide disappeared during update");

  return {
    before,
    after,
    slide: {
      id: updated.id,
      presentationId: updated.presentationId,
      title: updated.title,
      order: updated.order,
      content: (updated.content ?? {}) as Record<string, unknown>,
    },
  };
}
