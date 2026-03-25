import OpenAI from "openai";
import { env } from "../config/env";

export type ImageGeneratorOutput = {
  imageUrl: string;
  promptUsed: string;
};

export type ImageOption = {
  imageUrl: string;
  source: "search" | "generate";
  promptUsed: string;
};

function hashSeed(input: string): string {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (Math.imul(31, h) + input.charCodeAt(i)) | 0;
  return Math.abs(h).toString(16);
}

function picsumFallback(prompt: string): ImageGeneratorOutput {
  const seed = hashSeed(prompt).slice(0, 12);
  return {
    imageUrl: `https://picsum.photos/seed/${seed}/1280/720`,
    promptUsed: prompt,
  };
}

function picsumSearchOptions(query: string, count: number): ImageOption[] {
  return Array.from({ length: Math.max(1, count) }).map((_, i) => {
    const seed = hashSeed(`${query}-${i + 1}`).slice(0, 14);
    return {
      imageUrl: `https://picsum.photos/seed/${seed}/1280/720`,
      source: "search" as const,
      promptUsed: `stock-search:${query}`,
    };
  });
}

export async function imageGenerator(promptUsed: string): Promise<ImageGeneratorOutput> {
  if (!env.OPENAI_API_KEY) return picsumFallback(promptUsed);
  try {
    const client = new OpenAI({ apiKey: env.OPENAI_API_KEY });
    const response = await client.images.generate({
      model: "dall-e-3",
      prompt: promptUsed,
      size: "1792x1024",
      quality: "standard",
      n: 1,
    });
    const imageUrl = response.data?.[0]?.url;
    if (!imageUrl) return picsumFallback(promptUsed);
    return { imageUrl, promptUsed };
  } catch {
    return picsumFallback(promptUsed);
  }
}

export async function imageGeneratorOptions(input: {
  action: "generate" | "search";
  finalPrompt: string;
  searchQuery: string;
  optionCount?: number;
}): Promise<ImageOption[]> {
  const optionCount = Math.max(2, Math.min(3, input.optionCount ?? 3));

  if (input.action === "search") {
    return picsumSearchOptions(input.searchQuery, optionCount);
  }

  // generate: prefer one high-quality generated + stock alternates as safe backups
  const generated = await imageGenerator(input.finalPrompt);
  const options: ImageOption[] = [
    { imageUrl: generated.imageUrl, promptUsed: generated.promptUsed, source: "generate" },
  ];
  const extras = picsumSearchOptions(`${input.searchQuery} alt`, optionCount - 1);
  return [...options, ...extras].slice(0, optionCount);
}

