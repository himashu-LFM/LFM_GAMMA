import type { LLMProvider } from "../llm/llmProvider";
import type {
  DeckSlideType,
  GammaStyleIntelligence,
  OutlineOutput,
  SlideContentOutput,
  SlideContentSlide,
} from "../types/ai";
import { z } from "zod";
import { env } from "../config/env";

const premiumSlideTypeSchema = z.enum([
  "hero",
  "content",
  "visual",
  "stats",
  "timeline",
  "comparison",
  "quote",
]);

const premiumLayoutSchema = z.enum([
  "hero_split",
  "image_left",
  "cards",
  "stats_split",
  "full_visual",
  /** Text-first deck slides: no hero image column; more copy. */
  "title_bullets",
]);

const premiumContentModeSchema = z.enum(["text_primary", "visual_split"]);

const premiumSlideRowSchema = z
  .object({
    slideNumber: z.number().int().min(1),
    title: z.string().min(4).max(120),
    subtitle: z.string().min(4).max(200),
    type: premiumSlideTypeSchema,
    bullets: z.array(z.string().min(3).max(220)).max(7).default([]),
    highlight: z.string().min(8).max(220),
    description: z.string().max(600).optional(),
    /** For text_primary slides, use a neutral placeholder (e.g. abstract texture) — exporter skips images. */
    imageQuery: z.string().min(12).max(200),
    layout: premiumLayoutSchema,
    emphasisWords: z.array(z.string().min(1)).min(2).max(3),
    contentMode: premiumContentModeSchema,
    /** visual_split only: which side the image column appears (vary across slides). */
    imageSide: z.enum(["left", "right"]).optional(),
  })
  .superRefine((row, ctx) => {
    if (row.contentMode === "text_primary") {
      if (row.layout === "hero_split" || row.layout === "image_left" || row.layout === "full_visual") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "text_primary slides must use title_bullets, cards, or stats_split (not hero/image/full_visual).",
          path: ["layout"],
        });
      }
    }
  });

export type PremiumSlideRow = z.infer<typeof premiumSlideRowSchema>;

function mapPremiumTypeToDeckType(t: z.infer<typeof premiumSlideTypeSchema>): DeckSlideType {
  switch (t) {
    case "hero":
      return "hero";
    case "stats":
      return "stat";
    case "visual":
      return "visual";
    case "timeline":
      return "timeline";
    case "comparison":
      return "comparison";
    case "quote":
      return "quote";
    default:
      return "content";
  }
}

function hasTimelineSignal(args: { title: string; subtitle: string; bullets: string[]; description?: string }): boolean {
  const text = [args.title, args.subtitle, args.description ?? "", ...args.bullets].join(" ").toLowerCase();
  return /\b(timeline|roadmap|milestone|phase|step|journey|before|after|quarter|q[1-4]|year|month|week)\b/.test(text);
}

function mapPremiumLayoutToPreset(
  layout: z.infer<typeof premiumLayoutSchema>,
): NonNullable<GammaStyleIntelligence["layoutPreset"]> {
  switch (layout) {
    case "hero_split":
    case "full_visual":
      return "hero_split";
    case "image_left":
      return "two_column";
    case "cards":
      return "three_cards";
    case "stats_split":
      return "stats_split";
    case "title_bullets":
      return "title_bullets";
    default:
      return "title_bullets";
  }
}

function hashSlideSeed(text: string): number {
  return text.split("").reduce((acc, ch, i) => (acc + ch.charCodeAt(0) * (i + 1)) % 2147483647, 0);
}

function ensureMinBullets(
  bullets: string[],
  subtitle: string,
  highlight: string,
  title: string,
  mode: z.infer<typeof premiumContentModeSchema>,
): string[] {
  const maxOut = mode === "text_primary" ? 7 : 4;
  const minOut = mode === "text_primary" ? 6 : 3;
  const b = bullets.map((s) => s.trim()).filter(Boolean).slice(0, maxOut);
  if (b.length >= minOut) return b.slice(0, maxOut);
  const pad = [
    subtitle.length >= 12 ? subtitle.slice(0, 120) : "",
    highlight.length >= 8 ? highlight.slice(0, 120) : "",
    title.length >= 8 ? `Focus: ${title.slice(0, 100)}` : "",
    "One proof the audience can remember",
    "A concrete next step the team can schedule this week",
  ].filter(Boolean);
  const out = [...b];
  for (const p of pad) {
    if (out.length >= minOut) break;
    if (!out.some((x) => x === p)) out.push(p);
  }
  while (out.length < minOut) out.push(`Supporting point ${out.length + 1}`);
  return out.slice(0, maxOut);
}

