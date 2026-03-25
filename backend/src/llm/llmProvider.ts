import { z } from "zod";

export type LLMChatMessage = {
  role: "system" | "user";
  content: string;
};

export interface LLMProvider {
  /**
   * Generates a completion that MUST be valid JSON that satisfies the provided Zod schema.
   */
  generateJson<T>(args: {
    model: string;
    messages: LLMChatMessage[];
    schema: z.ZodType<T>;
    /**
     * Optional additional guardrails appended to the prompt.
     */
    responseGuidance?: string;
    /**
     * If true, provider may use structured outputs if supported by API.
     */
    preferStructuredOutput?: boolean;
  }): Promise<T>;
}

