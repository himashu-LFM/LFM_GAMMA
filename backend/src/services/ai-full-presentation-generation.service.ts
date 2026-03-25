import { JobStatus, PresentationStatus } from "@prisma/client";
import { outlineAgent } from "../agents/gamma-generation/outline-agent";
import { slideGeneratorAgent } from "../agents/gamma-generation/slide-generator-agent";
import { contentEnhancerAgent } from "../agents/gamma-generation/content-enhancer-agent";
import { layoutAssignmentAgent } from "../agents/gamma-generation/layout-assignment-agent";
import { imageSuggestionAgent } from "../agents/gamma-generation/image-suggestion-agent";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import type { AiGeneratePresentationJobPayload } from "../queue/job-types";
import { titleAgent } from "../agents/titleAgent";
import { ensurePinnedImagesForPresentation } from "./deck-image-sync.service";

type SlidePlan = Awaited<ReturnType<typeof outlineAgent>>["slides"][number];

function gammaLayoutPresetFromAgentType(layoutType: string): "hero_split" | "title_bullets" | "three_cards" | "stats_split" {
  if (layoutType === "image-left") return "hero_split";
  if (layoutType === "comparison") return "three_cards";
  if (layoutType === "timeline") return "stats_split";
  // "title" | "bullets"
  return "title_bullets";
}

async function withRetries<T>(fn: () => Promise<T>, opts?: { attempts?: number; delayMs?: number }): Promise<T> {
  // Favor speed for interactive UX. Most agent calls are deterministic enough to try once.
  const attempts = opts?.attempts ?? 1;
  const delayMs = opts?.delayMs ?? 350;
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Agent call failed");
}

function speakerNotesFrom(description: string | undefined, firstBullet: string | undefined): string {
  const desc = description?.trim();
  const fb = firstBullet?.trim();
  if (desc && fb) return `Explain the context: ${desc} Then emphasize: ${fb}.`;
  if (desc) return `Explain: ${desc}`;
  if (fb) return `Emphasize: ${fb}`;
  return "Deliver a clear takeaway and tie it back to the deck objective.";
}

