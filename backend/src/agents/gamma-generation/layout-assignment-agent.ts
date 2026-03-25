import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../../config/env";
import { createChatModel } from "../../lib/openai-chat";

export const layoutAssignmentOutputSchema = z.object({
  layoutType: z.enum(["title", "bullets", "image-left", "comparison", "timeline"]),
  structure: z.record(z.string(), z.any()),
});

export type LayoutType = z.infer<typeof layoutAssignmentOutputSchema>["layoutType"];

export type LayoutAssignmentInput = {
  slideTitle: string;
  objective: string;
  bullets: string[];
  description?: string;
  tone: "professional" | "casual" | "educational";
};

export type LayoutAssignmentOutput = z.infer<typeof layoutAssignmentOutputSchema>;

function deterministicLayout(input: LayoutAssignmentInput, idx: number, total: number): LayoutAssignmentOutput {
  // Simple pattern that still respects first/last and general deck flow.
  const first = idx === 0;
  const last = idx === total - 1;
  const text = [input.slideTitle, input.objective, ...(input.bullets ?? []), input.description ?? ""].join(" ").toLowerCase();
  const timelineSignal = /\b(timeline|roadmap|milestone|phase|step|journey|before|after|quarter|q[1-4]|year|month|week)\b/.test(
    text,
  );
  if (first) return { layoutType: "title", structure: { alignment: "center" } };
  if (last && timelineSignal) return { layoutType: "timeline", structure: { emphasis: "wrap-up" } };
  if (last) return { layoutType: "bullets", structure: { style: "stack" } };
  if (input.bullets.length <= 4) return { layoutType: "bullets", structure: { style: "stack" } };
  if (idx % 3 === 0) return { layoutType: "image-left", structure: { imagePlacement: "left" } };
  if (idx % 3 === 1) return { layoutType: "comparison", structure: { columns: 2 } };
  return { layoutType: "bullets", structure: { style: "stack" } };
}

export async function layoutAssignmentAgent(
  input: LayoutAssignmentInput & { slideIndex: number; totalSlides: number },
): Promise<LayoutAssignmentOutput> {
  if (!env.OPENAI_API_KEY) {
    return deterministicLayout(input, input.slideIndex, input.totalSlides);
  }

  const model = createChatModel(0.25);

  const structured = model.withStructuredOutput(layoutAssignmentOutputSchema);

  try {
    return await structured.invoke([
      new SystemMessage(
        [
          "Layout Assignment Agent",
          "Choose an appropriate slide layout type and return a Gamma-compatible structure object.",
          "Return STRICT JSON only matching the schema.",
          "",
          "layoutType mapping guidance:",
          "- title: title-only or title + short context",
          "- bullets: stacked bullets",
          "- image-left: image/visual on left, copy on right",
          "- comparison: two/three comparative cards style",
          "- timeline: use ONLY for explicit sequential time-based content (roadmap/phases/milestones/dates)",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Tone: ${input.tone}`,
          `Slide title: ${input.slideTitle}`,
          `Objective: ${input.objective}`,
          `Bullets: ${JSON.stringify(input.bullets)}`,
          `Description: ${input.description ?? ""}`,
          `Position: ${input.slideIndex + 1}/${input.totalSlides}`,
        ].join("\n"),
      ),
    ]);
  } catch {
    return deterministicLayout(input, input.slideIndex, input.totalSlides);
  }
}