function mapPremiumRowToSlide(args: {
  row: PremiumSlideRow;
  outline: OutlineOutput;
}): SlideContentSlide {
  const { row, outline } = args;
  const mode = row.contentMode;
  const timelineOk = hasTimelineSignal({
    title: row.title,
    subtitle: row.subtitle,
    bullets: row.bullets,
    description: row.description,
  });
  const normalizedType = row.type === "timeline" && !timelineOk ? "content" : row.type;
  const deckType = mapPremiumTypeToDeckType(normalizedType);
  const highlight = row.highlight.trim();
  const maxTake = mode === "text_primary" ? 7 : 4;

  const rawBullets =
    row.bullets.length > 0
      ? row.bullets.slice(0, maxTake)
      : normalizedType === "quote"
        ? [highlight]
        : mode === "text_primary"
          ? [
              `Anchor: ${outline.objective.slice(0, 100)}${outline.objective.length > 100 ? "…" : ""}`,
              `Tie to: ${row.subtitle.slice(0, 100)}${row.subtitle.length > 100 ? "…" : ""}`,
              "Name one concrete proof point with context the room can repeat",
              "Clarify scope, owners, and what “done” looks like for this initiative",
              "Surface one risk and the mitigation you will track",
              "Close with the decision you need from this audience",
            ]
          : [
              `Anchor: ${outline.objective.slice(0, 72)}${outline.objective.length > 72 ? "…" : ""}`,
              `Tie to: ${row.subtitle.slice(0, 72)}${row.subtitle.length > 72 ? "…" : ""}`,
              "Name one concrete proof point",
            ];
  const bullets =
    normalizedType === "quote"
      ? [highlight]
      : ensureMinBullets(rawBullets, row.subtitle.trim(), highlight, row.title.trim(), mode);
  const keyMessage = highlight;
  const references = [row.imageQuery, row.subtitle.slice(0, 80)].filter(Boolean).slice(0, 2) as string[];
  const speakerNotes = [
    row.description?.trim() ||
      `${row.subtitle} Start with the hook in the title; land "${keyMessage.slice(0, 90)}${keyMessage.length > 90 ? "…" : ""}".`,
    `Transition: connect to deck objective: ${outline.objective.slice(0, 140)}${outline.objective.length > 140 ? "…" : ""}`,
  ].join(" ");

  const textPrimary = mode === "text_primary";
  const imagePlacement: "left" | "right" | undefined = textPrimary
    ? undefined
    : row.layout === "image_left"
      ? "left"
      : row.imageSide ?? (hashSlideSeed(`${row.title}|${row.slideNumber}`) % 2 === 0 ? "left" : "right");

  const visualPriority = textPrimary ? "low" : "high";
  const contentDensity = textPrimary ? "high" : "low";

  return {
    slideNumber: row.slideNumber,
    slideTitle: row.title.trim(),
    bullets,
    keyMessage,
    speakerNotes,
    references,
    slideType: deckType,
    subtitle: row.subtitle.trim(),
    description: row.description?.trim(),
    highlight: highlight.slice(0, 220),
    imageQuery: row.imageQuery.trim(),
    premiumDeckIntent: true,
    premiumContentMode: mode,
    visualPriority,
    contentDensity,
    gammaStyle: {
      layoutPreset: mapPremiumLayoutToPreset(row.layout),
      emphasisWords: row.emphasisWords.slice(0, 3),
      alignment: deckType === "stat" || deckType === "hero" || deckType === "quote" ? "center" : "left",
      textPrimary,
      imagePlacement,
    },
  };
}

export class SlideContentGenerator {
  constructor(private readonly llm?: LLMProvider, private readonly model: string = env.OPENAI_CHAT_MODEL) {}