export async function runGammaFullPresentationGeneration(payload: AiGeneratePresentationJobPayload, jobId: string): Promise<void> {
  const { presentationId, slideCountTarget, topic, tone, templateKey } = payload;

  await prisma.job.update({
    where: { id: jobId },
    data: { status: JobStatus.PROCESSING, startedAt: new Date() },
  });

  await prisma.presentation.update({
    where: { id: presentationId },
    data: { status: PresentationStatus.PROCESSING, prompt: topic, templateKey: templateKey ?? undefined },
  });

  const deckTone = tone ?? "professional";

  // 1) Outline Agent
  const outline = await withRetries(() => outlineAgent({ topic, tone: deckTone, slideCount: slideCountTarget }), {
    attempts: 2,
  });

  const slidePlans: SlidePlan[] = Array.isArray(outline.slides) ? outline.slides.slice(0, slideCountTarget) : [];
  while (slidePlans.length < slideCountTarget) {
    slidePlans.push(slidePlans[slidePlans.length - 1] ?? { title: "Slide", objective: "Objective" });
  }

  // 2) Slide Generator Agent (parallel)
  const slideContents = await Promise.all(
    slidePlans.map((sp) =>
      withRetries(
        () => slideGeneratorAgent({ slideTitle: sp.title, objective: sp.objective, tone: deckTone }),
        { attempts: 2 },
      ),
    ),
  );

  // 3) Content Enhancer Agent (parallel)
  const enhancedBullets = await Promise.all(
    slideContents.map((sc, idx) =>
      withRetries(
        () =>
          contentEnhancerAgent({
            slideTitle: sc.title,
            objective: slidePlans[idx]!.objective,
            tone: deckTone,
            bullets: sc.bullets,
          }),
        { attempts: 2 },
      ),
    ),
  );

  // 4) Layout Assignment Agent (parallel)
  const layoutOutputs = await Promise.all(
    slideContents.map((sc, idx) =>
      withRetries(
        () =>
          layoutAssignmentAgent({
            slideTitle: sc.title,
            objective: slidePlans[idx]!.objective,
            bullets: enhancedBullets[idx]!.improvedBullets,
            description: sc.description,
            tone: deckTone,
            slideIndex: idx,
            totalSlides: slideCountTarget,
          }),
        { attempts: 2 },
      ),
    ),
  );

  // 5) Optional Visual/Image Agent
  const enableImageAgent = Boolean(env.OPENAI_API_KEY);
  const imageOutputs = enableImageAgent
    ? await Promise.all(
        slideContents.map((sc, idx) =>
          withRetries(
            () =>
              imageSuggestionAgent({
                slideTitle: sc.title,
                objective: slidePlans[idx]!.objective,
                bullets: enhancedBullets[idx]!.improvedBullets,
                description: sc.description,
              }),
            { attempts: 2 },
          ),
        ),
      )
    : slideContents.map(() => ({ imagePrompt: "", keywords: [] as string[] }));

  const rewrittenTitles = await Promise.all(
    slideContents.map(async (sc, idx) => {
      try {
        const rew = await withRetries(
          () =>
            titleAgent({
              title: sc.title,
              slideContext: `${slidePlans[idx]!.objective}\n${(enhancedBullets[idx]!.improvedBullets ?? []).join("\n")}`,
              tone: "professional",
            }),
          { attempts: 2 },
        );
        return rew.rewrittenTitle;
      } catch {
        return sc.title;
      }
    }),
  );

  // Persist to DB
  await prisma.$transaction(async (tx) => {
    await tx.slide.deleteMany({ where: { presentationId } });

    for (let i = 0; i < slideCountTarget; i++) {
      const sp = slidePlans[i]!;
      const sc = slideContents[i]!;
      const enh = enhancedBullets[i]!;
      const lay = layoutOutputs[i]!;
      const img = imageOutputs[i]!;

      const preset = gammaLayoutPresetFromAgentType(lay.layoutType);

      const firstBullet = enh.improvedBullets[0];
      const description = sc.description ?? sp.objective;

      await tx.slide.create({
        data: {
          presentationId,
          title: rewrittenTitles[i] ?? sc.title,
          order: i + 1,
          content: {
            bullets: enh.improvedBullets,
            description,
            keyMessage: firstBullet ?? description,
            speakerNotes: speakerNotesFrom(description, firstBullet),
            references: Array.isArray(img.keywords) ? img.keywords.slice(0, 2) : [],
            gammaStyle: {
              layoutPreset: preset,
              gradientTitle: true,
            },
            // Optional legacy hook (used by some preview/export fallbacks)
            layoutType:
              preset === "title_bullets"
                ? "title"
                : preset === "hero_split"
                  ? "two_column"
                  : preset === "three_cards"
                    ? "title"
                    : "summary",
          },
        },
      });
    }

    await tx.presentation.update({
      where: { id: presentationId },
      data: { title: outline.title, status: PresentationStatus.COMPLETED },
    });

    await tx.job.update({
      where: { id: jobId },
      data: {
        status: JobStatus.COMPLETED,
        completedAt: new Date(),
        resultJson: {
          pipeline: "agentic-full",
          outline,
          slideContents,
          enhancedBullets,
          layoutOutputs,
          imageOutputsEnabled: enableImageAgent,
        },
      },
    });
  });

  // Ensure each slide has a pinned image for deterministic preview/export parity.
  const imageSync = await ensurePinnedImagesForPresentation({
    presentationId,
    concurrency: 2,
  }).catch(() => null);
  if (imageSync) {
    const currentJob = await prisma.job.findUnique({
      where: { id: jobId },
      select: { resultJson: true },
    });
    const current = (currentJob?.resultJson ?? {}) as Record<string, unknown>;
    await prisma.job.update({
      where: { id: jobId },
      data: {
        resultJson: {
          ...current,
          imageSync,
        },
      },
    });
  }
}

