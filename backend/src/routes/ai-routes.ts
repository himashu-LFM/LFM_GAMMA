import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { JobStatus, PresentationStatus } from "@prisma/client";
import { editSlideViaAgents } from "../services/ai-edit-slide.service";
import { prisma } from "../lib/prisma";
import { aiGeneratePresentationQueue } from "../queue/queues";
import { aiGeneratePresentationJobPayloadSchema } from "../queue/job-types";
import { suggestionAgent } from "../agents/suggestionAgent";
import { chartAgent } from "../agents/chartAgent";
import { themeSuggestionAgent } from "../agents/theme-suggestion-agent";
import { runGammaFullPresentationGenerationStreaming } from "../services/ai-full-presentation-generation.service";
import { runAdvancedImagePipeline } from "../services/advanced-image-pipeline.service";
import { titleAgent } from "../agents/titleAgent";
import { extractTextFromUploadedFile } from "../services/file-content-extract.service";
import { extractChartInputFromFile } from "../services/chart-input-extract.service";

const aiEditSlideBodySchema = z.object({
  slideId: z.string().min(1),
  action: z.enum([
    "improve",
    "grammar",
    "longer",
    "shorter",
    "simplify",
    "visual",
    "image",
    "layout",
    "custom",
  ]),
  userPrompt: z.string().min(1).optional(),
  /** Stringified JSON of the current slide content (bullets/keyMessage/notes/references/etc). */
  currentContent: z.string().min(2),
});

const aiGeneratePresentationBodySchema = z.object({
  userId: z.string().min(1),
  topic: z.string().min(1),
  tone: z.enum(["professional", "casual", "educational"]).optional(),
  slideCount: z.number().int().min(3).max(30).optional(),
  templateKey: z.string().optional(),
});

const aiSuggestionsBodySchema = z.object({
  slideContent: z.object({
    title: z.string().min(1),
    bullets: z.array(z.string().min(1)).default([]),
  }),
});

const aiGenerateChartBodySchema = z.object({
  slideId: z.string().min(1).optional(),
  slideContent: z.string().min(1),
});

const userChartsQuerySchema = z.object({
  userId: z.string().min(1),
});

const aiGenerateImageBodySchema = z.object({
  slideId: z.string().min(1),
  slideTitle: z.string().min(1),
  slideContent: z.string().min(1),
  bullets: z.array(z.string()).optional(),
  style: z.enum(["realistic", "photo", "illustration", "minimal"]).optional(),
});

const aiThemeSuggestionBodySchema = z.object({
  presentationTitle: z.string().min(1),
  topic: z.string().min(1),
});

const aiGenerateStreamQuerySchema = z.object({
  userId: z.string().min(1),
  topic: z.string().min(1),
  tone: z.enum(["professional", "casual", "educational"]).optional(),
  slideCount: z.coerce.number().int().min(3).max(30).optional(),
  templateKey: z.string().optional(),
});

const aiRewriteTitleBodySchema = z.object({
  title: z.string().min(1),
  context: z.string().optional(),
  tone: z.enum(["professional", "storytelling", "educational", "persuasive"]).optional(),
});

const aiGenerateImageAdvancedBodySchema = z.object({
  slideId: z.string().min(1),
  slideContent: z.string().optional(),
  persist: z.boolean().optional(),
  /** Default true — deck-wide style embedding filter. */
  enforceStyleConsistency: z.boolean().optional(),
  /** Default true — server-side crop/WebP. */
  processImages: z.boolean().optional(),
});

const aiImageSelectionFeedbackSchema = z.object({
  slideId: z.string().min(1),
  selectedUrl: z.string().url(),
  rankScore: z.number().optional(),
});

