/**
 * Gamma-inspired agentic slide editing orchestration.
 * Uses multiple dedicated "agents" (separate prompts + structured outputs) per action.
 *
 * IMPORTANT: this endpoint returns ONLY strict JSON:
 * { type: "content" | "layout" | "image", data: {...} }
 */
import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";

export type AiEditAction =
  | "improve"
  | "grammar"
  | "longer"
  | "shorter"
  | "simplify"
  | "visual"
  | "image"
  | "layout"
  | "custom";

type CurrentSlideContent = Record<string, unknown>;

const slideContentCandidateSchema = z.object({
  bullets: z.array(z.string()).optional(),
  keyMessage: z.string().optional(),
  speakerNotes: z.string().optional(),
  references: z.array(z.string()).optional(),
  layoutType: z.string().optional(),
  gammaStyle: z.record(z.string(), z.any()).optional(),
});

const rewriteAgentOutputSchema = z.object({
  updatedContent: z.string().min(2),
});

const lengthAgentOutputSchema = z.object({
  updatedContent: z.string().min(2),
});

const visualAgentOutputSchema = z.object({
  updatedContent: z.string().min(2),
  // Keep required for OpenAI response_format strict schema compatibility.
  suggestions: z.array(z.string()).default([]),
});

const imageAgentOutputSchema = z.object({
  imagePrompt: z.string().min(5),
  keywords: z.array(z.string().min(2)).min(1).max(6),
});

const layoutAgentOutputSchema = z.object({
  layoutType: z.enum(["title-bullets", "image-left-text-right", "comparison", "timeline"]),
  structuredContent: z.record(z.string(), z.any()),
});

const customPromptAgentOutputSchema = z.object({
  updatedContent: z.string().min(2),
});

function safeJsonParse(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

function ensureStringJson(updatedContent: string): string {
  // Normalize LLM output; if it already returns valid JSON string, keep it.
  return updatedContent.trim();
}

function getLlm(): ChatOpenAI | null {
  if (!env.OPENAI_API_KEY) return null;
  return createChatModel(0.4);
}

function getCurrentContentParsed(slideContentJsonString: string): CurrentSlideContent {
  const parsed = safeJsonParse(slideContentJsonString);
  if (parsed && typeof parsed === "object") {
    // Soft-validate expected keys but accept extra keys.
    const maybe = slideContentCandidateSchema.safeParse(parsed);
    if (maybe.success) return parsed as CurrentSlideContent;
    return parsed as CurrentSlideContent;
  }
  return {};
}

function currentContentToString(currentContent: CurrentSlideContent): string {
  // Keep it compact but deterministic for the model.
  return JSON.stringify(currentContent ?? {});
}

function extractKnownSlideContentPatch(currentContentObj: CurrentSlideContent): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (Array.isArray(currentContentObj.bullets)) {
    patch.bullets = currentContentObj.bullets.filter((b) => typeof b === "string").slice(0, 6);
  }
  if (typeof currentContentObj.keyMessage === "string") patch.keyMessage = currentContentObj.keyMessage;
  if (typeof currentContentObj.speakerNotes === "string") patch.speakerNotes = currentContentObj.speakerNotes;
  if (Array.isArray(currentContentObj.references)) {
    patch.references = currentContentObj.references.filter((r) => typeof r === "string").slice(0, 2);
  }
  if (typeof currentContentObj.layoutType === "string") patch.layoutType = currentContentObj.layoutType;
  if (currentContentObj.gammaStyle && typeof currentContentObj.gammaStyle === "object") {
    patch.gammaStyle = currentContentObj.gammaStyle;
  }
  return patch;
}

function rewriteInstruction(action: AiEditAction): string {
  switch (action) {
    case "improve":
      return "Improve writing for clarity and persuasion. Keep meaning intact. Upgrade bullets/keyMessage so they're consulting-quality.";
    case "grammar":
      return "Fix spelling, grammar, and sentence clarity. Keep meaning intact. Preserve structure where possible.";
    case "simplify":
      return "Simplify language for readability. Use simpler sentences and remove jargon; keep the same core idea.";
    default:
      return "Rewrite for premium clarity while keeping meaning intact.";
  }
}

function lengthInstruction(action: AiEditAction): string {
  switch (action) {
    case "longer":
      return "Make the slide copy slightly longer but still concise. Add one more concrete detail or implication.";
    case "shorter":
      return "Make the slide copy shorter and more scannable. Reduce redundancy and tighten bullets.";
    default:
      return "Adjust length with clarity.";
  }
}

function visualInstruction(): string {
  return "Make the slide more visual and scannable. Convert bullets into callout-style lines and provide more image-friendly references.";
}

function imageInstruction(): string {
  return "Suggest a high-quality image idea. Return an imagePrompt and 1–2 vivid keywords for stock search.";
}

