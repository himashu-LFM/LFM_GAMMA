import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

export const premiumSlideSchema = z.object({
  type: z.enum(["hero", "section", "content", "stat", "split", "visual"]),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  points: z.array(z.string()).optional().default([]),
  highlight: z.string().optional(),
  imageQuery: z.string().optional(),
});

export const premiumDeckBodySchema = z.object({
  /** If omitted or empty, a built-in sample deck is applied (Artificial Intelligence). */
  slides: z.array(premiumSlideSchema).optional(),
});

export type PremiumSlideInput = z.infer<typeof premiumSlideSchema>;

function mapGammaPreset(t: PremiumSlideInput["type"]): Record<string, unknown> {
  switch (t) {
    case "hero":
      return { layoutPreset: "title_bullets", gradientTitle: true, contentAlign: "center" };
    case "section":
      return { layoutPreset: "title_bullets", gradientTitle: true, contentAlign: "center" };
    case "content":
      return { layoutPreset: "three_cards", gradientTitle: true, contentAlign: "top" };
    case "stat":
      return { layoutPreset: "stats_split", gradientTitle: true, contentAlign: "center" };
    case "split":
      return { layoutPreset: "hero_split", gradientTitle: true, contentAlign: "top" };
    case "visual":
      return { layoutPreset: "hero_split", gradientTitle: false, contentAlign: "center" };
    default:
      return { layoutPreset: "title_bullets", gradientTitle: true };
  }
}

function mapLegacyLayout(t: PremiumSlideInput["type"]): string {
  switch (t) {
    case "split":
    case "visual":
      return "two_column";
    case "section":
      return "section_break";
    case "stat":
      return "summary";
    default:
      return "title_bullets";
  }
}

/**
 * Maps one premium JSON slide → persisted `slide.content` (+ title).
 */
export function premiumSlideToDbContent(s: PremiumSlideInput): Prisma.InputJsonValue {
  const points = s.points ?? [];
  const refs = s.imageQuery?.trim() ? [s.imageQuery.trim()] : [];

  return {
    slideType: s.type,
    subtitle: s.subtitle ?? "",
    bullets: points.slice(0, 8),
    highlight: s.highlight ?? "",
    keyMessage: s.type === "stat" ? (s.highlight ?? s.subtitle ?? "") : (s.subtitle ?? ""),
    references: refs,
    speakerNotes: "",
    layoutType: mapLegacyLayout(s.type),
    gammaStyle: mapGammaPreset(s.type),
  } as Prisma.InputJsonValue;
}

/** Replace all slides with a premium deck (for preview / iteration). */
export async function applyPremiumDeckToPresentation(
  presentationId: string,
  slides: PremiumSlideInput[],
): Promise<{ slideCount: number }> {
  if (slides.length === 0) {
    throw new Error("slides array must not be empty");
  }

  await prisma.$transaction(async (tx) => {
    await tx.slide.deleteMany({ where: { presentationId } });

    for (let i = 0; i < slides.length; i++) {
      const s = slides[i]!;
      await tx.slide.create({
        data: {
          presentationId,
          title: s.title,
          order: i + 1,
          content: premiumSlideToDbContent(s),
        },
      });
    }
  });

  return { slideCount: slides.length };
}

/** Sample deck: Artificial Intelligence (matches “premium” spec). */
export const SAMPLE_PREMIUM_DECK_AI: PremiumSlideInput[] = [
  {
    type: "hero",
    title: "Artificial intelligence isn’t the future of software. It’s the future of decisions.",
    subtitle: "A clear-eyed look at what changes—and what must stay human.",
    points: [],
    imageQuery: "abstract neural network nodes dark blue minimal cinematic",
  },
  {
    type: "section",
    title: "From novelty to infrastructure",
    subtitle: "",
    points: [],
    imageQuery: "minimal gradient mesh dark purple orange abstract",
  },
  {
    type: "content",
    title: "What “AI” actually is (without the mythology)",
    subtitle: "Three ideas that keep conversations honest.",
    points: [
      "Models learn patterns from data—they don’t “understand” the world the way people do.",
      "Capability jumps when data, compute, and product feedback loops align—not when hype peaks.",
      "Reliability is an engineering problem: evaluation, monitoring, and failure modes matter more than demos.",
    ],
    imageQuery: "data center servers cool lighting futuristic",
  },
  {
    type: "stat",
    title: "The adoption curve is steep—because the economics are",
    subtitle: "The fastest gains show up where teams measure end-to-end workflow time, not model accuracy alone.",
    points: [],
    highlight: "30–60%",
    imageQuery: "minimal bar chart growth dark background professional",
  },
  {
    type: "split",
    title: "Two truths enterprises learn the hard way",
    subtitle: "",
    points: [
      "Great AI products are built on boring foundations—clean data access, permissions, and auditability.",
      "The risk isn’t “AI taking jobs”—it’s unclear ownership when systems fail in high-stakes moments.",
    ],
    imageQuery: "split screen modern office teamwork technology",
  },
  {
    type: "visual",
    title: "Ethics isn’t a slide. It’s a constraint.",
    subtitle: "Fairness, privacy, and transparency become design requirements when AI touches customers and employees.",
    points: [],
    imageQuery: "digital privacy lock abstract ethical technology",
  },
  {
    type: "section",
    title: "Building the stack: models, data, and trust",
    subtitle: "",
    points: [],
    imageQuery: "geometric layers stack abstract dark minimal",
  },
  {
    type: "content",
    title: "The stack that separates pilots from production",
    subtitle: "Pick depth before breadth—one workflow done well beats ten half-finished.",
    points: [
      "Model choice is secondary to evaluation: drift, regressions, and unsafe outputs must be detectable.",
      "Data governance is the throttle: what can be used, by whom, under what policy?",
      "Human-in-the-loop isn’t hesitation—it’s how you ship safely in regulated environments.",
    ],
    imageQuery: "software architecture diagram aesthetic minimal dark",
  },
  {
    type: "stat",
    title: "The hidden cost is coordination",
    subtitle: "Organizations that win treat AI as cross-functional work.",
    points: [],
    highlight: "3–10×",
    imageQuery: "team collaboration abstract motion lines corporate",
  },
  {
    type: "split",
    title: "What to do next week—not next year",
    subtitle: "",
    points: [
      "Choose one measurable workflow. Define success as business outcomes, not benchmark scores.",
      "Ship guardrails first: logging, red-teaming, rollback paths, and clear human accountability.",
    ],
    imageQuery: "roadmap planning whiteboard startup office",
  },
  {
    type: "hero",
    title: "Intelligence scales. Wisdom doesn’t.",
    subtitle: "The opportunity belongs to teams who combine speed with judgment—and know the difference.",
    points: [],
    imageQuery: "sunrise horizon silhouette inspirational minimal",
  },
];
