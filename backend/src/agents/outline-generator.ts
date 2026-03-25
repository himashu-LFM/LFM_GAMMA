import type { GeneratePresentationInput, OutlineOutput } from "../types/ai";
import { z } from "zod";
import type { LLMProvider } from "../llm/llmProvider";
import { env } from "../config/env";

export class OutlineGenerator {
  constructor(private readonly llm?: LLMProvider, private readonly model: string = env.OPENAI_CHAT_MODEL) {}

  async generate(input: GeneratePresentationInput): Promise<OutlineOutput> {
    const schema = outlineOutputSchema(input.slideCountTarget ?? 8);

    if (!this.llm) {
      // Deterministic fallback for local dev without OpenAI.
      const slideCount = input.slideCountTarget ?? 8;
      const sections = [
        { sectionTitle: "Introduction", purpose: "Set context and why it matters", slideCount: 2 },
        {
          sectionTitle: "Core Concepts",
          purpose: "Explain key ideas and examples",
          slideCount: Math.max(3, slideCount - 4),
        },
        { sectionTitle: "Conclusion", purpose: "Summarize and define next actions", slideCount: 2 },
      ];

      const slidePlan = Array.from({ length: slideCount }).map((_, idx) => {
        const slideNumber = idx + 1;
        const sectionTitle =
          slideNumber <= 2 ? "Introduction" : slideNumber >= slideCount - 1 ? "Conclusion" : "Core Concepts";

        return {
          slideNumber,
          sectionTitle,
          slideTitle: `${input.prompt} - Slide ${slideNumber}`,
          intent:
            slideNumber === 1
              ? "Create title and objective"
              : slideNumber === slideCount
                ? "Close with action items"
                : "Explain the topic clearly with practical framing",
        };
      });

      return {
        title: input.prompt,
        objective: `Help the audience understand ${input.prompt} with clear actions.`,
        sections,
        slidePlan,
      };
    }

    const result = await this.llm.generateJson({
      model: this.model,
      messages: [
        {
          role: "system",
          content: [
            "You are a principal-level presentation strategist. You design outlines for executive-ready decks (clarity, narrative arc, zero filler).",
            "Output strictly valid JSON matching the schema. No markdown, no commentary outside JSON.",
            "",
            "Narrative rules:",
            "- Build a clear arc: hook / stakes → context → core ideas (2–4 sections) → implications → decisions or next moves.",
            "- title: one memorable deck title (not the raw prompt pasted).",
            "- objective: one sentence on what the audience should believe, feel, or do when the deck ends.",
            "- sections[]: 2–5 sections; each has sectionTitle, purpose (why this block exists), slideCount. Sum of slideCount MUST equal the target slide count.",
            "- slidePlan: exactly N entries (N = target count). slideNumber 1..N.",
            "- slideTitle: outcome-oriented (what this slide proves or decides), not 'Introduction' or 'Part 2'. Avoid repeating the same words across slides.",
            "- intent: one concrete line: what the speaker must land (fact, contrast, recommendation, risk) — not generic like 'explain the topic'.",
            "",
            "Avoid: vague section names only ('Introduction', 'Conclusion') unless the first/last slide truly needs them; prefer specific chapter titles.",
          ].join("\n"),
        },
        {
          role: "user",
          content: [
            `Create a slide-by-slide outline for this presentation.`,
            `Topic / prompt: ${input.prompt}`,
            `Audience: ${input.audience ?? "business / general professional"}`,
            `Tone: ${input.tone ?? "confident, precise, professional"}`,
            `Target slide count (strict): ${input.slideCountTarget ?? 8}`,
            `Language: ${input.language ?? "en"}`,
            `You MUST return exactly ${input.slideCountTarget ?? 8} slides in slidePlan.`,
          ].join("\n"),
        },
      ],
      schema,
      responseGuidance:
        "Validate: sections[].slideCount sums to target. Every slidePlan.sectionTitle must match one sections[].sectionTitle. Titles must not duplicate phrasing across slides.",
    });

    return result;
  }
}

function outlineOutputSchema(expectedSlideCount: number) {
  return z.object({
    title: z.string().min(1),
    objective: z.string().min(1),
    sections: z
      .array(
        z.object({
          sectionTitle: z.string().min(1),
          purpose: z.string().min(1),
          slideCount: z.number().int().min(1),
        }),
      )
      .min(2),
    slidePlan: z
      .array(
        z.object({
          slideNumber: z.number().int().min(1),
          sectionTitle: z.string().min(1),
          slideTitle: z.string().min(1),
          intent: z.string().min(1),
        }),
      )
      .length(expectedSlideCount),
  });
}