  async generate(outline: OutlineOutput): Promise<SlideContentOutput> {
    const n = outline.slidePlan.length;

    if (!this.llm) {
      const slides: SlideContentSlide[] = outline.slidePlan.map((plan, idx) => {
        const archetypes: PremiumSlideRow["type"][] = [
          "hero",
          "content",
          "visual",
          "stats",
          "timeline",
          "comparison",
          "quote",
        ];
        const layoutsText: PremiumSlideRow["layout"][] = ["title_bullets", "cards", "stats_split"];
        const layoutsVisual: PremiumSlideRow["layout"][] = ["hero_split", "image_left", "full_visual"];
        const t = archetypes[idx % archetypes.length]!;
        const contentMode: PremiumSlideRow["contentMode"] = idx % 2 === 0 ? "text_primary" : "visual_split";
        const layout = contentMode === "text_primary" ? layoutsText[idx % layoutsText.length]! : layoutsVisual[idx % layoutsVisual.length]!;
        const row: PremiumSlideRow = {
          slideNumber: plan.slideNumber,
          title: plan.slideTitle.slice(0, 90),
          subtitle: `${plan.sectionTitle} — ${plan.intent}`.slice(0, 160),
          type: t,
          bullets:
            t === "quote"
              ? [`${plan.slideTitle}: the takeaway for slide ${plan.slideNumber}`.slice(0, 120)]
              : contentMode === "text_primary"
                ? [
                    `Proof: ${plan.intent}`.slice(0, 110),
                    "Why the audience should care now, with a concrete stakeholder angle",
                    "One example or metric that makes the claim believable in the room",
                    "Operational constraints: time, budget, and dependencies to name explicitly",
                    "Decision needed: what you want the audience to approve or do next",
                    "Risk to flag: one failure mode and how you will detect it early",
                  ]
                : [
                    `Proof: ${plan.intent}`.slice(0, 88),
                    "Why the audience should care now",
                    "One concrete example or metric",
                  ],
          highlight: `${plan.slideTitle}: the takeaway for slide ${plan.slideNumber}`.slice(0, 120),
          description: `Speaker: land the intent "${plan.intent}" in two sentences, then bridge to the next slide.`,
          imageQuery: `${outline.title} ${plan.sectionTitle} specific scene natural light editorial`.slice(0, 120),
          layout,
          emphasisWords: [plan.sectionTitle.split(/\s+/)[0] ?? "Key", "Impact", "Story"],
          contentMode,
          imageSide: contentMode === "visual_split" ? (idx % 2 === 0 ? "left" : "right") : undefined,
        };
        return mapPremiumRowToSlide({ row, outline });
      });
      return { slides };
    }

    const schema = premiumDeckEnvelopeSchema(n);

    const parsed = await this.llm.generateJson({
      model: this.model,
      messages: [
        {
          role: "system",
          content: PREMIUM_DECK_SYSTEM_PROMPT,
        },
        {
          role: "user",
          content: [
            "Generate the full deck as strict JSON matching the schema.",
            `Deck title (from outline): ${outline.title}`,
            `Objective: ${outline.objective}`,
            `Outline slidePlan (honor slideNumber and mirror narrative roles; titles may be rewritten to be stronger):`,
            JSON.stringify(outline.slidePlan),
            "",
            `You MUST output exactly ${n} slides with slideNumber 1..${n} in order.`,
            "Every slide MUST set `contentMode`: use `text_primary` OR `visual_split` according to the rules in the system prompt.",
            "For `visual_split` slides, set `imageSide` to \"left\" or \"right\" and vary it across slides (do not use the same side on every slide).",
            "Vary slide `type` and `layout` across the deck — do not use the same layout on consecutive slides when avoidable.",
            "Each `imageQuery` must be a different specific scene (who / where / mood). Never reuse the same query twice.",
            "For `text_primary` slides, `imageQuery` can be a neutral abstract/editorial placeholder (those slides do not show a stock image).",
            "Each slide title must be semantically different from adjacent slides.",
            "Avoid any generic corporate phrasing and avoid repeating opening words across bullets.",
          ].join("\n"),
        },
      ],
      schema,
      responseGuidance:
        "Premium Gamma-level deck: human, storied, visually intentional. Zero templated titles, high specificity, no fabricated precision.",
    });

    return { slides: sortAndMapPremiumSlides(parsed.slides, outline) };
  }
}

