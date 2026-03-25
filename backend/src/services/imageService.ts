import OpenAI from "openai";
import { env } from "../config/env";
import type { VisualIntentOutput } from "../agents/visualIntentAgent";

export type ImageServiceCandidate = {
  url: string;
  source: "unsplash" | "pexels" | "ai";
  query: string;
};

const FETCH_TIMEOUT_MS = 12_000;

async function fetchJson<T>(url: string, headers: Record<string, string>): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function searchUnsplash(query: string, perPage: number): Promise<string[]> {
  const key = env.UNSPLASH_ACCESS_KEY;
  if (!key) return [];
  const q = encodeURIComponent(query.slice(0, 120));
  const data = await fetchJson<{ results?: Array<{ urls?: { regular?: string } }> }>(
    `https://api.unsplash.com/search/photos?query=${q}&per_page=${perPage}&orientation=landscape`,
    { Authorization: `Client-ID ${key}` },
  );
  if (!data?.results?.length) return [];
  return data.results.map((r) => r.urls?.regular).filter((u): u is string => !!u);
}

async function searchPexels(query: string, perPage: number): Promise<string[]> {
  const key = env.PEXELS_API_KEY;
  if (!key) return [];
  const q = encodeURIComponent(query.slice(0, 120));
  const data = await fetchJson<{ photos?: Array<{ src?: { large?: string; large2x?: string } }> }>(
    `https://api.pexels.com/v1/search?query=${q}&per_page=${perPage}&orientation=landscape`,
    { Authorization: key },
  );
  if (!data?.photos?.length) return [];
  return data.photos.map((p) => p.src?.large2x ?? p.src?.large).filter((u): u is string => !!u);
}

async function generateDalleImage(prompt: string): Promise<string | null> {
  if (!env.OPENAI_API_KEY) return null;
  try {
    const client = new OpenAI({ apiKey: env.OPENAI_API_KEY });
    const response = await client.images.generate({
      model: "dall-e-3",
      prompt: prompt.slice(0, 3900),
      size: "1792x1024",
      quality: "standard",
      n: 1,
    });
    return response.data?.[0]?.url ?? null;
  } catch {
    return null;
  }
}

function dedupeByUrl(items: ImageServiceCandidate[]): ImageServiceCandidate[] {
  const seen = new Set<string>();
  const out: ImageServiceCandidate[] = [];
  for (const it of items) {
    if (seen.has(it.url)) continue;
    seen.add(it.url);
    out.push(it);
  }
  return out;
}

export type MultiSourceFetchArgs = {
  queries: string[];
  visualIntent: VisualIntentOutput;
  /** Strategy says generate (e.g. illustration/concept path). */
  forceAiFromStrategy: boolean;
  /** Final prompt for DALL·E from image prompt agent. */
  generationPrompt: string;
  maxPerQuery?: number;
};

/**
 * Step 3 — Multi-source fetch: Unsplash + Pexels + optional DALL·E.
 * Real-world / process → prioritize stock; abstract/concept → include AI when enabled.
 */
export async function fetchMultiSourceCandidates(args: MultiSourceFetchArgs): Promise<ImageServiceCandidate[]> {
  const maxPerQuery = Math.max(1, Math.min(4, args.maxPerQuery ?? 3));
  const queries = args.queries.slice(0, 5);
  if (queries.length === 0) return [];

  const stockTasks = queries.flatMap((query) => [
    searchUnsplash(query, maxPerQuery).then((urls) =>
      urls.map(
        (url): ImageServiceCandidate => ({
          url,
          source: "unsplash",
          query,
        }),
      ),
    ),
    searchPexels(query, maxPerQuery).then((urls) =>
      urls.map(
        (url): ImageServiceCandidate => ({
          url,
          source: "pexels",
          query,
        }),
      ),
    ),
  ]);

  const stockNested = await Promise.all(stockTasks);
  let candidates = dedupeByUrl(stockNested.flat());

  const vt = args.visualIntent.visualType;
  const conceptOrAbstract = vt === "abstract" || vt === "concept";

  /** DALL·E when strategy says so, or concept/abstract, or no stock results (API keys missing). */
  const allowDalle =
    args.generationPrompt.length > 12 &&
    !!env.OPENAI_API_KEY &&
    (args.forceAiFromStrategy || conceptOrAbstract || candidates.length < 1);

  if (allowDalle) {
    const primary = await generateDalleImage(args.generationPrompt);
    if (primary) {
      candidates.push({
        url: primary,
        source: "ai",
        query: args.generationPrompt.slice(0, 160),
      });
    }
    if (conceptOrAbstract && env.OPENAI_API_KEY) {
      const alt = await generateDalleImage(
        `${args.generationPrompt} Variation: different composition, same subject matter, presentation-grade, no text in image.`,
      );
      if (alt) {
        candidates.push({ url: alt, source: "ai", query: "variation" });
      }
    }
  }

  return dedupeByUrl(candidates);
}
