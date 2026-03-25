import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";

/**
 * Step 1 — Visual Intent Agent (structured JSON).
 * Infers how a slide should be illustrated without a single vague prompt.
 */
export const visualIntentSchema = z.object({
  visualType: z.enum(["real-world", "concept", "data", "process", "abstract", "none"]),
  primarySubject: z.string().min(1),
  context: z.string().min(1),
  style: z.enum(["photo", "illustration", "minimal"]),
  mood: z.enum(["professional", "creative", "educational"]),
  avoid: z.array(z.string().min(1)).max(16),
  confidence: z.number().min(0).max(1),
});

export type VisualIntentInput = {
  slideTitle: string;
  bullets: string[];
  slideType?: string;
  presentationTopic?: string;
};

export type VisualIntentOutput = z.infer<typeof visualIntentSchema>;

function fallbackIntent(input: VisualIntentInput): VisualIntentOutput {
  const text = `${input.slideTitle} ${(input.bullets ?? []).join(" ")}`.toLowerCase();
  const topic = (input.presentationTopic ?? "").toLowerCase();

  const isData =
    /\b(\d+%|\d+\s*(k|m|b)|growth|trend|distribution|share|revenue|metric|chart|data)\b/.test(text) ||
    /\b(data|metrics|kpi)\b/.test(topic);
  if (isData) {
    return {
      visualType: "data",
      primarySubject: input.slideTitle,
      context: "Data-focused slide; prefer charts over decorative photos.",
      style: "minimal",
      mood: "professional",
      avoid: ["sci-fi", "futuristic city", "robot", "fantasy", "unrelated stock people"],
      confidence: 0.88,
    };
  }

  const isReal =
    /\b(customer|team|office|market|product|healthcare|education|logistics|hospital|retail)\b/.test(text) ||
    /\b(business|enterprise|workplace)\b/.test(topic);
  if (isReal) {
    return {
      visualType: "real-world",
      primarySubject: input.slideTitle,
      context: "Professional real-world context; office, industry, or authentic environment.",
      style: "photo",
      mood: "professional",
      avoid: ["sci-fi", "fantasy", "cartoon mascot", "generic handshake cliché when unrelated"],
      confidence: 0.82,
    };
  }

  const isProcess = /\b(step|workflow|pipeline|process|lifecycle|roadmap|framework)\b/.test(text);
  if (isProcess) {
    return {
      visualType: "process",
      primarySubject: input.slideTitle,
      context: "Process or workflow; clean diagrams or structured real-world scenes.",
      style: "minimal",
      mood: "professional",
      avoid: ["complex 3d sci-fi", "unreadable tiny UI", "misleading arrows"],
      confidence: 0.78,
    };
  }

  return {
    visualType: "concept",
    primarySubject: input.slideTitle,
    context: "Abstract or conceptual slide; illustration may help if not misleading.",
    style: "illustration",
    mood: "educational",
    avoid: ["robots unless topic demands", "fantasy", "unrelated stock clichés", "sci-fi city"],
    confidence: 0.68,
  };
}

export async function visualIntentAgent(input: VisualIntentInput): Promise<VisualIntentOutput> {
  if (!env.OPENAI_API_KEY) return fallbackIntent(input);

  const model = createChatModel(0.15);
  const structured = model.withStructuredOutput(visualIntentSchema);

  try {
    return await structured.invoke([
      new SystemMessage(
        [
          "You are the Visual Intent Agent for presentation slides (Gamma-level quality).",
          "Return STRICT JSON matching the schema only.",
          "Infer the best visualType and how the slide should look.",
          "Real-world / business / education → realistic photos or clean minimal scenes (NOT sci-fi).",
          "Technical topics → diagrams, clean UI, structured visuals (avoid fake dashboards).",
          "Data slides → visualType data (charts beat photos).",
          "Avoid misleading visuals: penalize generic unrelated stock, fantasy, robots unless explicitly required.",
          "primarySubject: one clear focal subject (short).",
          "context: 1–2 sentences on setting and intent.",
          "avoid: concrete misleading tropes to filter later.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `slideTitle: ${input.slideTitle}`,
          `bullets: ${JSON.stringify(input.bullets ?? [])}`,
          input.slideType ? `slideType: ${input.slideType}` : "",
          input.presentationTopic ? `presentationTopic: ${input.presentationTopic}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      ),
    ]);
  } catch {
    return fallbackIntent(input);
  }
}