export async function runGammaFullPresentationGenerationStreaming(
  payload: AiGeneratePresentationJobPayload,
  jobId: string,
  onEvent: (event: string, data: Record<string, unknown>) => void,
): Promise<void> {
  const { presentationId, slideCountTarget, topic, tone, templateKey } = payload;

  await prisma.job.update({
    where: { id: jobId },
    data: { status: JobStatus.PROCESSING, startedAt: new Date() },
  });
  await prisma.presentation.update({
    where: { id: presentationId },
    data: { status: PresentationStatus.PROCESSING, prompt: topic, templateKey: templateKey ?? undefined },
  });

  const deckTone = tone ?? "professional";
  const outline = await withRetries(() => outlineAgent({ topic, tone: deckTone, slideCount: slideCountTarget }), { attempts: 1 });
  onEvent("outline_generated", {
    presentationId,
    title: outline.title,
    slideCount: slideCountTarget,
  });

  const slidePlans: SlidePlan[] = Array.isArray(outline.slides) ? outline.slides.slice(0, slideCountTarget) : [];
  while (slidePlans.length < slideCountTarget) slidePlans.push(slidePlans[slidePlans.length - 1] ?? { title: "Slide", objective: "Objective" });

  await prisma.slide.deleteMany({ where: { presentationId } });

  // Speed: skip per-slide imageSuggestionAgent in streaming path.
  // We pin deterministic images after completion via ensurePinnedImagesForPresentation.
  const enableImageAgent = false;
  await Promise.all(
    slidePlans.map(async (sp, idx) => {
      const sc = await withRetries(() => slideGeneratorAgent({ slideTitle: sp.title, objective: sp.objective, tone: deckTone }), {
        attempts: 1,
      });
      // Speed: skip title agent on streaming path (extra LLM call per slide).
      const rewrittenTitle = { rewrittenTitle: sc.title } as { rewrittenTitle: string };

      const enh = await withRetries(
        () => contentEnhancerAgent({ slideTitle: sc.title, objective: sp.objective, tone: deckTone, bullets: sc.bullets }),
        { attempts: 1 },
      );
      // Stream the same (enhanced) bullets/description that will be persisted and shown in deck preview.
      onEvent("slide_generated", {
        slideIndex: idx + 1,
        totalSlides: slideCountTarget,
        title: rewrittenTitle.rewrittenTitle ?? sc.title,
        bullets: enh.improvedBullets,
        description: sc.description ?? sp.objective,
        keyMessage: enh.improvedBullets?.[0] ?? sc.description ?? sp.objective,
      });

      const lay = await withRetries(
        () =>
          layoutAssignmentAgent({
            slideTitle: sc.title,
            objective: sp.objective,
            bullets: enh.improvedBullets,
            description: sc.description,
            tone: deckTone,
            slideIndex: idx,
            totalSlides: slideCountTarget,
          }),
        { attempts: 1 },
      );
      onEvent("layout_applied", { slideIndex: idx + 1, layoutType: lay.layoutType });

      const img = enableImageAgent
        ? await withRetries(
            () =>
              imageSuggestionAgent({
                slideTitle: sc.title,
                objective: sp.objective,
                bullets: enh.improvedBullets,
                description: sc.description,
              }),
            { attempts: 1 },
          )
        : { imagePrompt: "", keywords: [] as string[] };

      const preset = gammaLayoutPresetFromAgentType(lay.layoutType);
      const firstBullet = enh.improvedBullets[0];
      const description = sc.description ?? sp.objective;

      await prisma.slide.create({
        data: {
          presentationId,
          title: rewrittenTitle.rewrittenTitle ?? sc.title,
          order: idx + 1,
          content: {
            bullets: enh.improvedBullets,
            description,
            keyMessage: firstBullet ?? description,
            speakerNotes: speakerNotesFrom(description, firstBullet),
            references: Array.isArray(img.keywords) ? img.keywords.slice(0, 2) : [],
            gammaStyle: { layoutPreset: preset, gradientTitle: true },
            layoutType:
              preset === "title_bullets" ? "title" : preset === "hero_split" ? "two_column" : preset === "three_cards" ? "title" : "summary",
          },
        },
      });
      onEvent("slide_persisted", { slideIndex: idx + 1, slideTitle: rewrittenTitle.rewrittenTitle ?? sc.title });
    }),
  );

  await prisma.presentation.update({
    where: { id: presentationId },
    data: { title: outline.title, status: PresentationStatus.COMPLETED },
  });
  await prisma.job.update({
    where: { id: jobId },
    data: {
      status: JobStatus.COMPLETED,
      completedAt: new Date(),
      resultJson: { pipeline: "agentic-full-stream", outline, slideCount: slideCountTarget },
    },
  });

  onEvent("completed", { presentationId, jobId, title: outline.title });

  // Do not block streaming completion on image pinning. Run it in background.
  void ensurePinnedImagesForPresentation({
    presentationId,
    concurrency: 2,
  })
    .then(async (imageSync) => {
      const currentJob = await prisma.job.findUnique({
        where: { id: jobId },
        select: { resultJson: true },
      });
      const current = (currentJob?.resultJson ?? {}) as Record<string, unknown>;
      await prisma.job.update({
        where: { id: jobId },
        data: {
          resultJson: {
            ...current,
            imageSync,
          },
        },
      });
    })
    .catch(() => {});
}

