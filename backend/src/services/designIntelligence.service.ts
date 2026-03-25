/**
 * Design Intelligence Engine — pure transforms between SlideContentGenerator and LayoutDesignEngine.
 * Classifies slide archetypes, tightens copy, derives Gamma-style hints, and balances narrative variety.
 * No DB / network / LLM (deterministic, testable).
 */

import type {
  DeckSlideType,
  GammaStyleIntelligence,
  SlideContentOutput,
  SlideContentSlide,
} from "../types/ai";

const SECTION_TITLE_RE = /^(part|section|chapter|module)\s+[IVX\d]/i;
const SECTION_WORD_RE = /^(agenda|outline|overview|introduction|conclusion|summary|next steps|q\s*&\s*a)/i;
const METRIC_HEAVY_RE = /(\d{1,3}%|\$\s*[\d,]+|[\d,]+\s*(million|billion|k|M|B|bps|x|×))/i;
const VS_SPLIT_RE = /\bvs\.?\b|\bversus\b|\b(?:and|\/)\b.*\b(?:and|\/)\b/i;

function trimBullet(s: string): string {
  return s.replace(/\s+/g, " ").replace(/^[•\-\*]\s*/, "").trim();
}

function wordCount(texts: string[]): number {
  return texts.join(" ").split(/\s+/).filter(Boolean).length;
}

function measureDensity(bullets: string[]): "low" | "medium" | "high" {
  const wc = wordCount(bullets);
  if (wc >= 95) return "high";
  if (wc >= 42) return "medium";
  return "low";
}

function metricScore(bullets: string[]): number {
  return bullets.filter((b) => METRIC_HEAVY_RE.test(b) || /\d/.test(b)).length;
}

function classifySlideType(args: {
  slide: SlideContentSlide;
  bullets: string[];
  index: number;
  total: number;
  density: "low" | "medium" | "high";
}): DeckSlideType {
  const { slide, bullets, index, total, density } = args;
  const title = slide.slideTitle.trim();
  const titleWords = title.split(/\s+/).filter(Boolean).length;

  if (index === 0) {
    return bullets.length <= 4 && density !== "high" ? "hero" : "content";
  }

  if (SECTION_TITLE_RE.test(title) || SECTION_WORD_RE.test(title) || (titleWords <= 3 && bullets.length <= 2)) {
    return "section";
  }

  if (metricScore(bullets) >= 2 || bullets.some((b) => /^\d+%?\s/.test(b.trim()))) {
    return "stat";
  }

  if (
    (slide.references?.length ?? 0) >= 1 &&
    bullets.length <= 3 &&
    density === "low" &&
    titleWords >= 4
  ) {
    return "visual";
  }

  if (VS_SPLIT_RE.test(title) || bullets.length === 2) {
    return "split";
  }

  if (index === total - 1 && metricScore(bullets) >= 1) {
    return "stat";
  }

  return "content";
}

/** Turn bullets into a tight executive paragraph (McKinsey-style clarity). */
function buildDescription(bullets: string[], title: string): string {
  if (bullets.length === 0) {
    return `${title.trim()}.`;
  }
  const sentences = bullets.slice(0, 5).map((b) => {
    const t = trimBullet(b);
    if (/[.!?]$/.test(t)) return t;
    return t.charAt(0).toUpperCase() + t.slice(1) + (t.length > 80 ? "." : ";");
  });
  let body = sentences.join(" ");
  body = body.replace(/;\s*$/, ".").replace(/\s+/g, " ").trim();
  if (!/[.!?]$/.test(body)) body += ".";
  return body;
}

function deriveSubtitle(keyMessage: string, bullets: string[]): string {
  const km = keyMessage.trim();
  if (km.length <= 90) return km;
  const cut = km.split(/[—–:]/)[0]?.trim();
  if (cut && cut.length <= 100) return cut;
  return bullets[0] ? trimBullet(bullets[0]).slice(0, 88) + (bullets[0].length > 88 ? "…" : "") : km.slice(0, 90) + "…";
}

function refineHighlight(keyMessage: string, bullets: string[]): string {
  const km = keyMessage.trim();
  if (km.length >= 24 && km.length <= 160) return km;
  const b = bullets[0] ? trimBullet(bullets[0]) : km;
  return b.slice(0, 140) + (b.length > 140 ? "…" : "");
}

