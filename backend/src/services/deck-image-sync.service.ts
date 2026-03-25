import { prisma } from "../lib/prisma";
import { runAdvancedImagePipeline } from "./advanced-image-pipeline.service";

async function mapWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const safeLimit = Math.max(1, limit);
  let next = 0;
  const runOne = async () => {
    while (true) {
      const idx = next++;
      if (idx >= items.length) return;
      await worker(items[idx]!, idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(safeLimit, items.length) }, () => runOne()));
}

/**
 * Ensures each slide in a deck has a pinned/generated image persisted into slide.content.generatedImageUrl.
 * This makes web preview and final export use the same image source deterministically.
 */
export async function ensurePinnedImagesForPresentation(args: {
  presentationId: string;
  maxSlides?: number;
  concurrency?: number;
}): Promise<{ processed: number; pinned: number; skipped: number; failed: number }> {
  const presentation = await prisma.presentation.findUnique({
    where: { id: args.presentationId },
    select: { id: true, prompt: true },
  });
  if (!presentation) return { processed: 0, pinned: 0, skipped: 0, failed: 0 };

  const slides = await prisma.slide.findMany({
    where: { presentationId: args.presentationId },
    orderBy: { order: "asc" },
  });
  const target = typeof args.maxSlides === "number" ? slides.slice(0, Math.max(0, args.maxSlides)) : slides;

  let pinned = 0;
  let skipped = 0;
  let failed = 0;

  await mapWithConcurrency(target, args.concurrency ?? 2, async (slide) => {
    const c = (slide.content ?? {}) as Record<string, unknown>;
    const existing = typeof c.generatedImageUrl === "string" ? c.generatedImageUrl.trim() : "";
    if (existing) {
      skipped += 1;
      return;
    }

    const gs = (c.gammaStyle ?? {}) as { textPrimary?: boolean };
    if (gs.textPrimary === true) {
      skipped += 1;
      return;
    }

    const bullets = Array.isArray(c.bullets) ? c.bullets.map(String).filter(Boolean).slice(0, 12) : [];
    try {
      const result = await runAdvancedImagePipeline({
        slideId: slide.id,
        presentationId: slide.presentationId,
        slideTitle: slide.title,
        bullets,
        slideType: typeof c.slideType === "string" ? c.slideType : undefined,
        presentationTopic: presentation.prompt,
        persistToSlide: true,
        enforceStyleConsistency: true,
        processImages: true,
        slideContentForLayout: c,
      });
      if (result.action === "ok" && result.images.length > 0) pinned += 1;
      else skipped += 1;
    } catch {
      failed += 1;
    }
  });

  return {
    processed: target.length,
    pinned,
    skipped,
    failed,
  };
}