function layoutInstruction(): string {
  return [
    "Pick a layout that best fits the current slide content.",
    "Return layoutType among: title-bullets | image-left-text-right | comparison | timeline.",
    "structuredContent must include: ",
    "- gammaStyle: { layoutPreset: 'hero_split'|'two_column'|'three_cards'|'stats_split'|'title_bullets', contentAlign?: 'top'|'center'|'bottom', gradientTitle?: boolean }",
    "- slideContentPatch: { bullets?: string[], keyMessage?: string, speakerNotes?: string, references?: string[], layoutType?: string }",
  ].join("\n");
}

function customPromptInstruction(): string {
  return [
    "You are a custom instruction agent for an AI PPT editor.",
    "Rewrite only the necessary parts of the existing slide to satisfy the user's instruction.",
    "Keep the slide coherent and consistent with the deck objective.",
  ].join("\n");
}

async function runAgentStructured<T>(agent: ChatOpenAI, messages: SystemMessage[], outSchema: z.ZodTypeAny): Promise<T> {
  const structured = agent.withStructuredOutput(outSchema);
  // ChatOpenAI structured output expects an array of messages (LangChain messages).
  return structured.invoke(messages) as Promise<T>;
}

export async function editSlideViaAgents(args: {
  slideId: string;
  action: AiEditAction;
  userPrompt?: string;
  currentContent: string;
}): Promise<
  | { type: "content"; data: { title?: string; slideContentPatch: Record<string, unknown> } }
  | { type: "layout"; data: { layoutType: string; gammaStylePatch: Record<string, unknown>; slideContentPatch: Record<string, unknown> } }
  | { type: "image"; data: { imagePrompt: string; keywords: string[] } }