function extractEmphasisWords(title: string, bullets: string[], keyMessage: string): string[] {
  const pool = new Set<string>();
  const text = `${title} ${keyMessage} ${bullets.join(" ")}`;
  const quoted = text.match(/"([^"]{2,40})"/g);
  quoted?.forEach((q) => pool.add(q.replace(/"/g, "")));
  const caps = text.match(/\b[A-Z][A-Z]{2,}\b/g);
  caps?.forEach((c) => pool.add(c));
  const nums = text.match(/\b\d+%|\b\d{1,3}(?:\.\d)?x\b/g);
  nums?.forEach((n) => pool.add(n));
  const titleCase = title.split(/\s+/).filter((w) => w.length > 4 && /^[A-Z]/.test(w));
  titleCase.slice(0, 2).forEach((w) => pool.add(w.replace(/[^a-zA-Z-]/g, "")));

  return [...pool].filter(Boolean).slice(0, 8);
}

/** Specific, scene-level query — not generic “business success”. */
function deriveImageQuery(title: string, bullets: string[], references: string[]): string {
  if (references.length > 0 && references[0].trim().length >= 6) {
    return references[0].trim().slice(0, 100);
  }
  const b = bullets[0] ? trimBullet(bullets[0]) : "";
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOPWORDS.has(w))
    .slice(0, 4);
  const mood = b ? b.split(/\s+/).slice(0, 5).join(" ") : words.join(" ");
  const q = `${words.join(" ")} ${mood}`.trim().slice(0, 100);
  return q || title.slice(0, 80);
}

const STOPWORDS = new Set([
  "this",
  "that",
  "with",
  "from",
  "your",
  "our",
  "are",
  "the",
  "and",
  "for",
  "how",
  "why",
  "what",
  "when",
]);

function inferVisualPriority(type: DeckSlideType, bullets: string[]): "low" | "medium" | "high" {
  if (type === "hero" || type === "visual" || type === "quote") return "high";
  if (type === "stat") return metricScore(bullets) >= 2 ? "high" : "medium";
  if (type === "section") return "low";
  if (type === "split" || type === "timeline" || type === "comparison") return "medium";
  return "medium";
}

/** Reduce overcrowding without changing slide count (keeps layout schema stable). */
function trimForDensity(bullets: string[], density: "low" | "medium" | "high"): string[] {
  let b = bullets.map(trimBullet).filter(Boolean);
  if (density === "high") {
    b = b.slice(0, 5);
    b = b.map((line) => (line.length > 160 ? line.slice(0, 157) + "…" : line));
  } else if (density === "medium") {
    b = b.slice(0, 6);
  }
  return b.length ? b : bullets;
}

function mapTypeToLayoutPreset(
  type: DeckSlideType,
  index: number,
  total: number,
  bullets: string[],
): NonNullable<GammaStyleIntelligence["layoutPreset"]> {
  switch (type) {
    case "hero":
    case "visual":
    case "quote":
      return "hero_split";
    case "section":
      return "title_bullets";
    case "stat":
      return "stats_split";
    case "split":
    case "timeline":
    case "comparison":
      return "two_column";
    case "content":
    default:
      if (bullets.length >= 3 && index > 0 && index < total - 1 && index % 4 === 2) {
        return "three_cards";
      }
      return "title_bullets";
  }
}

function alignmentFor(type: DeckSlideType, preset: NonNullable<GammaStyleIntelligence["layoutPreset"]>): "left" | "center" | "right" {
  if (preset === "stats_split" || type === "hero" || type === "quote") return "center";
  if (type === "section") return "center";
  return "left";
}

/** Avoid repetitive slide archetypes back-to-back (story rhythm). */
function adjustTypesForVariety(slides: SlideContentSlide[]): SlideContentSlide[] {
  if (slides.length <= 1) return slides;
  const out = slides.map((s) => ({ ...s }));
  for (let i = 1; i < out.length; i++) {
    if (out[i]?.premiumDeckIntent) continue;
    const prev = out[i - 1]!.slideType;
    const cur = out[i]!.slideType;
    if (prev === cur && cur === "content") {
      out[i] = { ...out[i]!, slideType: "split" };
    }
    if (prev === cur && cur === "stat") {
      out[i] = { ...out[i]!, slideType: "content" };
    }
  }
  return out;
}

function applyGammaAndStory(slide: SlideContentSlide, index: number, total: number): SlideContentSlide {
  const t = slide.slideType ?? "content";
  const preset =
    slide.premiumDeckIntent && slide.gammaStyle?.layoutPreset
      ? slide.gammaStyle.layoutPreset
      : mapTypeToLayoutPreset(t, index, total, slide.bullets);
  const alignment =
    slide.premiumDeckIntent && slide.gammaStyle?.alignment
      ? slide.gammaStyle.alignment
      : alignmentFor(t, preset);
  const emphasisWords =
    slide.premiumDeckIntent && slide.gammaStyle?.emphasisWords?.length
      ? slide.gammaStyle.emphasisWords
      : (slide.gammaStyle?.emphasisWords ?? extractEmphasisWords(slide.slideTitle, slide.bullets, slide.keyMessage));

  return {
    ...slide,
    gammaStyle: {
      ...slide.gammaStyle,
      layoutPreset: preset,
      alignment,
      emphasisWords,
    },
  };
}

/** Minimal slide shape (e.g. hand-built decks) — maps into `SlideContentOutput` then runs `enhanceSlides`. */
export type MinimalSlideInput = {
  title: string;
  bullets: string[];
  notes?: string;
  references?: string[];
};

/**
 * Same as `enhanceSlides`, but accepts `{ slides: [{ title, bullets, notes?, references? }] }` only.
 * Assigns `slideNumber` 1..n and scaffold `keyMessage` from the first bullet when needed.
 */
export function enhanceSlidesFromMinimal(input: { slides: MinimalSlideInput[] }): SlideContentOutput {
  const slides: SlideContentSlide[] = input.slides.map((s, i) => {
    const bullets = s.bullets.map((b) => trimBullet(b)).filter(Boolean);
    const key = bullets[0] ?? s.title;
    return {
      slideNumber: i + 1,
      slideTitle: s.title.trim(),
      bullets: bullets.length ? bullets : [s.title.trim()],
      keyMessage: key,
      speakerNotes: (s.notes ?? "").trim(),
      references: Array.isArray(s.references) ? s.references.slice(0, 2) : [],
    };
  });
  return enhanceSlides({ slides });
}

/**
 * Enhance raw slide content with design intelligence (pure).
 * Preserves slideNumber order; strengthens references when missing.
 * Refined bullet lines are the **points** used for layout (stored in `bullets` for pipeline compatibility).
 */
export function enhanceSlides(content: SlideContentOutput): SlideContentOutput {
  const slides = content.slides;
  if (slides.length === 0) return content;

  const total = slides.length;

  const enriched: SlideContentSlide[] = slides.map((slide, index) => {
    const bulletsRaw = slide.bullets.map(trimBullet).filter(Boolean);
    const density = measureDensity(bulletsRaw);

    if (slide.premiumDeckIntent) {
      const bullets = trimForDensity(bulletsRaw, density);
      const slideType = slide.slideType ?? "content";
      const imageQuery =
        slide.imageQuery?.trim() ||
        deriveImageQuery(slide.slideTitle, bullets, slide.references ?? []);
      const references =
        slide.references && slide.references.length > 0
          ? slide.references.slice(0, 2)
          : imageQuery
            ? [imageQuery]
            : [];
      const description =
        slide.description?.trim() || buildDescription(bullets, slide.slideTitle);
      const subtitle = slide.subtitle?.trim() || deriveSubtitle(slide.keyMessage, bullets);
      const highlight = slide.highlight?.trim() || refineHighlight(slide.keyMessage, bullets);
      const visualPriority = inferVisualPriority(slideType, bullets);

      return {
        ...slide,
        bullets,
        references,
        slideType,
        subtitle,
        description,
        highlight,
        visualPriority,
        contentDensity: density,
        imageQuery,
        speakerNotes:
          slide.speakerNotes.trim().length > 0
            ? slide.speakerNotes.trim()
            : [
                `Lead with: ${highlight.slice(0, 120)}${highlight.length > 120 ? "…" : ""}`,
                `Support with ${bullets.length} proof point(s).`,
                description.slice(0, 240) + (description.length > 240 ? "…" : ""),
              ].join(" "),
        gammaStyle: {
          ...slide.gammaStyle,
          emphasisWords:
            slide.gammaStyle?.emphasisWords?.length && slide.gammaStyle.emphasisWords.length >= 2
              ? slide.gammaStyle.emphasisWords
              : extractEmphasisWords(slide.slideTitle, bullets, slide.keyMessage),
        },
      };
    }

    const slideType = classifySlideType({
      slide,
      bullets: bulletsRaw,
      index,
      total,
      density,
    });
    const bullets = trimForDensity(bulletsRaw, density);
    const imageQuery = deriveImageQuery(slide.slideTitle, bullets, slide.references ?? []);
    const references =
      slide.references && slide.references.length > 0
        ? slide.references.slice(0, 2)
        : imageQuery
          ? [imageQuery]
          : [];

    const description = buildDescription(bullets, slide.slideTitle);
    const subtitle = deriveSubtitle(slide.keyMessage, bullets);
    const highlight = refineHighlight(slide.keyMessage, bullets);
    const visualPriority = inferVisualPriority(slideType, bullets);

    return {
      ...slide,
      bullets,
      references,
      slideType,
      subtitle,
      description,
      highlight,
      visualPriority,
      contentDensity: density,
      imageQuery,
      speakerNotes:
        slide.speakerNotes.trim().length > 0
          ? slide.speakerNotes.trim()
          : [
              `Lead with: ${highlight.slice(0, 120)}${highlight.length > 120 ? "…" : ""}`,
              `Support with ${bullets.length} proof point(s).`,
              description.slice(0, 240) + (description.length > 240 ? "…" : ""),
            ].join(" "),
      gammaStyle: {
        emphasisWords: extractEmphasisWords(slide.slideTitle, bullets, slide.keyMessage),
      },
    };
  });

  const varied = adjustTypesForVariety(enriched);
  const finalSlides = varied.map((s, i) => applyGammaAndStory(s, i, total));

  return { slides: finalSlides };
}