export async function aiRoutes(app: FastifyInstance) {
  app.post("/ai/extract-source-file", async (request, reply) => {
    try {
      const file = await request.file();
      if (!file) {
        reply.code(400);
        return { errorCode: "MISSING_FILE", message: "Upload a file." };
      }
      const buffer = await file.toBuffer();
      const { extractedText, fileType } = await extractTextFromUploadedFile({
        filename: file.filename,
        mimeType: file.mimetype,
        buffer,
      });
      if (!extractedText.trim()) {
        reply.code(422);
        return { errorCode: "EMPTY_EXTRACT", message: "Could not extract readable text from this file." };
      }
      return {
        success: true,
        fileName: file.filename,
        fileType,
        extractedText: extractedText.slice(0, 12000),
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(422);
      return { success: false, errorCode: "FILE_EXTRACT_FAILED", message: msg };
    }
  });

  app.post("/ai/edit-slide", async (request, reply) => {
    const body = aiEditSlideBodySchema.parse(request.body ?? {});
    try {
      const result = await editSlideViaAgents({
        slideId: body.slideId,
        action: body.action,
        userPrompt: body.userPrompt,
        currentContent: body.currentContent,
      });
      reply.code(200);
      return result;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { errorCode: "AI_EDIT_FAILED", message: msg };
    }
  });

  /**
   * Agentic full presentation generation (Outline → Slides → Enhance → Layout → Optional Image).
   * Queue-based; returns `jobId` for polling `GET /jobs/:jobId`.
   */
  app.post("/ai/generate-presentation", async (request, reply) => {
    const body = aiGeneratePresentationBodySchema.parse(request.body ?? {});
    const slideCountTarget = body.slideCount ?? 10;
    const templateKey = body.templateKey ?? "gammaDefault";

    const title = body.topic.trim().slice(0, 120);
    const prompt = body.topic.trim();

    try {
      const presentation = await prisma.presentation.create({
        data: {
          userId: body.userId,
          templateKey,
          title,
          prompt,
          status: PresentationStatus.PROCESSING,
        },
      });

      const job = await prisma.job.create({
        data: {
          presentationId: presentation.id,
          jobType: "ai-generate-presentation",
          status: JobStatus.QUEUED,
        },
      });

      const payload = aiGeneratePresentationJobPayloadSchema.parse({
        presentationId: presentation.id,
        slideCountTarget,
        topic: prompt,
        tone: body.tone,
        templateKey,
      });

      await aiGeneratePresentationQueue.add(
        "generate-ai-presentation" as any,
        payload,
        { jobId: job.id, attempts: 3 },
      );

      reply.code(202);
      return { jobId: job.id };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      request.log.error({ err: msg }, "Failed to create ai-generate job");
      reply.code(500);
      return { errorCode: "AI_GENERATE_FAILED", message: msg };
    }
  });

  app.post("/ai/suggestions", async (request, reply) => {
    const body = aiSuggestionsBodySchema.parse(request.body ?? {});
    try {
      const data = await suggestionAgent({ slideContent: body.slideContent });
      return { success: true, data };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { success: false, errorCode: "AI_SUGGESTIONS_FAILED", message: msg };
    }
  });

  app.post("/ai/generate-chart", async (request, reply) => {
    const body = aiGenerateChartBodySchema.parse(request.body ?? {});
    try {
      const data = await chartAgent(body.slideContent);

      if (body.slideId) {
        const slide = await prisma.slide.findUnique({ where: { id: body.slideId } });
        if (slide) {
          const current = (slide.content as Record<string, unknown>) ?? {};
          await prisma.slide.update({
            where: { id: body.slideId },
            data: {
              content: ({ ...current, chart: data } as object),
            },
          });
        }
      }

      return { success: true, data };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(422);
      return { success: false, errorCode: "AI_CHART_FAILED", message: msg };
    }
  });

  app.post("/ai/charts/generate", async (request, reply) => {
    try {
      const parts = await request.parts();
      let userId = "";
      let prompt = "";
      let upload:
        | {
            filename: string;
            mimetype: string;
            buffer: Buffer;
          }
        | null = null;

      for await (const part of parts) {
        if (part.type === "field") {
          if (part.fieldname === "userId") userId = String(part.value ?? "");
          if (part.fieldname === "prompt") prompt = String(part.value ?? "");
          continue;
        }
        if (part.type === "file" && part.fieldname === "file") {
          upload = {
            filename: part.filename,
            mimetype: part.mimetype,
            buffer: await part.toBuffer(),
          };
        }
      }

      if (!userId.trim()) {
        reply.code(400);
        return { success: false, errorCode: "MISSING_USER", message: "userId is required." };
      }

      let sourceText = prompt.trim();
      let sourceType: "PROMPT" | "FILE" = "PROMPT";
      let sourceName: string | undefined;
      if (upload) {
        const extracted = await extractChartInputFromFile({
          filename: upload.filename,
          mimeType: upload.mimetype,
          buffer: upload.buffer,
        });
        sourceText = [sourceText, extracted.extractedText].filter(Boolean).join("\n");
        sourceName = extracted.sourceName;
        sourceType = "FILE";
      }
      if (!sourceText.trim()) {
        reply.code(422);
        return {
          success: false,
          errorCode: "EMPTY_INPUT",
          message: "Provide prompt text or upload a readable file with numeric data.",
        };
      }

      const data = await chartAgent(sourceText);
      const created = await prisma.userChart.create({
        data: {
          userId,
          title: data.title,
          chartType: data.chartType,
          chartData: data.data as unknown as object,
          sourceType,
          sourceName,
          inputSummary: sourceText.slice(0, 600),
        },
      });

      return {
        success: true,
        chart: {
          id: created.id,
          title: created.title,
          chartType: created.chartType,
          data: data.data,
          sourceType: created.sourceType,
          sourceName: created.sourceName,
          createdAt: created.createdAt.toISOString(),
        },
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(422);
      return { success: false, errorCode: "AI_CHART_GENERATE_FAILED", message: msg };
    }
  });

  app.get("/ai/charts", async (request, reply) => {
    try {
      const query = userChartsQuerySchema.parse(request.query ?? {});
      const rows = await prisma.userChart.findMany({
        where: { userId: query.userId },
        orderBy: { createdAt: "desc" },
        take: 200,
      });
      return {
        charts: rows.map((r) => ({
          id: r.id,
          title: r.title,
          chartType: r.chartType,
          data: r.chartData,
          sourceType: r.sourceType,
          sourceName: r.sourceName,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(400);
      return { errorCode: "CHARTS_LIST_FAILED", message: msg };
    }
  });

  app.delete<{ Params: { chartId: string } }>("/ai/charts/:chartId", async (request, reply) => {
    const { chartId } = request.params;
    const query = userChartsQuerySchema.parse(request.query ?? {});
    try {
      const row = await prisma.userChart.findUnique({ where: { id: chartId } });
      if (!row) {
        reply.code(404);
        return { errorCode: "NOT_FOUND", message: "Chart not found" };
      }
      if (row.userId !== query.userId) {
        reply.code(403);
        return { errorCode: "FORBIDDEN", message: "Chart does not belong to this user" };
      }
      await prisma.userChart.delete({ where: { id: chartId } });
      return { ok: true };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { errorCode: "CHART_DELETE_FAILED", message: msg };
    }
  });

  app.post("/ai/generate-image", async (request, reply) => {
    const body = aiGenerateImageBodySchema.parse(request.body ?? {});
    try {
      const slide = await prisma.slide.findUnique({
        where: { id: body.slideId },
        include: { presentation: true },
      });
      if (!slide) {
        reply.code(404);
        return { success: false, errorCode: "NOT_FOUND", message: "Slide not found" };
      }
      const presentationTopic = slide.presentation.prompt;

      const bullets =
        Array.isArray(body.bullets) && body.bullets.length > 0
          ? body.bullets
          : body.slideContent
              .split(/\r?\n/)
              .map((x) => x.trim())
              .filter(Boolean)
              .slice(0, 8);

      const pipeline = await runAdvancedImagePipeline({
        slideId: body.slideId,
        presentationId: slide.presentationId,
        slideTitle: body.slideTitle,
        bullets,
        presentationTopic,
        persistToSlide: true,
        slideContentForLayout: slide.content as Record<string, unknown>,
      });

      if (pipeline.action === "skip") {
        return {
          success: true,
          data: {
            action: "skip" as const,
            reason: pipeline.reason ?? pipeline.strategy.reason,
            confidence: pipeline.visualIntent.confidence,
            visualIntent: pipeline.visualIntent,
            images: [] as Array<{ imageUrl: string; source: "search" | "generate"; promptUsed: string }>,
            imageUrl: null,
            promptUsed: pipeline.promptUsed,
            ranked: pipeline.ranked,
            queries: pipeline.queries,
            pipeline: pipeline.pipeline,
          },
        };
      }

      const legacyImages = pipeline.images.map((img) => ({
        imageUrl: img.croppedUrl ?? img.url,
        source: img.source === "ai" ? ("generate" as const) : ("search" as const),
        promptUsed: img.reason.slice(0, 220),
      }));

      return {
        success: true,
        data: {
          action: pipeline.strategy.action,
          reason: pipeline.strategy.reason,
          confidence: pipeline.visualIntent.confidence,
          visualIntent: pipeline.visualIntent,
          promptUsed: pipeline.promptUsed,
          images: legacyImages,
          imageUrl: legacyImages[0]?.imageUrl ?? null,
          ranked: pipeline.ranked,
          queries: pipeline.queries,
          pipeline: pipeline.pipeline,
        },
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { success: false, errorCode: "AI_IMAGE_FAILED", message: msg };
    }
  });

  /**
   * Advanced multimodal image pipeline: visual intent → query expansion → multi-source fetch → ranking → threshold filter.
   */
  app.post("/ai/generate-image-advanced", async (request, reply) => {
    const body = aiGenerateImageAdvancedBodySchema.parse(request.body ?? {});
    try {
      const slide = await prisma.slide.findUnique({
        where: { id: body.slideId },
        include: { presentation: true },
      });
      if (!slide) {
        reply.code(404);
        return { success: false, errorCode: "NOT_FOUND", message: "Slide not found" };
      }

      const raw = slide.content as { bullets?: string[] };
      let slideTitle = slide.title;
      let bullets = Array.isArray(raw.bullets) ? raw.bullets.map(String) : [];

      if (body.slideContent?.trim()) {
        const lines = body.slideContent.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
        if (lines.length) {
          slideTitle = lines[0]!;
          bullets = lines.slice(1).slice(0, 14);
        }
      }

      const pipeline = await runAdvancedImagePipeline({
        slideId: body.slideId,
        presentationId: slide.presentationId,
        slideTitle,
        bullets,
        presentationTopic: slide.presentation.prompt,
        persistToSlide: body.persist !== false,
        enforceStyleConsistency: body.enforceStyleConsistency,
        processImages: body.processImages,
        slideContentForLayout: slide.content as Record<string, unknown>,
      });

      reply.code(200);
      return {
        success: true,
        images: pipeline.images.map((img) => ({
          url: img.croppedUrl ?? img.url,
          originalUrl: img.url,
          confidence: img.confidence,
          similarity: img.similarity,
          source: img.source,
          score: img.score,
          reason: img.reason,
          aspectRatio: img.aspectRatio,
          position: img.position,
          isBestMatch: img.isBestMatch,
        })),
        styleProfile: pipeline.styleProfile,
        visualIntent: pipeline.visualIntent,
        queries: pipeline.queries,
        ranked: pipeline.ranked,
        action: pipeline.action,
        reason: pipeline.reason,
        promptUsed: pipeline.promptUsed,
        candidateCount: pipeline.candidateCount,
        pipeline: pipeline.pipeline,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { success: false, errorCode: "AI_IMAGE_ADVANCED_FAILED", message: msg };
    }
  });

  app.post("/ai/image-selection-feedback", async (request, reply) => {
    const body = aiImageSelectionFeedbackSchema.parse(request.body ?? {});
    try {
      const slide = await prisma.slide.findUnique({ where: { id: body.slideId } });
      if (!slide) {
        reply.code(404);
        return { success: false, errorCode: "NOT_FOUND", message: "Slide not found" };
      }
      const current = (slide.content as Record<string, unknown>) ?? {};
      await prisma.slide.update({
        where: { id: body.slideId },
        data: {
          content: {
            ...current,
            imageSelectionFeedback: {
              selectedUrl: body.selectedUrl,
              rankScore: body.rankScore ?? null,
              at: new Date().toISOString(),
            },
          },
        },
      });
      return { success: true };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { success: false, errorCode: "FEEDBACK_FAILED", message: msg };
    }
  });

  app.post("/ai/suggest-theme", async (request, reply) => {
    const body = aiThemeSuggestionBodySchema.parse(request.body ?? {});
    try {
      const data = await themeSuggestionAgent(body);
      return { success: true, data };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { success: false, errorCode: "AI_THEME_SUGGESTION_FAILED", message: msg };
    }
  });

  app.get("/ai/generate-stream", async (request, reply) => {
    const query = aiGenerateStreamQuerySchema.parse(request.query ?? {});
    const slideCountTarget = query.slideCount ?? 10;
    const templateKey = query.templateKey ?? "gammaDefault";

    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    let closed = false;
    request.raw.on("close", () => {
      closed = true;
    });

    const sendEvent = (event: string, data: Record<string, unknown>) => {
      if (closed) return;
      reply.raw.write(`event: ${event}\n`);
      reply.raw.write(`data: ${JSON.stringify({ event, data })}\n\n`);
    };

    try {
      const presentation = await prisma.presentation.create({
        data: {
          userId: query.userId,
          templateKey,
          title: query.topic.trim().slice(0, 120),
          prompt: query.topic.trim(),
          status: PresentationStatus.PROCESSING,
        },
      });
      const job = await prisma.job.create({
        data: {
          presentationId: presentation.id,
          jobType: "ai-generate-presentation-stream",
          status: JobStatus.QUEUED,
        },
      });

      sendEvent("job_created", { jobId: job.id, presentationId: presentation.id, status: "queued" });

      const payload = aiGeneratePresentationJobPayloadSchema.parse({
        presentationId: presentation.id,
        slideCountTarget,
        topic: query.topic,
        tone: query.tone,
        templateKey,
      });
      await runGammaFullPresentationGenerationStreaming(payload, job.id, sendEvent);
      if (!closed) reply.raw.end();
      return reply;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      sendEvent("failed", { message: msg });
      if (!closed) reply.raw.end();
      return reply;
    }
  });

  app.post("/ai/rewrite-title", async (request, reply) => {
    const body = aiRewriteTitleBodySchema.parse(request.body ?? {});
    try {
      const data = await titleAgent({
        title: body.title,
        slideContext: body.context,
        tone: body.tone,
      });
      return {
        rewrittenTitle: data.rewrittenTitle,
        styleUsed: data.styleUsed,
        confidence: data.confidence,
        variations: data.variations ?? [data.rewrittenTitle],
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { errorCode: "AI_REWRITE_TITLE_FAILED", message: msg };
    }
  });
}

