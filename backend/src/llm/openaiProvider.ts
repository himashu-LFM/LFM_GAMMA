import { z } from "zod";
import OpenAI from "openai";
import { env } from "../config/env";
import type { LLMProvider, LLMChatMessage } from "./llmProvider";

export class OpenAIProvider implements LLMProvider {
  private client: OpenAI;

  constructor() {
    if (!env.OPENAI_API_KEY) {
      throw new Error("OPENAI_API_KEY is missing in environment variables.");
    }
    this.client = new OpenAI({ apiKey: env.OPENAI_API_KEY });
  }

  async generateJson<T>(args: {
    model: string;
    messages: LLMChatMessage[];
    schema: z.ZodType<T>;
    responseGuidance?: string;
    preferStructuredOutput?: boolean;
  }): Promise<T> {
    const system = args.messages.find((m) => m.role === "system")?.content;
    const user = args.messages
      .filter((m) => m.role === "user")
      .map((m) => m.content)
      .join("\n\n");

    const schemaText = args.schema instanceof Object && "describe" in args.schema ? args.schema.toString() : "";

    const guidance = [
      "Return ONLY valid JSON.",
      "Do not wrap in markdown.",
      "The JSON MUST satisfy the required fields and types.",
      args.responseGuidance ? `Extra guidance: ${args.responseGuidance}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const prompt = [
      system ? `System context:\n${system}\n` : "",
      `User request:\n${user}\n`,
      `JSON schema (informational):\n${schemaText}\n`,
      guidance,
    ].join("\n");

    // MVP: we rely on "Return ONLY JSON" + Zod validation.
    // Structured response formats can be added later once models are pinned.
    const completion = await this.client.chat.completions.create({
      model: args.model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.2,
    });

    const text = completion.choices[0]?.message?.content?.trim() ?? "";
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // If the model returns extra text, attempt a best-effort extraction.
      const match = text.match(/\{[\s\S]*\}/);
      if (!match) throw new Error("LLM did not return valid JSON.");
      parsed = JSON.parse(match[0]);
    }

    return args.schema.parse(parsed);
  }
}

