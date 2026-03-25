import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { env } from "../config/env";
import { resolveGammaPresetForExport, type GammaExportPreset } from "../lib/gamma-export-preset";

const FETCH_TIMEOUT_MS = 25_000;
const PROCESSED_DIR = path.resolve(process.cwd(), "exports", "processed-images");

export type ProcessedImageLayout = {
  croppedUrl: string;
  aspectRatio: "16:9" | "4:3" | "1:1";
  position: "right" | "left" | "background";
  originalUrl: string;
};

function publicUrlForFile(relativeFromExports: string): string {
  const base = env.API_BASE_URL.replace(/\/$/, "");
  return `${base}/local-exports/${relativeFromExports}`;
}

function resolveCropSpec(preset: GammaExportPreset, fullBleed: boolean): {
  width: number;
  height: number;
  position: ProcessedImageLayout["position"];
  aspectRatio: ProcessedImageLayout["aspectRatio"];
} {
  if (preset === "three_cards") {
    return { width: 640, height: 640, position: "left", aspectRatio: "1:1" };
  }
  if (preset === "hero_split" || preset === "two_column") {
    return { width: 1280, height: 720, position: "right", aspectRatio: "16:9" };
  }
  if (fullBleed || preset === "section_only") {
    return { width: 1920, height: 1080, position: "background", aspectRatio: "16:9" };
  }
  if (preset === "stats_split") {
    return { width: 1200, height: 675, position: "left", aspectRatio: "16:9" };
  }
  return { width: 1280, height: 720, position: "left", aspectRatio: "16:9" };
}

async function fetchImageBuffer(url: string): Promise<Buffer | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: "follow" });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100) return null;
    return buf;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/**
 * Center-crop + resize for deck layout (16:9, 4:3, or square). Writes under exports/processed-images/.
 */
export async function processImageForLayout(args: {
  sourceUrl: string;
  content: { gammaStyle?: { layoutPreset?: string; fullBleed?: boolean }; layoutType?: string; bullets?: unknown; slideType?: string };
}): Promise<ProcessedImageLayout> {
  const preset = resolveGammaPresetForExport(args.content as Parameters<typeof resolveGammaPresetForExport>[0]);
  const fullBleed = Boolean(args.content.gammaStyle?.fullBleed);
  const spec = resolveCropSpec(preset, fullBleed);

  const buf = await fetchImageBuffer(args.sourceUrl);
  if (!buf) {
    return {
      originalUrl: args.sourceUrl,
      croppedUrl: args.sourceUrl,
      aspectRatio: spec.aspectRatio,
      position: spec.position,
    };
  }

  await fs.mkdir(PROCESSED_DIR, { recursive: true });
  const fileName = `${randomUUID()}.webp`;

  try {
    const outBuf = await sharp(buf)
      .rotate()
      .resize(spec.width, spec.height, { fit: "cover", position: "centre" })
      .webp({ quality: 88 })
      .toBuffer();

    const rel = `processed-images/${fileName}`;
    await fs.writeFile(path.join(PROCESSED_DIR, fileName), outBuf);

    return {
      originalUrl: args.sourceUrl,
      croppedUrl: publicUrlForFile(rel),
      aspectRatio: spec.aspectRatio,
      position: spec.position,
    };
  } catch (e) {
    console.warn("[imageProcessingService] sharp failed, falling back to original URL:", e);
    return {
      originalUrl: args.sourceUrl,
      croppedUrl: args.sourceUrl,
      aspectRatio: spec.aspectRatio,
      position: spec.position,
    };
  }
}
