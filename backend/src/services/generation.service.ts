import { JobStatus, PresentationStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { LayoutDesignEngine } from "../agents/layout-design-engine";
import { OutlineGenerator } from "../agents/outline-generator";
import { SlideContentGenerator } from "../agents/slide-content-generator";
import { OpenAIProvider } from "../llm/openaiProvider";
import type { LLMProvider } from "../llm/llmProvider";
import type { LayoutOutput, OutlineOutput, SlideContentOutput, SlideContentSlide } from "../types/ai";
import { enhanceSlides } from "./designIntelligence.service";
import { mergePresentationTemplateTheme } from "../lib/presentation-theme";
import { titleAgent } from "../agents/titleAgent";
import { runSlideQualityEnhancer } from "../agents/slideQualityEnhancer";
import { ensurePinnedImagesForPresentation } from "./deck-image-sync.service";
import { runSlideCriticRefinementDeck } from "../agents/slideRefinerAgent";

function layoutTypeForPersist(
  slide: SlideContentSlide,
  design: LayoutOutput["slideDesigns"][number] | undefined,
): string {
  const preset = slide.gammaStyle?.layoutPreset;
  if (preset === "three_cards") return "title_bullets";
  if (preset === "stats_split") return "summary";
  if (preset === "hero_split" || preset === "two_column") return "two_column";
  return design?.layoutType ?? "title_bullets";
}

/** Persist outline + content + layout to DB (shared by classic + LangGraph pipelines). */
export async function persistGeneratedPresentation(args: {
  presentationId: string;
  generationJobId: string;
  outline: OutlineOutput;
  content: SlideContentOutput;
  layout: LayoutOutput;
  pipelineTag?: "classic" | "langgraph";
  /** When true, skip titleAgent rewrite (e.g. after Slide Quality Enhancement). */
  skipTitleRewrite?: boolean;
}): Promise<void> {
  const { presentationId, generationJobId, outline, content, layout, pipelineTag = "classic", skipTitleRewrite = false } = args;
  const rewrittenTitles = skipTitleRewrite
    ? content.slides.map((s) => ({ slideNumber: s.slideNumber, rewrittenTitle: s.slideTitle }))
    : await Promise.all(
        content.slides.map(async (slide) => {
          try {
            const rew = await titleAgent({
              title: slide.slideTitle,
              slideContext: `${slide.keyMessage ?? ""}\n${(slide.bullets ?? []).join("\n")}`.trim(),
              tone: "professional",
            });
            return { slideNumber: slide.slideNumber, rewrittenTitle: rew.rewrittenTitle };
          } catch {
            return { slideNumber: slide.slideNumber, rewrittenTitle: slide.slideTitle };
          }
        }),
      );
  const rewrittenByNumber = new Map(rewrittenTitles.map((x) => [x.slideNumber, x.rewrittenTitle]));

  await prisma.$transaction(async (tx) => {
    await tx.slide.deleteMany({
      where: { presentationId },
    });

    for (const slideData of content.slides) {
      const design = layout.slideDesigns.find((d) => d.slideNumber === slideData.slideNumber);
      const finalTitle = rewrittenByNumber.get(slideData.slideNumber) ?? slideData.slideTitle;
      await tx.slide.create({
        data: {
          presentationId,
          title: finalTitle,
          order: slideData.slideNumber,
          content: {
            bullets: slideData.bullets,
            keyMessage: slideData.keyMessage,
            speakerNotes: slideData.speakerNotes,
            references: slideData.references,
            layoutType: layoutTypeForPersist(slideData, design),
            visualHints: design?.visualHints ?? [],
            visualPlan: design?.visualPlan ?? null,
            ...(slideData.slideType ? { slideType: slideData.slideType } : {}),
            ...(slideData.subtitle ? { subtitle: slideData.subtitle } : {}),
            ...(slideData.description ? { description: slideData.description } : {}),
            ...(slideData.highlight ? { highlight: slideData.highlight } : {}),
            ...(slideData.visualPriority ? { visualPriority: slideData.visualPriority } : {}),
            ...(slideData.contentDensity ? { contentDensity: slideData.contentDensity } : {}),
            ...(slideData.imageQuery ? { imageQuery: slideData.imageQuery } : {}),
            ...(slideData.gammaStyle ? { gammaStyle: slideData.gammaStyle } : {}),
            ...(slideData.qualityScore != null ? { qualityScore: slideData.qualityScore } : {}),
            ...(slideData.qualityClarity != null ? { qualityClarity: slideData.qualityClarity } : {}),
            ...(slideData.qualityEngagement != null ? { qualityEngagement: slideData.qualityEngagement } : {}),
            ...(slideData.qualityVisualBalance != null ? { qualityVisualBalance: slideData.qualityVisualBalance } : {}),
            ...(slideData.qualityVisualType ? { qualityVisualType: slideData.qualityVisualType } : {}),
          },
        },
      });
    }

    await tx.presentation.update({
      where: { id: presentationId },
      data: { title: outline.title, status: PresentationStatus.COMPLETED },
    });

    await tx.job.update({
      where: { id: generationJobId },
      data: {
        status: JobStatus.COMPLETED,
        completedAt: new Date(),
        resultJson: { outline, content, layout, pipeline: pipelineTag },
      },
    });
  });
}

export async function runPresentationGeneration(
  presentationId: string,
  generationJobId: string,
  slideCountTarget: number,
): Promise<void> {
  let llm: LLMProvider | undefined;
  try {
    llm = new OpenAIProvider();
  } catch {
    // If OPENAI_API_KEY isn't present, we fall back to deterministic scaffolds.
    llm = undefined;
  }

  await prisma.job.update({
    where: { id: generationJobId },
    data: {
      status: JobStatus.PROCESSING,
      startedAt: new Date(),
    },
  });

  const presentation = await prisma.presentation.findUnique({
    where: { id: presentationId },
    include: { template: true },
  });

  if (!presentation) {
    throw new Error(`Presentation not found: ${presentationId}`);
  }

  await prisma.presentation.update({
    where: { id: presentation.id },
    data: { status: PresentationStatus.PROCESSING },
  });

  const outlineInput = {
    presentationId: presentation.id,
    prompt: presentation.prompt,
    slideCountTarget,
  };

  const outline = await new OutlineGenerator(llm).generate(outlineInput).catch(async (error) => {
    await prisma.job.update({
      where: { id: generationJobId },
      data: {
        resultJson: {
          warning: "LLM outline generation failed, fallback used.",
          outlineError: String(error),
        },
      },
    });
    return new OutlineGenerator(undefined).generate(outlineInput);
  });

  await prisma.job.update({
    where: { id: generationJobId },
    data: { resultJson: outline },
  });

  const content = await new SlideContentGenerator(llm).generate(outline).catch(async (error) => {
    await prisma.job.update({
      where: { id: generationJobId },
      data: {
        resultJson: {
          warning: "LLM slide content generation failed, fallback used.",
          contentError: String(error),
          outline,
        },
      },
    });
    return new SlideContentGenerator(undefined).generate(outline);
  });
  const contentEnhanced = enhanceSlides(content);

  await prisma.job.update({
    where: { id: generationJobId },
    data: { resultJson: { outline, content: contentEnhanced } },
  });

  const { theme: mergedTheme } = mergePresentationTemplateTheme(presentation);
  const templateTheme =
    Object.keys(mergedTheme).length > 0 ? (mergedTheme as Record<string, unknown>) : undefined;

  const layout = await new LayoutDesignEngine(llm)
    .generate(contentEnhanced, templateTheme)
    .catch(async (error) => {
      await prisma.job.update({
        where: { id: generationJobId },
        data: {
          resultJson: {
            warning: "LLM layout generation failed, fallback used.",
            layoutError: String(error),
            outline,
            content,
          },
        },
      });
      return new LayoutDesignEngine(undefined).generate(contentEnhanced, templateTheme);
    });

  const contentCriticRefined = await runSlideCriticRefinementDeck(contentEnhanced);

  const contentFinal = await runSlideQualityEnhancer({
    content: contentCriticRefined,
    layout,
    presentationTopic: presentation.prompt,
    tone: "professional",
  });

  await persistGeneratedPresentation({
    presentationId: presentation.id,
    generationJobId,
    outline,
    content: contentFinal,
    layout,
    pipelineTag: "classic",
    skipTitleRewrite: true,
  });

  // Post-generation pinning: ensure preview/export use same final images.
  const imageSync = await ensurePinnedImagesForPresentation({
    presentationId: presentation.id,
    concurrency: 2,
  }).catch(() => null);
  if (imageSync) {
    await prisma.job.update({
      where: { id: generationJobId },
      data: {
        resultJson: {
          outline,
          content: contentFinal,
          layout,
          pipeline: "classic",
          imageSync,
        },
      },
    });
  }
}

export async function createGenerationJob(presentationId: string) {
  return prisma.job.create({
    data: {
      presentationId,
      jobType: "generate",
      status: JobStatus.QUEUED,
    },
  });
}
