import path from "node:path";
import fs from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import OpenAI from "openai";
import PptxGenJS from "pptxgenjs";
import { FileType, JobStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { resolveGammaPresetForExport } from "../lib/gamma-export-preset";
import { renderGammaDeckSlideToPptx } from "./gamma-export-pptx";
import { resolveGammaExportTheme } from "../lib/gamma-deck-theme";
import { mergePresentationTemplateTheme } from "../lib/presentation-theme";

const exportsDir = path.resolve(process.cwd(), "exports");
const imagesDir = path.resolve(exportsDir, "images");
const openai = env.OPENAI_API_KEY ? new OpenAI({ apiKey: env.OPENAI_API_KEY }) : null;

async function fetchWithTimeout(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = env.EXPORT_FETCH_TIMEOUT_MS, ...rest } = init;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...rest, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise
      .then((v) => {
        clearTimeout(t);
        resolve(v);
      })
      .catch((e) => {
        clearTimeout(t);
        reject(e);
      });
  });
}

function normalizeHexColor(input: string | undefined, fallback: string): string {
  const raw = (input ?? fallback).replace("#", "").trim();
  if (raw.length === 3) {
    // e.g. ABC -> AABBCC
    return raw
      .split("")
      .map((c) => c + c)
      .join("")
      .toUpperCase();
  }
  return raw.padStart(6, "0").slice(0, 6).toUpperCase();
}

/**
 * PPTX slide images: Picsum (seeded by query) only — no Unsplash.
 * Optional: EXPORT_USE_OPENAI_IMAGES=1 to fall back to OpenAI if Picsum fails (slow).
 */
