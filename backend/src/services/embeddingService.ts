import { createHash } from "node:crypto";
import OpenAI from "openai";
import { env } from "../config/env";

const EMBEDDING_MODEL = process.env.OPENAI_EMBEDDING_MODEL ?? "text-embedding-3-small";
const CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_BATCH = 64;

const client = env.OPENAI_API_KEY ? new OpenAI({ apiKey: env.OPENAI_API_KEY }) : null;

/** text hash -> cached vector */
const embeddingCache = new Map<string, { expires: number; vector: number[] }>();

function cacheKey(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function normalize(vec: number[]): number[] {
  const n = Math.sqrt(vec.reduce((s, x) => s + x * x, 0));
  if (n === 0) return vec;
  return vec.map((x) => x / n);
}

/**
 * Cosine similarity for L2-normalized vectors equals dot product.
 * For arbitrary vectors: dot(a,b) / (|a||b|).
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  if (denom === 0) return 0;
  return Math.max(-1, Math.min(1, dot / denom));
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const trimmed = text.trim().slice(0, 8000) || ".";

  const ck = cacheKey(trimmed);
  const hit = embeddingCache.get(ck);
  if (hit && hit.expires > Date.now()) {
    return hit.vector;
  }

  if (!client) {
    throw new Error("OPENAI_API_KEY required for embeddings");
  }

  const res = await client.embeddings.create({
    model: EMBEDDING_MODEL,
    input: trimmed,
  });
  const vec = res.data[0]?.embedding;
  if (!vec || vec.length === 0) {
    throw new Error("Empty embedding response");
  }
  const vector = normalize(vec.map(Number));
  embeddingCache.set(ck, { expires: Date.now() + CACHE_TTL_MS, vector });
  return vector;
}

/**
 * Batch embeddings (single API call when possible) with per-text cache.
 */
export async function generateEmbeddingsBatch(texts: string[]): Promise<number[][]> {
  const trimmed = texts.map((t) => t.trim().slice(0, 8000));
  const results: number[][] = new Array(trimmed.length);
  const pending: { idx: number; text: string }[] = [];

  for (let i = 0; i < trimmed.length; i++) {
    const t = trimmed[i]!;
    const ck = cacheKey(t);
    const hit = embeddingCache.get(ck);
    if (hit && hit.expires > Date.now()) {
      results[i] = hit.vector;
    } else {
      pending.push({ idx: i, text: t });
    }
  }

  if (pending.length === 0) {
    return results as number[][];
  }

  if (!client) {
    throw new Error("OPENAI_API_KEY required for embeddings");
  }

  for (let offset = 0; offset < pending.length; offset += MAX_BATCH) {
    const chunk = pending.slice(offset, offset + MAX_BATCH);
    const inputs = chunk.map((c) => c.text || " ");
    const res = await client.embeddings.create({
      model: EMBEDDING_MODEL,
      input: inputs,
    });
    for (let j = 0; j < chunk.length; j++) {
      const emb = res.data[j]?.embedding;
      const idx = chunk[j]!.idx;
      if (!emb) {
        results[idx] = normalize(new Array(1536).fill(0));
        continue;
      }
      const vector = normalize(emb.map(Number));
      results[idx] = vector;
      embeddingCache.set(cacheKey(chunk[j]!.text), { expires: Date.now() + CACHE_TTL_MS, vector });
    }
  }

  return results as number[][];
}

export const QUALITY_ANCHOR_TEXT =
  "Professional editorial photograph or illustration, clean composition, sharp focus, balanced lighting, presentation-grade, no watermark text overlay.";
