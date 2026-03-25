import { z } from "zod";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";
import type { SlideContentOutput, SlideContentSlide } from "../types/ai";
import { slideCriticAgent, type CriticInputSlide, type CriticOutput } from "./slideCriticAgent";

const refinerOutputSchema = z.object({
  title: z.string().min(1),
  bullets: z.array(z.string()).min(1).max(6),
  description: z.string().optional(),
  imageQuery: z.string().optional(),
  layout: z.string().optional(),
});

function toCriticInput(slide: SlideContentSlide): CriticInputSlide {
  return {
    title: slide.slideTitle,
    bullets: slide.bullets,
    description: slide.description,
    imageQuery: slide.imageQuery,
    layout: slide.gammaStyle?.layoutPreset,
  };
}

function improveTitle(title: string): string {
  const t = title.trim();
  if (/^(introduction|overview|summary)\b/i.test(t)) return `Why ${t} Matters in Practice`;
  if (t.length < 16) return `How ${t} Drives Real Outcomes`;
  return t;
}

function improveBullets(bullets: string[]): string[] {
  const b = bullets.map((x) => x.trim()).filter(Boolean);
  const refined = b.map((line) => {
    if (line.split(/\s+/).length >= 8) return line;
    return `${line.replace(/[.!?]+$/, "")} with a concrete, audience-relevant outcome`;
  });
  while (refined.length < 4) {
    refined.push("Add one specific proof point that strengthens the main claim");
  }
  return refined.slice(0, 6);
}

function improveImageQuery(title: string, imageQuery?: string): string {
  const q = (imageQuery ?? "").trim();
  if (!q) return `${title} realistic scene, specific setting, human action, editorial lighting`;
  if (q.split(/\s+/).length < 7) return `${q}, real environment, visible action, contextual details`;
  return q;
}

function layoutFromIssues(existing: string | undefined, issues: string[], bullets: string[]): string | undefined {
  if (issues.some((i) => /layout mismatch for data-heavy/i.test(i))) return "stats_split";
  if (issues.some((i) => /layout mismatch for narrative/i.test(i))) return bullets.length >= 5 ? "cards" : "title_bullets";
  return existing;
}

function mapLayoutPreset(
  layout: string | undefined,
  current: SlideContentSlide["gammaStyle"],
): NonNullable<SlideContentSlide["gammaStyle"]> {
  const next: NonNullable<SlideContentSlide["gammaStyle"]> = { ...(current ?? {}) };
  if (!layout) return next;
  if (layout === "cards") next.layoutPreset = "three_cards";
  else if (layout === "image_left") next.layoutPreset = "two_column";
  else if (layout === "hero_split") next.layoutPreset = "hero_split";
  else if (layout === "stats_split") next.layoutPreset = "stats_split";
  else next.layoutPreset = "title_bullets";
  return next;
}

function slideContentEqual(a: SlideContentSlide, b: SlideContentSlide): boolean {
  return (
    a.slideTitle === b.slideTitle &&
    JSON.stringify(a.bullets) === JSON.stringify(b.bullets) &&
    (a.highlight ?? "") === (b.highlight ?? "") &&
    (a.keyMessage ?? "") === (b.keyMessage ?? "")
  );
}

/** Visible polish when the model returns duplicate text (manual refine). */
function manualSurfaceDelta(slide: SlideContentSlide): SlideContentSlide {
  const title = slide.slideTitle.trim();
  let slideTitle = title;
  if (title.length > 72) {
    slideTitle = `${title.slice(0, 66).trim()}…`;
  } else if (/^the impact of\s+/i.test(title)) {
    const rest = title.replace(/^the impact of\s+/i, "").trim();
    slideTitle =
      rest.length > 0 ? `Why ${rest.charAt(0).toUpperCase()}${rest.slice(1)} Matters`.slice(0, 90) : title;
  }
  const bullets = (slide.bullets ?? []).map((b, idx) => {
    const t = b.trim();
    if (!t) return t;
    if (t.split(/\s+/).length >= 14 && !t.includes("—")) {
      const mid = Math.floor(t.length / 2);
      const sp = t.indexOf(" ", mid);
      return sp > 0 ? `${t.slice(0, sp).trim()} — ${t.slice(sp).trim()}` : t;
    }
    if (idx === 0 && !/^→\s/.test(t)) return `→ ${t}`;
    return t;
  });
  const km = (slide.keyMessage ?? slide.highlight ?? "").trim();
  const keyMessage = km && !km.endsWith(".") ? `${km}.` : km || slide.keyMessage;
  return {
    ...slide,
    slideTitle,
    bullets: bullets.length ? bullets : slide.bullets,
    keyMessage: keyMessage || slide.keyMessage,
    highlight: keyMessage || slide.highlight,
  };
}