> {
  const { slideId, action, userPrompt, currentContent } = args;

  const slide = await prisma.slide.findUnique({
    where: { id: slideId },
    include: { presentation: true },
  });

  if (!slide) throw new Error("Slide not found");

  const deckObjective = slide.presentation?.prompt ?? slide.presentation?.title ?? "";
  const currentContentObj = getCurrentContentParsed(currentContent);
  const currentContentStr = currentContentToString(currentContentObj);

  const llm = getLlm();

  // If API key is missing, keep a deterministic-ish behavior.
  if (!llm) {
    if (action === "image") {
      return { type: "image", data: { imagePrompt: "Premium presentation keynote", keywords: ["presentation keynote", "team collaboration"] } };
    }
    if (action === "layout") {
      return {
        type: "layout",
        data: {
          layoutType: "title-bullets",
          gammaStylePatch: { layoutPreset: "title_bullets", contentAlign: "center", gradientTitle: true },
          slideContentPatch: {},
        },
      };
    }

    // Generic "content" fallback using existing keys.
    const fallbackPatch: Record<string, unknown> = {};
    if (typeof currentContentObj.keyMessage === "string") fallbackPatch.keyMessage = currentContentObj.keyMessage;
    if (Array.isArray(currentContentObj.bullets)) fallbackPatch.bullets = currentContentObj.bullets.filter((b) => typeof b === "string").slice(0, 6);
    if (typeof currentContentObj.speakerNotes === "string") fallbackPatch.speakerNotes = currentContentObj.speakerNotes;
    if (Array.isArray(currentContentObj.references)) fallbackPatch.references = currentContentObj.references.filter((r) => typeof r === "string").slice(0, 2);

    // Custom instruction fallback: keep the title, no changes.
    return { type: "content", data: { title: slide.title, slideContentPatch: fallbackPatch } };
  }

  const model = llm;

  // Dedicated prompts per agent:
  if (action === "improve" || action === "grammar" || action === "simplify") {
    const instruction = rewriteInstruction(action);
    const out = await model.withStructuredOutput(rewriteAgentOutputSchema).invoke([
      new SystemMessage(
        [
          "Rewrite Agent",
          "You update existing slide content copy.",
          "Output must follow the schema exactly.",
          "",
          "Rules:",
          "- updatedContent MUST be a JSON string with fields:",
          "  bullets: string[] (3-6), keyMessage: string, speakerNotes: string, references: string[] (0-2).",
          "- Keep meaning consistent with the deck objective and slide title.",
          "- Do not include extra keys outside the JSON string; only those fields.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Deck objective: ${deckObjective}`,
          `Selected slide title: ${slide.title}`,
          `Instruction: ${instruction}`,
          `Current slide content (JSON): ${currentContentStr}`,
        ].join("\n"),
      ),
    ]);

    const updated = safeJsonParse(ensureStringJson(out.updatedContent));
    const parsedPatch = slideContentCandidateSchema.safeParse(updated);
    const slideContentPatch: Record<string, unknown> = parsedPatch.success
      ? (parsedPatch.data as Record<string, unknown>)
      : extractKnownSlideContentPatch(currentContentObj);

    return { type: "content", data: { title: slide.title, slideContentPatch } };
  }

  if (action === "longer" || action === "shorter") {
    const instruction = lengthInstruction(action);
    const out = await model.withStructuredOutput(lengthAgentOutputSchema).invoke([
      new SystemMessage(
        [
          "Length Control Agent",
          "You adjust slide copy length while preserving meaning.",
          "Output must follow the schema exactly.",
          "",
          "Rules:",
          "- updatedContent MUST be a JSON string with fields:",
          "  bullets: string[] (3-6), keyMessage: string, speakerNotes: string, references: string[] (0-2).",
          "- Keep tone premium and scannable.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Deck objective: ${deckObjective}`,
          `Selected slide title: ${slide.title}`,
          `Instruction: ${instruction}`,
          `Current slide content (JSON): ${currentContentStr}`,
        ].join("\n"),
      ),
    ]);

    const updated = safeJsonParse(ensureStringJson(out.updatedContent));
    const parsedPatch = slideContentCandidateSchema.safeParse(updated);
    const slideContentPatch: Record<string, unknown> = parsedPatch.success
      ? (parsedPatch.data as Record<string, unknown>)
      : extractKnownSlideContentPatch(currentContentObj);
    return { type: "content", data: { title: slide.title, slideContentPatch } };
  }

  if (action === "visual") {
    const out = await model.withStructuredOutput(visualAgentOutputSchema).invoke([
      new SystemMessage(
        [
          "Visual Enhancement Agent",
          "You rewrite slide copy for maximal scannability and visual structure.",
          "Output must follow the schema exactly.",
          "",
          "Rules:",
          "- updatedContent MUST be a JSON string with fields:",
          "  bullets: string[] (3-6), keyMessage: string, speakerNotes: string, references: string[] (0-2).",
          "- suggestions (optional) may include bullet framing ideas.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Deck objective: ${deckObjective}`,
          `Selected slide title: ${slide.title}`,
          `Instruction: ${visualInstruction()}`,
          `Current slide content (JSON): ${currentContentStr}`,
        ].join("\n"),
      ),
    ]);

    const updated = safeJsonParse(ensureStringJson(out.updatedContent));
    const parsedPatch = slideContentCandidateSchema.safeParse(updated);
    const slideContentPatch: Record<string, unknown> = parsedPatch.success
      ? (parsedPatch.data as Record<string, unknown>)
      : extractKnownSlideContentPatch(currentContentObj);

    return { type: "content", data: { title: slide.title, slideContentPatch } };
  }

  if (action === "image") {
    const out = await model.withStructuredOutput(imageAgentOutputSchema).invoke([
      new SystemMessage(
        [
          "Image Suggestion Agent",
          "You suggest an image prompt + stock-image search keywords.",
          "Output must follow the schema exactly.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Deck objective: ${deckObjective}`,
          `Selected slide title: ${slide.title}`,
          `Instruction: ${imageInstruction()}`,
          `Current slide content (JSON): ${currentContentStr}`,
        ].join("\n"),
      ),
    ]);

    return { type: "image", data: { imagePrompt: out.imagePrompt, keywords: out.keywords } };
  }

  if (action === "layout") {
    const out = await model.withStructuredOutput(layoutAgentOutputSchema).invoke([
      new SystemMessage(
        [
          "Layout Agent",
          "You propose a new slide layout with structured Gamma-compatible style patches.",
          "Output must follow the schema exactly.",
          "",
          layoutInstruction(),
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Deck objective: ${deckObjective}`,
          `Selected slide title: ${slide.title}`,
          `Current slide content (JSON): ${currentContentStr}`,
          "Return layoutType + structuredContent exactly.",
        ].join("\n"),
      ),
    ]);

    const structured = out.structuredContent as Record<string, unknown>;
    const gammaStylePatch = (structured.gammaStyle ?? {}) as Record<string, unknown>;
    const slideContentPatch = (structured.slideContentPatch ?? {}) as Record<string, unknown>;

    return {
      type: "layout",
      data: {
        layoutType: out.layoutType,
        gammaStylePatch,
        slideContentPatch,
      },
    };
  }

  // custom
  if (action === "custom") {
    const prompt = userPrompt?.trim();
    if (!prompt) throw new Error("userPrompt is required for custom action");

    const out = await model.withStructuredOutput(customPromptAgentOutputSchema).invoke([
      new SystemMessage(customPromptInstruction()),
      new HumanMessage(
        [
          `Deck objective: ${deckObjective}`,
          `Selected slide title: ${slide.title}`,
          `User instruction: ${prompt}`,
          `Current slide content (JSON): ${currentContentStr}`,
          "",
          "Return updatedContent as a JSON string containing bullets/keyMessage/speakerNotes/references.",
        ].join("\n"),
      ),
    ]);

    const updated = safeJsonParse(ensureStringJson(out.updatedContent));
    const parsedPatch = slideContentCandidateSchema.safeParse(updated);
    const slideContentPatch: Record<string, unknown> = parsedPatch.success
      ? (parsedPatch.data as Record<string, unknown>)
      : extractKnownSlideContentPatch(currentContentObj);

    return { type: "content", data: { title: slide.title, slideContentPatch } };
  }

  // Should never happen (zod enum guards).
  throw new Error(`Unsupported action: ${action}`);
}

