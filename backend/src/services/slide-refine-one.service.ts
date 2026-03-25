import { prisma } from "../lib/prisma";
import { slideCriticAgent } from "../agents/slideCriticAgent";
import { slideRefinerAgent } from "../agents/slideRefinerAgent";
import {
  applyQualityFallbackSlide,
  snapshotFromSlideContentSlide,
} from "../agents/slideQualityEnhancer";
import {
  mergedSlideToContentRecord,
  prismaSlideToSlideContentSlide,
  type SlideQualitySnapshot,
} from "./slide-quality-enhance-one.service";

function equalish(a: SlideQualitySnapshot, b: SlideQualitySnapshot): boolean {
  return (
    a.title === b.title &&
    JSON.stringify(a.bullets) === JSON.stringify(b.bullets) &&
    (a.highlight ?? "") === (b.highlight ?? "") &&
    (a.subtitle ?? "") === (b.subtitle ?? "")
  );
}

const MANUAL_POLISH_ISSUES = [
  "Manual polish: shorten an overly long title for on-slide balance",
  "Strengthen bullets: remove filler, add one concrete detail where vague",
  "Sharpen key message / highlight to one crisp takeaway",
];

export async function refineSlideOne(args: { slideId: string; minScore?: number; maxIters?: number }) {
  const slide = await prisma.slide.findUnique({
    where: { id: args.slideId },
    include: { presentation: true },
  });
  if (!slide) throw new Error("Slide not found");

  const prevContent = (slide.content ?? {}) as Record<string, unknown>;
  let current = prismaSlideToSlideContentSlide(slide);
  const before = snapshotFromSlideContentSlide(current);

  const minScore = args.minScore ?? 8;
  /** Default 1 round = 1 critic + 1 refiner (faster). Use 2 only when first pass still scores low. */
  const maxIters = Math.max(1, Math.min(2, args.maxIters ?? 1));
  const criticHistory: Array<{ score: number; issues: string[] }> = [];

  for (let i = 0; i < maxIters; i++) {
    const critic = await slideCriticAgent({
      slide: {
        title: current.slideTitle,
        bullets: current.bullets,
        description: current.description,
        imageQuery: current.imageQuery,
        layout: current.gammaStyle?.layoutPreset,
      },
    });
    criticHistory.push({ score: critic.score, issues: critic.issues });

    // After the first refinement pass, stop if the slide already scores well.
    if (i > 0 && critic.score >= minScore) break;

    // Always run at least one refinement on "Refine this slide" — do not exit early when score ≥ min
    // before any refiner has run (that caused empty before/after).
    const issuesForRefiner =
      i === 0 && critic.score >= minScore
        ? [...new Set([...critic.issues, ...MANUAL_POLISH_ISSUES])]
        : critic.issues.length > 0
          ? critic.issues
          : MANUAL_POLISH_ISSUES;

    const next = await slideRefinerAgent({
      slide: current,
      issues: issuesForRefiner,
      manualRefine: true,
    });
    const unchanged =
      next.slideTitle === current.slideTitle &&
      JSON.stringify(next.bullets) === JSON.stringify(current.bullets) &&
      (next.imageQuery ?? "") === (current.imageQuery ?? "") &&
      (next.gammaStyle?.layoutPreset ?? "") === (current.gammaStyle?.layoutPreset ?? "");
    current = next;
    if (unchanged) break;
  }

  if (equalish(before, snapshotFromSlideContentSlide(current))) {
    current = applyQualityFallbackSlide(current);
  }

  const after = snapshotFromSlideContentSlide(current);
  const nextContent = mergedSlideToContentRecord(current, prevContent);

  await prisma.slide.update({
    where: { id: slide.id },
    data: {
      title: current.slideTitle,
      content: nextContent as object,
    },
  });

  const updated = await prisma.slide.findUnique({ where: { id: slide.id } });
  if (!updated) throw new Error("Slide disappeared during update");

  return {
    before,
    after,
    criticHistory,
    slide: {
      id: updated.id,
      presentationId: updated.presentationId,
      title: updated.title,
      order: updated.order,
      content: (updated.content ?? {}) as Record<string, unknown>,
    },
  };
}
