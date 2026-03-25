import { ChatOpenAI } from "@langchain/openai";
import { env } from "../config/env";

function isFixedTemperatureModel(model: string): boolean {
  return /^gpt-5(?:$|-)/i.test(model.trim());
}

export function createChatModel(temperature: number): ChatOpenAI {
  const model = env.OPENAI_CHAT_MODEL;
  const base = {
    model,
    apiKey: env.OPENAI_API_KEY,
  };
  if (isFixedTemperatureModel(model)) {
    return new ChatOpenAI(base);
  }
  return new ChatOpenAI({ ...base, temperature });
}