async function downloadImageToPath(query: string, outPath: string): Promise<void> {
  const tryPicsumSeeded = async (): Promise<Buffer> => {
    const seed = createHash("md5").update(query).digest("hex").slice(0, 12);
    const url = `https://picsum.photos/seed/${encodeURIComponent(seed)}/1200/800`;
    const res = await fetchWithTimeout(url, { redirect: "follow" });
    if (!res.ok) throw new Error(`Picsum failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  };

  const tryOpenAIGenerate = async (): Promise<Buffer> => {
    if (!openai) throw new Error("OPENAI_API_KEY missing");
    let model = (env.EXPORT_OPENAI_IMAGE_MODEL || "dall-e-3").trim();
    if (model === "gpt-image-1") {
      // Temporarily disabled for cost reasons.
      console.warn('[PPT Export] gpt-image-1 is disabled; falling back to "dall-e-3".');
      model = "dall-e-3";
    }

    const prompt = [
      `Create a photorealistic presentation image for this slide topic: "${query}".`,
      "Landscape (16:9). No text. No logos. Clean background with subtle depth of field.",
    ].join(" ");

    // Use the standard OpenAI images.generate shape (dall-e-3 compatible).
    const requestPayload: Record<string, unknown> = {
      model,
      prompt,
      size: "1792x1024",
      quality: "hd",
      response_format: "b64_json",
    };

    const result = await withTimeout(
      openai.images.generate(requestPayload as never),
      env.EXPORT_OPENAI_IMAGE_TIMEOUT_MS,
      "OpenAI images.generate",
    );

    const b64 = result?.data?.[0]?.b64_json;
    if (b64) return Buffer.from(b64, "base64");

    // Some models/configurations return URL instead of b64.
    const url = result?.data?.[0]?.url;
    if (url) {
      const res = await fetchWithTimeout(url, { redirect: "follow", timeoutMs: env.EXPORT_OPENAI_IMAGE_TIMEOUT_MS });
      if (!res.ok) throw new Error(`OpenAI image URL fetch failed (${res.status})`);
      return Buffer.from(await res.arrayBuffer());
    }

    throw new Error("OpenAI image response missing b64_json/url");
  };

  let buf: Buffer;
  try {
    buf = await tryPicsumSeeded();
  } catch (e) {
    const allowOpenAi = env.EXPORT_USE_OPENAI_IMAGES && !env.EXPORT_FAST_IMAGES;
    if (allowOpenAi) {
      buf = await tryOpenAIGenerate();
    } else {
      throw e;
    }
  }

  if (!buf || buf.length === 0) {
    buf = await tryPicsumSeeded();
  }

  await fs.writeFile(outPath, buf);
}

export async function createExportJob(presentationId: string) {
  return prisma.job.create({
    data: {
      presentationId,
      jobType: "export",
      status: JobStatus.QUEUED,
    },
  });
}

export async function runPresentationExport(presentationId: string, exportJobId: string): Promise<void> {
  const started = Date.now();
  console.log(`[PPT Export] start presentationId=${presentationId} jobId=${exportJobId}`);

  await prisma.job.update({
    where: { id: exportJobId },
    data: { status: JobStatus.PROCESSING, startedAt: new Date() },
  });

  const presentation = await prisma.presentation.findUnique({
    where: { id: presentationId },
    include: {
      slides: {
        orderBy: { order: "asc" },
      },
      template: true,
    },
  });

  if (!presentation) {
    throw new Error(`Presentation not found: ${presentationId}`);
  }

  console.log(
    `[PPT Export] loaded presentation "${presentation.title}" slideCount=${presentation.slides.length} fastImages=${env.EXPORT_FAST_IMAGES} useOpenAiImages=${env.EXPORT_USE_OPENAI_IMAGES} openAiModel=${env.EXPORT_OPENAI_IMAGE_MODEL}`,
  );

  await fs.mkdir(exportsDir, { recursive: true });
  await fs.mkdir(imagesDir, { recursive: true });

  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "AI PPT Generator";
  pptx.subject = presentation.prompt;
  pptx.title = presentation.title;

  const { theme: mergedTheme, templateName: resolvedTemplateName } = mergePresentationTemplateTheme(presentation);
  const theme = mergedTheme as {
    card?: { radius?: number };
    title?: { fontSize?: number };
    body?: { fontSize?: number };
  };
  const cardRadius = typeof theme.card?.radius === "number" ? Math.max(0, Math.min(1, theme.card.radius)) : 0.4;
  const baseTitleSize = typeof theme.title?.fontSize === "number" ? theme.title.fontSize : 26;
  const baseBodySize = typeof theme.body?.fontSize === "number" ? theme.body.fontSize : 18;

  /** Match `LfAiApp` `gammaEditorTheme` — gammaDefault (or no template) = deck preview; other templates = full theme. */
  const gammaEx = resolveGammaExportTheme(mergedTheme as Record<string, unknown>, { templateName: resolvedTemplateName });
  const bgHex = gammaEx.pageBg;
  const cardFillHex = gammaEx.cardFillHex;
  const titleHex = gammaEx.titleHex;
  const bodyHex = gammaEx.bodyHex;
  const accentHex = gammaEx.accentHex;
  const bulletHex = gammaEx.bulletHex;
  const visualColHex = gammaEx.visualColHex;
  const gammaFonts = gammaEx.fonts;

  const imageCache = new Map<string, string>();

  function localExportsPathFromUrlOrPath(value: string): string | null {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("/local-exports/")) {
      return path.join(exportsDir, trimmed.replace(/^\/local-exports\//, ""));
    }
    const marker = "/local-exports/";
    const idx = trimmed.indexOf(marker);
    if (idx >= 0) {
      const rel = trimmed.slice(idx + marker.length);
      return path.join(exportsDir, rel);
    }
    return null;
  }

  async function downloadImageFromUrlToPath(url: string, outPath: string): Promise<void> {
    const res = await fetchWithTimeout(url, { redirect: "follow" });
    if (!res.ok) throw new Error(`image url failed (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf || buf.length < 100) throw new Error("image url returned empty payload");
    await fs.writeFile(outPath, buf);
  }

  async function getImagePathForQuery(queryOrUrl: string): Promise<string | null> {
    const trimmed = queryOrUrl.trim();
    if (!trimmed) return null;
    const cached = imageCache.get(trimmed);
    if (cached) return cached;

    const localPath = localExportsPathFromUrlOrPath(trimmed);
    if (localPath) {
      try {
        await fs.access(localPath);
        imageCache.set(trimmed, localPath);
        return localPath;
      } catch {
        // continue with fallback resolution
      }
    }

    const fileName = `img-${randomUUID()}-${trimmed.replace(/[^a-zA-Z0-9]+/g, "-").slice(0, 30)}.jpg`;
    const outPath = path.join(imagesDir, fileName);
    try {
      if (/^https?:\/\//i.test(trimmed)) {
        await downloadImageFromUrlToPath(trimmed, outPath);
      } else {
        await downloadImageToPath(trimmed, outPath);
      }
      imageCache.set(trimmed, outPath);
      return outPath;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[PPT Export] Image fetch failed. source="${trimmed}" msg="${msg}"`);
      return null;
    }
  }

  const slideW = 13.333;
  const slideH = 7.5;

  let slideIdx = 0;
  for (const slideData of presentation.slides) {
    slideIdx += 1;
    console.log(`[PPT Export] building slide ${slideIdx}/${presentation.slides.length} order=${slideData.order}`);
    const slide = pptx.addSlide();

    // Slide background
    slide.addShape("rect", {
      x: 0,
      y: 0,
      w: slideW,
      h: slideH,
      fill: { color: bgHex, transparency: 0 },
      line: { color: bgHex, transparency: 100, width: 0 },
    });

    const content = slideData.content as {
      bullets?: string[];
      keyMessage?: string;
      speakerNotes?: string;
      references?: string[];
      layoutType?: string;
      slideType?: string;
      subtitle?: string;
      highlight?: string;
      gammaStyle?: { layoutPreset?: string; cardColor?: string };
      generatedImageUrl?: string;
    };
    const items = Array.isArray(content.bullets) ? content.bullets.slice(0, 6) : [];
    const fonts = gammaFonts;

    const visualPlan = (content as { visualPlan?: unknown }).visualPlan as
      | {
          elements?: Array<{
            kind: "title" | "bullets" | "keyMessage" | "image";
            x: number;
            y: number;
            w: number;
            h: number;
            imageQueryIndex?: number;
            style?: { fontSize?: number; fontFace?: string; color?: string; bold?: boolean };
          }>;
        }
      | undefined;

    const layoutType = content.layoutType ?? "title_bullets";
    const titleSize = layoutType === "two_column" ? baseTitleSize + 4 : baseTitleSize;
    const bodySize = baseBodySize;

    const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
    const toPptHex = (hex: string | undefined, fallback: string) => normalizeHexColor(hex, fallback);

    let usedVisualPlan = false;

    if (env.USE_VISUAL_PLAN_EXPORT && visualPlan?.elements && visualPlan.elements.length >= 3) {
      usedVisualPlan = true;
      for (const el of visualPlan.elements) {
        const x = clamp(el.x, 0, slideW);
        const y = clamp(el.y, 0, slideH);
        const w = clamp(el.w, 0.2, slideW);
        const h = clamp(el.h, 0.2, slideH);
        const style = el.style ?? {};

        if (el.kind === "image") {
          const refs = Array.isArray(content.references) ? content.references : [];
          const qIndex = el.imageQueryIndex ?? 0;
          const query =
            (typeof content.generatedImageUrl === "string" && content.generatedImageUrl.trim()) ||
            refs[qIndex] ||
            refs[0] ||
            slideData.title;
          const imagePath = await getImagePathForQuery(query).catch(() => null);

          slide.addShape("roundRect", {
            x,
            y,
            w,
            h,
            rectRadius: 0.15,
            fill: { color: bgHex, transparency: 12 },
            line: { color: bgHex, transparency: 100, width: 0 },
          });

          if (imagePath) {
            slide.addImage({
              path: imagePath,
              x,
              y,
              w,
              h,
              sizing: { type: "cover", w, h },
            });
          }
        }

        if (el.kind === "title") {
          slide.addText(slideData.title, {
            x,
            y,
            w,
            h,
            fontSize: typeof style.fontSize === "number" ? style.fontSize : titleSize,
            fontFace: style.fontFace ?? fonts.heading,
            bold: style.bold ?? true,
            color: toPptHex(style.color, titleHex),
          });
        }

        if (el.kind === "bullets") {
          slide.addText(
            items.map((line) => ({ text: line, options: { bullet: { indent: 18 } } })),
            {
              x,
              y,
              w,
              h,
              fontSize: typeof style.fontSize === "number" ? style.fontSize : bodySize,
              fontFace: style.fontFace ?? fonts.body,
              color: toPptHex(style.color, bodyHex),
            },
          );
        }

        if (el.kind === "keyMessage") {
          const accent = toPptHex(style.color, titleHex);
          const fontSize = typeof style.fontSize === "number" ? style.fontSize : 10;
          slide.addShape("roundRect", {
            x,
            y,
            w,
            h,
            rectRadius: 0.08,
            fill: { color: accent, transparency: 0 },
            line: { color: accent, transparency: 100, width: 0 },
          });
          slide.addText(content.keyMessage ?? "", {
            x: x + 0.12,
            y: y + 0.05,
            w: Math.max(0.2, w - 0.22),
            h: Math.max(0.2, h - 0.1),
            fontSize,
            fontFace: style.fontFace ?? fonts.body,
            bold: style.bold ?? true,
            color: "FFFFFF",
          });
        }
      }
    }

    if (!usedVisualPlan) {
      const preset = resolveGammaPresetForExport(content);
      await renderGammaDeckSlideToPptx({
        slide: slide as never,
        slideW,
        slideH,
        title: slideData.title,
        content,
        preset,
        titleHex,
        bodyHex,
        cardFillHex,
        bgHex,
        accentHex,
        bulletHex,
        visualColHex,
        cardRadius,
        baseTitleSize,
        baseBodySize,
        fonts,
        getImagePathForQuery,
      });
    }

    if (content.speakerNotes) slide.addNotes(content.speakerNotes);
  }

  const fileName = `${presentation.id}-${randomUUID()}.pptx`;
  const filePath = path.join(exportsDir, fileName);
  console.log(`[PPT Export] writing PPTX to disk…`);
  await pptx.writeFile({ fileName: filePath });

  const stat = await fs.stat(filePath);
  console.log(`[PPT Export] done in ${Date.now() - started}ms fileSize=${stat.size} path=${filePath}`);
  const storageKey = `local/${fileName}`;

  await prisma.$transaction([
    prisma.file.create({
      data: {
        presentationId: presentation.id,
        fileUrl: storageKey,
        fileType: FileType.PPT,
        fileSize: Math.round(stat.size),
      },
    }),
    prisma.job.update({
      where: { id: exportJobId },
      data: {
        status: JobStatus.COMPLETED,
        completedAt: new Date(),
        resultJson: { storageKey, fileName, fileSize: stat.size },
      },
    }),
  ]);
}
