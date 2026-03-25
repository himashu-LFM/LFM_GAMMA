import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";

export type AiQuickAction =
  | "improve"
  | "grammar"
  | "longer"
  | "shorter"
  | "simplify"
  | "visual"
  | "image";

const aiSlideEditSchema = z.object({
  title: z.string().min(1),
  bullets: z.array(z.string().min(1)).min(3).max(6),
  keyMessage: z.string().min(1),
  speakerNotes: z.string().min(1),
  references: z.array(z.string().min(1)).max(2).default([]),
});

function getQuickActionGuidance(action?: AiQuickAction) {
  switch (action) {
    case "grammar":
      return "Focus on grammar, spelling, and clarity. Keep meaning the same; improve flow.";
    case "improve":
      return "Improve writing style for clarity and persuasion (Gamma/consulting quality).";
    case "simplify":
      return "Simplify language: shorter sentences, less jargon, but keep the same core idea.";
    case "longer":
      return "Make copy slightly more detailed: increase specificity while staying concise.";
    case "shorter":
      return "Make copy more concise: fewer words, tighter bullets, same meaning.";
    case "visual":
      return "Make it more visual: bullets should read like scannable callouts; add visual-friendly keywords in references.";
    case "image":
      return "Update references to be more specific for stock images (0-2 vivid scene keywords).";
    default:
      return "Rewrite to match the user instruction while keeping the slide coherent.";
  }
}

function deterministicFallback(args: {
  currentTitle: string;
  currentContent: Record<string, unknown>;
  userPrompt: string;
  quickAction?: AiQuickAction;
}) {
  const currentBullets = Array.isArray(args.currentContent.bullets)
    ? (args.currentContent.bullets.filter((b) => typeof b === "string") as string[])
    : [];
  const bullets = currentBullets.length ? currentBullets.slice(0, 6) : ["Key point", "Why it matters", "Example"];
  const trimmedBullets = (() => {
    if (args.quickAction === "shorter") return bullets.map((b) => b.split(/[,.;:]/)[0]!.trim()).filter(Boolean).slice(0, 4);
    if (args.quickAction === "longer") {
      return bullets.slice(0, 5).map((b, i) => `${b}${i % 2 === 0 ? "—impact included." : " (practical angle)."}`);
    }
    return bullets.slice(0, 5);
  })();
  return {
    title: args.currentTitle,
    bullets: trimmedBullets.length >= 3 ? trimmedBullets : [trimmedBullets[0] ?? "Key point", ...trimmedBullets.slice(1, 3)],
    keyMessage:
      typeof args.currentContent.keyMessage === "string" ? args.currentContent.keyMessage : `${args.currentTitle}: outcome-focused takeaway.`,
    speakerNotes:
      typeof args.currentContent.speakerNotes === "string"
        ? args.currentContent.speakerNotes
        : `Explain ${args.currentTitle} with one concrete example, then summarize why it matters.`,
    references: Array.isArray(args.currentContent.references)
      ? (args.currentContent.references.filter((r) => typeof r === "string").slice(0, 2) as string[])
      : [],
    warning: !env.OPENAI_API_KEY ? "OPENAI_API_KEY not set; deterministic fallback used." : undefined,
  } as const;
}

export async function aiEditSlide(args: {
  slideId: string;
  userPrompt: string;
  quickAction?: AiQuickAction;
}) {
  const { slideId, userPrompt, quickAction } = args;

  const slide = await prisma.slide.findUnique({
    where: { id: slideId },
    include: { presentation: true },
  });

  if (!slide) throw new Error("Slide not found");

  const currentContent = (slide.content ?? {}) as Record<string, unknown>;
  const currentBullets = Array.isArray(currentContent.bullets)
    ? (currentContent.bullets.filter((b) => typeof b === "string") as string[])
    : [];

  const fallback = deterministicFallback({
    currentTitle: slide.title,
    currentContent,
    userPrompt,
    quickAction,
  });

  if (!env.OPENAI_API_KEY) {
    const nextContent: Record<string, unknown> = {
      ...currentContent,
      bullets: fallback.bullets,
      keyMessage: fallback.keyMessage,
      speakerNotes: fallback.speakerNotes,
      references: fallback.references,
    };

    await prisma.slide.update({
      where: { id: slide.id },
      data: {
        title: fallback.title,
        content: nextContent as any,
      },
    });

    const updated = await prisma.slide.findUnique({
      where: { id: slide.id },
      include: { presentation: false },
    });
    if (!updated) throw new Error("Slide disappeared during update");

    return {
      slide: {
        id: updated.id,
        presentationId: updated.presentationId,
        title: updated.title,
        order: updated.order,
        content: (updated.content ?? {}) as Record<string, unknown>,
      },
      warning: fallback.warning as string | undefined,
    };
  }

  const model = createChatModel(0.4);

  const guidance = getQuickActionGuidance(quickAction);

  const structured = model.withStructuredOutput(aiSlideEditSchema);

  const improved = await structured.invoke([
    new SystemMessage(
      [
        "You are a senior presentation editor.",
        "You rewrite copy for a single existing slide in an AI PPT deck.",
        "",
        "Rules:",
        "- Keep the slide aligned to the deck objective and the selected slide title meaning.",
        "- Produce scannable bullets (3-6). Avoid repetition and filler.",
        "- keyMessage must be a single memorable takeaway line (not a repeat of the title).",
        "- speakerNotes must be 2-4 sentences that sound spoken (transitions + emphasis).",
        "- references are 0-2 vivid stock-image keyword phrases (2-5 words each). No URLs.",
        "- Return ONLY the valid structured JSON fields for the slide.",
      ].join("\n"),
    ),
    new HumanMessage(
      [
        `Deck objective: ${slide.presentation.prompt}`,
        "",
        `Quick action guidance: ${guidance}`,
        "",
        `User instruction: ${userPrompt}`,
        "",
        "Current slide:",
        `- title: ${slide.title}`,
        `- bullets: ${JSON.stringify(currentBullets)}`,
        `- keyMessage: ${typeof currentContent.keyMessage === "string" ? currentContent.keyMessage : ""}`,
        `- speakerNotes: ${typeof currentContent.speakerNotes === "string" ? currentContent.speakerNotes : ""}`,
        `- references: ${Array.isArray(currentContent.references) ? JSON.stringify(currentContent.references) : "[]"}`,
      ].join("\n"),
    ),
  ]);

  const nextContent: Record<string, unknown> = {
    ...currentContent,
    bullets: improved.bullets,
    keyMessage: improved.keyMessage,
    speakerNotes: improved.speakerNotes,
    references: improved.references,
  };

  await prisma.slide.update({
    where: { id: slide.id },
    data: {
      title: improved.title,
      content: nextContent as any,
    },
  });

  const updated = await prisma.slide.findUnique({
    where: { id: slide.id },
    include: { presentation: false },
  });
  if (!updated) throw new Error("Slide disappeared during update");

  return {
    slide: {
      id: updated.id,
      presentationId: updated.presentationId,
      title: updated.title,
      order: updated.order,
      content: (updated.content ?? {}) as Record<string, unknown>,
    },
    warning: undefined as string | undefined,
  };
}