function sortAndMapPremiumSlides(rows: PremiumSlideRow[], outline: OutlineOutput): SlideContentSlide[] {
  const sorted = [...rows].sort((a, b) => a.slideNumber - b.slideNumber);
  if (sorted.length !== outline.slidePlan.length) {
    throw new Error(`Premium deck: expected ${outline.slidePlan.length} slides, got ${sorted.length}`);
  }
  return sorted.map((row, i) => {
    if (row.slideNumber !== outline.slidePlan[i]!.slideNumber) {
      row = { ...row, slideNumber: outline.slidePlan[i]!.slideNumber };
    }
    return mapPremiumRowToSlide({ row, outline });
  });
}

const PREMIUM_DECK_SYSTEM_PROMPT = [
  "You are a world-class presentation designer producing output at the level of premium tools like Gamma. Output strictly valid JSON matching the schema — no markdown, no commentary.",
  "",
  "CORE GOAL:",
  "Balance text-heavy slides (no hero image column) with visual slides (image column + shorter copy). Titles must never collide with body text in export.",
  "",
  "CONTENT MODE (MANDATORY — EVERY SLIDE):",
  "Set exactly one `contentMode` per slide:",
  "",
  "1) `text_primary` — NO hero/visual column (layouts: title_bullets, cards, or stats_split only).",
  "   - Provide 6-7 bullets OR equivalent depth: each bullet may be 10-20 words (mini-paragraphs are OK).",
  "   - Descriptive, specific lines; avoid thin one-liners.",
  "   - Title: max 10 words, engaging.",
  "   - Never use hero_split, image_left, or full_visual with text_primary.",
  "   - `imageQuery` must still be a string: use a neutral placeholder like \"abstract editorial gradient texture background minimal\".",
  "",
  "2) `visual_split` — strong visual column (layouts: hero_split, image_left, or full_visual).",
  "   - Exactly 3-4 bullets; 8-14 words each.",
  "   - Title: max 6 words (short — critical for layout).",
  "   - Set `imageSide` to \"left\" or \"right\" (vary across slides).",
  "   - `imageQuery`: specific scene (subject + environment + action); unique per slide.",
  "",
  "SLIDE ROLE SYSTEM (MANDATORY):",
  "- hook, context, insight, example, breakdown, contrast, data, emotional, conclusion",
  "- Use timeline only when the content is explicitly sequential over time (phases, milestones, dates, roadmap).",
  "No two consecutive slides should have same role.",
  "",
  "MICRO-DESCRIPTION:",
  "- Each slide MUST include `description` (1-2 lines).",
  "",
  "SUBTITLE + HIGHLIGHT:",
  "- Subtitle: one clarifying line.",
  "- Highlight: one strong takeaway.",
  "",
  "LAYOUT:",
  "- Mix layouts; avoid repeating the same layout on consecutive slides when avoidable.",
  "",
  "EMPHASIS WORDS: 2-3 keywords.",
  "",
  "ANTI-REPETITION + FACTUALITY:",
  "- Avoid generic corporate wording; do not invent precise statistics.",
  "",
  "FINAL CHECK:",
  "- text_primary: 6-7 substantive bullets?",
  "- visual_split: short title + 3-4 bullets + imageSide + strong imageQuery?",
].join("\n");

/** Premium LLM envelope (intermediate shape before mapping to SlideContentSlide). */
export function premiumDeckEnvelopeSchema(expectedSlideCount: number) {
  return z.object({
    slides: z.array(premiumSlideRowSchema).length(expectedSlideCount),
  });
}

/** Exported for LangGraph enrichment step — same pipeline shape as persisted slides. */
export function slideContentEnvelopeSchema(expectedSlideCount: number) {
  return z.object({
    slides: z
      .array(
        z.object({
          slideNumber: z.number().int().min(1),
          slideTitle: z.string().min(1),
          bullets: z.array(z.string().min(1)).min(3).max(6),
          keyMessage: z.string().min(1),
          speakerNotes: z.string().min(1),
          references: z.array(z.string().min(1)).default([]),
        }),
      )
      .length(expectedSlideCount),
  });
}