export async function slideRefinerAgent(input: {
  slide: SlideContentSlide;
  issues: string[];
  /** User-triggered "Refine this slide": always apply targeted edits + stronger LLM prompt. */
  manualRefine?: boolean;
}): Promise<SlideContentSlide> {
  const issues = input.issues ?? [];
  const manual = input.manualRefine === true;
  let next: SlideContentSlide = { ...input.slide };

  if (manual) {
    next.slideTitle = improveTitle(next.slideTitle);
    next.bullets = improveBullets(next.bullets);
    next.imageQuery = improveImageQuery(next.slideTitle, next.imageQuery);
    if (!next.description?.trim()) {
      next.description = `${(next.bullets[0] ?? next.slideTitle).slice(0, 140)} Practical implications for the room.`;
    }
  } else {
    if (issues.some((i) => /title/i.test(i))) next.slideTitle = improveTitle(next.slideTitle);
    if (issues.some((i) => /bullet|content/i.test(i))) next.bullets = improveBullets(next.bullets);
    if (issues.some((i) => /context|depth/i.test(i)) && !next.description) {
      next.description = `${next.bullets[0] ?? next.slideTitle}. This slide translates the idea into practical implications.`;
    }
    if (issues.some((i) => /image/i.test(i))) next.imageQuery = improveImageQuery(next.slideTitle, next.imageQuery);
    if (issues.some((i) => /layout/i.test(i))) {
      const layout = layoutFromIssues(next.gammaStyle?.layoutPreset, issues, next.bullets);
      next.gammaStyle = mapLayoutPreset(layout, next.gammaStyle);
    }
  }

  if (manual && issues.some((i) => /layout/i.test(i))) {
    const layout = layoutFromIssues(next.gammaStyle?.layoutPreset, issues, next.bullets);
    next.gammaStyle = mapLayoutPreset(layout, next.gammaStyle);
  }

  if (!env.OPENAI_API_KEY) {
    return manual ? manualSurfaceDelta(next) : next;
  }
  try {
    const model = createChatModel(manual ? 0.35 : 0.3);
    const structured = model.withStructuredOutput(refinerOutputSchema);
    const system = manual
      ? [
          "You are a Slide Refiner for Gamma-level decks.",
          "You MUST improve the slide: shorten an overly long title (max ~12 words if the title is rambling), tighten bullets (clear, specific, non-redundant), keep facts accurate.",
          "Change at least two bullets OR the title in a meaningful way (not punctuation-only).",
          "Preserve intent; do not invent statistics.",
          "Return strict JSON: title, bullets (3-6), optional description, imageQuery, layout.",
        ].join("\n")
      : [
          "You are a Slide Refiner Agent.",
          "Fix only weak parts from critic issues and keep strong parts intact.",
          "Do NOT regenerate entire slide. Return strict JSON only.",
        ].join("\n");

    const llmOut = await structured.invoke([
      new SystemMessage(system),
      new HumanMessage(
        JSON.stringify({
          slide: toCriticInput(next),
          issues,
          manualRefine: manual,
        }),
      ),
    ]);

    const mappedLayout = layoutFromIssues(llmOut.layout, issues, llmOut.bullets);
    let merged: SlideContentSlide = {
      ...next,
      slideTitle: llmOut.title?.trim() || next.slideTitle,
      bullets: llmOut.bullets?.length ? llmOut.bullets.map((s) => s.trim()).filter(Boolean) : next.bullets,
      description: llmOut.description ?? next.description,
      imageQuery: llmOut.imageQuery ?? next.imageQuery,
      gammaStyle: mapLayoutPreset(mappedLayout, next.gammaStyle),
    };

    if (manual && slideContentEqual(input.slide, merged)) {
      merged = manualSurfaceDelta(merged);
    }
    return merged;
  } catch {
    return manual ? manualSurfaceDelta(next) : next;
  }
}

function normalizeTitle(t: string): string {
  return t.toLowerCase().replace(/[^\w\s]/g, "").trim();
}

function globalDeckCheck(slides: SlideContentSlide[]): SlideContentSlide[] {
  const out = slides.map((s) => ({ ...s, gammaStyle: { ...(s.gammaStyle ?? {}) } }));
  const titleSeen = new Set<string>();
  for (let i = 0; i < out.length; i++) {
    const s = out[i]!;
    const key = normalizeTitle(s.slideTitle);
    if (titleSeen.has(key)) {
      s.slideTitle = `${s.slideTitle} (Key Insight ${i + 1})`;
    }
    titleSeen.add(normalizeTitle(s.slideTitle));
  }

  // Layout diversity: avoid same layout 3 times in a row.
  for (let i = 2; i < out.length; i++) {
    const a = out[i - 2]!.gammaStyle?.layoutPreset;
    const b = out[i - 1]!.gammaStyle?.layoutPreset;
    const c = out[i]!.gammaStyle?.layoutPreset;
    if (a && a === b && b === c) {
      out[i]!.gammaStyle = mapLayoutPreset("title_bullets", out[i]!.gammaStyle);
    }
  }

  return out;
}

export async function runSlideCriticRefinementDeck(content: SlideContentOutput): Promise<SlideContentOutput> {
  const refined: SlideContentSlide[] = [];
  const improvedSlides = new Set<number>();

  for (const slide of content.slides) {
    let current = { ...slide };
    for (let iter = 0; iter < 2; iter++) {
      const critic: CriticOutput = await slideCriticAgent({ slide: toCriticInput(current) });
      if (critic.score >= 8) break;
      const next = await slideRefinerAgent({ slide: current, issues: critic.issues });
      if (
        next.slideTitle === current.slideTitle &&
        JSON.stringify(next.bullets) === JSON.stringify(current.bullets) &&
        (next.imageQuery ?? "") === (current.imageQuery ?? "")
      ) {
        break;
      }
      current = next;
      improvedSlides.add(current.slideNumber);
    }
    refined.push(current);
  }

  const globalChecked = globalDeckCheck(refined);
  return {
    slides: globalChecked.map((s) => ({
      ...s,
      ...(improvedSlides.has(s.slideNumber) ? { qualityScore: Math.min(10, (s.qualityScore ?? 8.0) + 0.2) } : {}),
    })),
  };
}

