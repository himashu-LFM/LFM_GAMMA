import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Prisma } from "@prisma/client";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { FileType, JobStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { createGenerationJob } from "../services/generation.service";
import { createExportJob, runPresentationExport } from "../services/export.service";
import { buildPresentationPdfBuffer } from "../services/pdf-export.service";
import { generateQueue } from "../queue/queues";
import { ensureTemplateExistsByKey } from "../lib/template-seed-db";
import { aiEditSlide, type AiQuickAction } from "../services/ai-slide-edit.service";
import { enhanceSlideQualityOne } from "../services/slide-quality-enhance-one.service";
import { refineSlideOne } from "../services/slide-refine-one.service";
import bcrypt from "bcryptjs";
import { signAuthToken } from "../lib/auth-jwt";
import {
  applyPremiumDeckToPresentation,
  premiumDeckBodySchema,
  SAMPLE_PREMIUM_DECK_AI,
} from "../services/premium-deck.service";

const createPresentationSchema = z.object({
  userId: z.string().min(1),
  templateId: z.string().optional(),
  templateName: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
  prompt: z.string().min(3),
});

const updateSlideSchema = z.object({
  title: z.string().min(1).optional(),
  content: z.record(z.string(), z.unknown()).optional(),
});

const aiEditSlideBodySchema = z.object({
  prompt: z.string().min(3),
  quickAction: z.enum(["improve", "grammar", "longer", "shorter", "simplify", "visual", "image"]).optional(),
});

const qualityEnhanceBodySchema = z.object({
  tone: z.enum(["professional", "storytelling", "educational"]).optional(),
});

const slideRefineBodySchema = z.object({
  minScore: z.number().min(0).max(10).optional(),
  maxIters: z.number().int().min(1).max(2).optional(),
});

const deletePresentationQuerySchema = z.object({
  userId: z.string().min(1).optional(),
});

const registerBodySchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  mobile: z.string().min(6),
  email: z.string().email(),
  password: z.string().min(6),
});

const loginBodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

function toAsciiFilenameBase(input: string): string {
  const cleaned = input
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  const ascii = cleaned.replace(/[^\x20-\x7E]/g, "").trim();
  return ascii || "presentation";
}

async function handleUserRegister(request: FastifyRequest, reply: FastifyReply) {
  const body = registerBodySchema.parse(request.body);

  const email = body.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, password: true, firstName: true, lastName: true, mobile: true },
  });
  if (existing) {
    // Backward-compat: the old system created demo users without passwords.
    // If password is still the placeholder default, allow completing the account via Register.
    const pw = typeof existing.password === "string" ? existing.password : "";
    const isPlaceholderPassword = pw.trim().length === 0 || pw.length < 10;
    const legacyProfileMissing =
      typeof existing.firstName === "string" &&
      typeof existing.lastName === "string" &&
      typeof existing.mobile === "string" &&
      existing.firstName.trim().length === 0 &&
      existing.lastName.trim().length === 0 &&
      existing.mobile.trim().length === 0;
    // Backward-compat: old users existed without real auth/profile. Let Register “complete” them.
    if (isPlaceholderPassword || legacyProfileMissing) {
      const passwordHash = await bcrypt.hash(body.password, 10);
      await prisma.user.update({
        where: { id: existing.id },
        data: {
          firstName: body.firstName.trim(),
          lastName: body.lastName.trim(),
          mobile: body.mobile.trim(),
          password: passwordHash,
        },
      });
      reply.code(200);
      return { userId: existing.id };
    }
    reply.code(409);
    return { errorCode: "EMAIL_EXISTS", message: "A user with this email already exists." };
  }

  const passwordHash = await bcrypt.hash(body.password, 10);
  const user = await prisma.user.create({
    data: {
      firstName: body.firstName.trim(),
      lastName: body.lastName.trim(),
      mobile: body.mobile.trim(),
      email,
      password: passwordHash,
    },
  });

  reply.code(201);
  return { userId: user.id };
}

async function handleUserLogin(request: FastifyRequest, reply: FastifyReply) {
  const body = loginBodySchema.parse(request.body);

  const email = body.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, password: true, firstName: true, lastName: true, mobile: true },
  });

  if (!user) {
    reply.code(401);
    return { errorCode: "INVALID_CREDENTIALS", message: "Invalid email or password." };
  }

  const ok = await bcrypt.compare(body.password, user.password);
  if (!ok) {
    // Backward-compat: legacy users were created without a password.
    // If password is placeholder (blank-like), allow first login to set password.
    const pw = typeof user.password === "string" ? user.password : "";
    const isPlaceholderPassword = pw.trim().length === 0 || pw.length < 10;
    const legacyProfileMissing =
      typeof user.firstName === "string" &&
      typeof user.lastName === "string" &&
      typeof user.mobile === "string" &&
      user.firstName.trim().length === 0 &&
      user.lastName.trim().length === 0 &&
      user.mobile.trim().length === 0;
    if (isPlaceholderPassword || legacyProfileMissing) {
      const passwordHash = await bcrypt.hash(body.password, 10);
      await prisma.user.update({
        where: { id: user.id },
        data: {
          password: passwordHash,
        },
      });
      const token = signAuthToken({ userId: user.id, email: user.email });
      reply.code(200);
      return { userId: user.id, email: user.email, token };
    }

    reply.code(401);
    return { errorCode: "INVALID_CREDENTIALS", message: "Invalid email or password." };
  }

  const token = signAuthToken({ userId: user.id, email: user.email });
  reply.code(200);
  return { userId: user.id, email: user.email, token };
}

export async function presentationRoutes(app: FastifyInstance) {
  /**
   * Auth routes registered FIRST (before `/users/:userId/...`) so Fastify does not treat
   * `login` as a `:userId` param on some setups.
   */
  app.post("/auth/register", handleUserRegister);
  app.post("/auth/login", handleUserLogin);
  // Backward-compatible aliases (same behavior as /auth/login and /auth/register).
  app.post("/users/login", handleUserLogin);

  app.post("/users", handleUserRegister);

  /** List presentations for a user (newest activity first — for resume after sign-in). */
  app.get<{ Params: { userId: string } }>("/users/:userId/presentations", async (request, reply) => {
    const { userId } = request.params;

    const exists = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!exists) {
      reply.code(404);
      return { errorCode: "NOT_FOUND", message: "User not found" };
    }

    const rows = await prisma.presentation.findMany({
      where: { userId },
      include: {
        slides: { select: { updatedAt: true } },
      },
    });

    const withActivity = rows.map((p) => {
      const slideTimes = p.slides.map((s) => s.updatedAt.getTime());
      const lastActivity = new Date(
        Math.max(p.updatedAt.getTime(), ...slideTimes, p.createdAt.getTime()),
      );
      return {
        id: p.id,
        title: p.title,
        prompt: p.prompt,
        status: p.status,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        slideCount: p.slides.length,
        lastActivityAt: lastActivity.toISOString(),
      };
    });

    withActivity.sort((a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime());

    return { presentations: withActivity };
  });

  app.post("/presentations", async (request, reply) => {
    const body = createPresentationSchema.parse(request.body);

    let resolvedTemplateId: string | null | undefined = body.templateId;
    if (!resolvedTemplateId && body.templateName) {
      resolvedTemplateId = await ensureTemplateExistsByKey(body.templateName);
      if (!resolvedTemplateId) {
        reply.code(400);
        return { errorCode: "INVALID_TEMPLATE", message: "Unknown templateName" };
      }
    }

    const templateKey = body.templateName?.trim() || null;

    const presentation = await prisma.presentation.create({
      data: {
        userId: body.userId,
        templateId: resolvedTemplateId ?? null,
        templateKey,
        title: body.title ?? body.prompt,
        prompt: body.prompt,
      },
    });

    reply.code(201);
    return { presentationId: presentation.id, status: presentation.status };
  });

  app.get("/templates", async () => {
    const templates = await prisma.template.findMany({
      select: { id: true, name: true, theme: true },
      orderBy: { createdAt: "asc" },
    });
    return { templates };
  });

  app.post<{ Params: { presentationId: string } }>("/presentations/:presentationId/generate", async (request, reply) => {
    const { presentationId } = request.params;

    const body = z
      .object({
        slideCountTarget: z.number().int().min(3).max(30).default(10),
      })
      .parse(request.body ?? {});

    const presentation = await prisma.presentation.findUnique({ where: { id: presentationId } });
    if (!presentation) {
      reply.code(404);
      return { errorCode: "NOT_FOUND", message: "Presentation not found" };
    }

    const job = await createGenerationJob(presentationId);
    await generateQueue.add(
      "generate-presentation" as any,
      { presentationId, slideCountTarget: body.slideCountTarget },
      { jobId: job.id, attempts: 3 },
    );

    reply.code(202);
    return { jobId: job.id, status: "queued" };
  });

  /**
   * Replace all slides with a premium-structured deck (hero/section/stat/split/visual…).
   * Body `{ "slides": [...] }` optional — if omitted, applies built-in AI sample deck.
   * Registered before `GET /presentations/:id` so the path is not shadowed.
   */
  app.post<{ Params: { presentationId: string } }>(
    "/presentations/:presentationId/premium-deck",
    async (request, reply) => {
      const { presentationId } = request.params;
      const presentation = await prisma.presentation.findUnique({ where: { id: presentationId } });
      if (!presentation) {
        reply.code(404);
        return { errorCode: "NOT_FOUND", message: "Presentation not found" };
      }

      const body = premiumDeckBodySchema.parse(request.body ?? {});
      const slides = body.slides?.length ? body.slides : SAMPLE_PREMIUM_DECK_AI;
      const result = await applyPremiumDeckToPresentation(presentationId, slides);

      return {
        ok: true,
        slideCount: result.slideCount,
        usedSample: !body.slides?.length,
      };
    },
  );

  app.get<{ Params: { presentationId: string } }>("/presentations/:presentationId", async (request, reply) => {
    const { presentationId } = request.params;
    const presentation = await prisma.presentation.findUnique({
      where: { id: presentationId },
      include: {
        slides: { orderBy: { order: "asc" } },
        template: { select: { name: true } },
      },
    });

    if (!presentation) {
      reply.code(404);
      return { errorCode: "NOT_FOUND", message: "Presentation not found" };
    }

    const latestJob = await prisma.job.findFirst({
      where: { presentationId },
      orderBy: { createdAt: "desc" },
    });

    return { presentation, latestJobStatus: latestJob?.status ?? null };
  });

  app.delete<{ Params: { presentationId: string } }>("/presentations/:presentationId", async (request, reply) => {
    const { presentationId } = request.params;
    const query = deletePresentationQuerySchema.parse(request.query ?? {});

    const presentation = await prisma.presentation.findUnique({
      where: { id: presentationId },
      select: { id: true, userId: true },
    });
    if (!presentation) {
      reply.code(404);
      return { errorCode: "NOT_FOUND", message: "Presentation not found" };
    }
    if (query.userId && presentation.userId !== query.userId) {
      reply.code(403);
      return { errorCode: "FORBIDDEN", message: "Presentation does not belong to this user" };
    }

    await prisma.presentation.delete({ where: { id: presentationId } });
    return { ok: true, presentationId };
  });

  app.delete<{ Params: { userId: string; presentationId: string } }>(
    "/users/:userId/presentations/:presentationId",
    async (request, reply) => {
      const { userId, presentationId } = request.params;

      const presentation = await prisma.presentation.findUnique({
        where: { id: presentationId },
        select: { id: true, userId: true },
      });
      if (!presentation) {
        reply.code(404);
        return { errorCode: "NOT_FOUND", message: "Presentation not found" };
      }
      if (presentation.userId !== userId) {
        reply.code(403);
        return { errorCode: "FORBIDDEN", message: "Presentation does not belong to this user" };
      }

      await prisma.presentation.delete({ where: { id: presentationId } });
      return { ok: true, presentationId };
    },
  );

  app.patch<{ Params: { slideId: string } }>("/slides/:slideId", async (request, reply) => {
    const { slideId } = request.params;
    const body = updateSlideSchema.parse(request.body);

    const slide = await prisma.slide.findUnique({
      where: { id: slideId },
      include: { presentation: true },
    });

    if (!slide) {
      reply.code(404);
      return { errorCode: "NOT_FOUND", message: "Slide not found" };
    }

    await prisma.$transaction(async (tx) => {
      await tx.slide.update({
        where: { id: slide.id },
        data: {
          title: body.title ?? undefined,
          content: (body.content as Prisma.InputJsonValue | undefined) ?? undefined,
        },
      });
    });

    return { slideId: slide.id, updatedAt: new Date().toISOString() };
  });

  /**
   * AI edit a single existing slide (rewrite title + bullets + keyMessage + notes + references).
   * Uses LangChain/LLM structured output, then persists the updated slide immediately.
   */
  app.post<{ Params: { slideId: string } }>("/slides/:slideId/ai-edit", async (request, reply) => {
    const { slideId } = request.params;
    const body = aiEditSlideBodySchema.parse(request.body ?? {});

    try {
      const result = await aiEditSlide({
        slideId,
        userPrompt: body.prompt,
        quickAction: body.quickAction as AiQuickAction | undefined,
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
   * Re-run Slide Quality Enhancement on one slide (Gamma-level titles, bullets, highlight, layout hints, scores).
   * Returns before/after snapshots for comparison; persists the enhanced slide.
   */
  app.post<{ Params: { slideId: string } }>("/slides/:slideId/quality-enhance", async (request, reply) => {
    const { slideId } = request.params;
    const body = qualityEnhanceBodySchema.parse(request.body ?? {});

    try {
      const result = await enhanceSlideQualityOne({ slideId, tone: body.tone });
      reply.code(200);
      return result;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { errorCode: "QUALITY_ENHANCE_FAILED", message: msg };
    }
  });

  /**
   * Run Slide Critic + targeted Refiner loop on one slide.
   * Uses max 2 iterations and only updates weak parts based on critic issues.
   */
  app.post<{ Params: { slideId: string } }>("/slides/:slideId/refine", async (request, reply) => {
    const { slideId } = request.params;
    const body = slideRefineBodySchema.parse(request.body ?? {});

    try {
      const result = await refineSlideOne({
        slideId,
        minScore: body.minScore,
        maxIters: body.maxIters,
      });
      reply.code(200);
      return result;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { errorCode: "SLIDE_REFINE_FAILED", message: msg };
    }
  });

  app.post<{ Params: { presentationId: string } }>("/presentations/:presentationId/export", async (request, reply) => {
    const { presentationId } = request.params;

    const presentation = await prisma.presentation.findUnique({ where: { id: presentationId } });
    if (!presentation) {
      reply.code(404);
      return { errorCode: "NOT_FOUND", message: "Presentation not found" };
    }

    const job = await createExportJob(presentationId);

    // Never block the HTTP response on PPTX generation (can take minutes: slides + images).
    // Otherwise the browser fetch times out and the UI never gets jobId → stuck on "Exporting…" / Job: —.
    setImmediate(() => {
      void runPresentationExport(presentationId, job.id).catch(async (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[export] runPresentationExport failed:", msg);
        try {
          await prisma.job.update({
            where: { id: job.id },
            data: {
              status: JobStatus.FAILED,
              error: msg.slice(0, 500),
              completedAt: new Date(),
            },
          });
        } catch (e) {
          console.error("[export] failed to mark job FAILED:", e);
        }
      });
    });

    reply.code(202);
    return {
      jobId: job.id,
      status: "QUEUED",
      result: null,
      error: null,
    };
  });

  /**
   * One-shot export + download: builds PPTX in this request, then streams the file.
   * No job polling, no separate download step — avoids stuck UI and browser timeouts on POST.
   * Use this from the UI as the primary export path.
   */
  app.get<{ Params: { presentationId: string } }>(
    "/presentations/:presentationId/export/file",
    async (request, reply) => {
      const { presentationId } = request.params;
      const socket = request.raw.socket;
      if (socket) {
        socket.setTimeout(35 * 60 * 1000);
      }

      const presentation = await prisma.presentation.findUnique({ where: { id: presentationId } });
      if (!presentation) {
        reply.code(404);
        return { errorCode: "NOT_FOUND", message: "Presentation not found" };
      }

      const job = await createExportJob(presentationId);
      try {
        await runPresentationExport(presentationId, job.id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[export/file] runPresentationExport failed:", msg);
        reply.code(500);
        return { errorCode: "EXPORT_FAILED", message: msg };
      }

      const artifact = await prisma.file.findFirst({
        where: { presentationId, fileType: FileType.PPT },
        orderBy: { createdAt: "desc" },
      });

      if (!artifact) {
        reply.code(500);
        return { errorCode: "EXPORT_FAILED", message: "No PPTX file was produced" };
      }

      const relativeName = artifact.fileUrl.replace(/^local\//, "");
      const exportsDir = path.resolve(process.cwd(), "exports");
      const filePath = path.join(exportsDir, relativeName);

      try {
        await fs.access(filePath);
      } catch {
        reply.code(500);
        return { errorCode: "EXPORT_FAILED", message: "Export file missing on disk" };
      }

      const downloadFileName = `${toAsciiFilenameBase(presentation.title)}.pptx`;

      reply.header(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      );
      reply.header(
        "Content-Disposition",
        `attachment; filename="${downloadFileName}"; filename*=UTF-8''${encodeURIComponent(downloadFileName)}`,
      );

      return reply.send(createReadStream(filePath));
    },
  );

  /**
   * Text-based PDF export (same slide content as PPTX; layout is simplified).
   */
  app.get<{ Params: { presentationId: string } }>(
    "/presentations/:presentationId/export/pdf",
    async (request, reply) => {
      const { presentationId } = request.params;

      const presentation = await prisma.presentation.findUnique({ where: { id: presentationId } });
      if (!presentation) {
        reply.code(404);
        return { errorCode: "NOT_FOUND", message: "Presentation not found" };
      }

      try {
        const bytes = await buildPresentationPdfBuffer(presentationId);
        const downloadFileName = `${toAsciiFilenameBase(presentation.title)}.pdf`;

        reply.header("Content-Type", "application/pdf");
        reply.header(
          "Content-Disposition",
          `attachment; filename="${downloadFileName}"; filename*=UTF-8''${encodeURIComponent(downloadFileName)}`,
        );
        return reply.send(Buffer.from(bytes));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[export/pdf] failed:", msg);
        reply.code(500);
        return { errorCode: "EXPORT_FAILED", message: msg };
      }
    },
  );

  /**
   * Stream the latest PPTX for this deck with Content-Disposition: attachment.
   * Use this URL from the browser after POST /export so downloads work across origins
   * without relying on fetch(blob) to /local-exports (CORS) or popup-blocked window.open.
   */
  app.get<{ Params: { presentationId: string } }>(
    "/presentations/:presentationId/export/download",
    async (request, reply) => {
      const { presentationId } = request.params;

      const presentation = await prisma.presentation.findUnique({ where: { id: presentationId } });
      if (!presentation) {
        reply.code(404);
        return { errorCode: "NOT_FOUND", message: "Presentation not found" };
      }

      const artifact = await prisma.file.findFirst({
        where: { presentationId, fileType: FileType.PPT },
        orderBy: { createdAt: "desc" },
      });

      if (!artifact) {
        reply.code(404);
        return { errorCode: "NOT_FOUND", message: "No export file yet. Run Export first." };
      }

      const relativeName = artifact.fileUrl.replace(/^local\//, "");
      const exportsDir = path.resolve(process.cwd(), "exports");
      const filePath = path.join(exportsDir, relativeName);

      try {
        await fs.access(filePath);
      } catch {
        reply.code(404);
        return { errorCode: "NOT_FOUND", message: "Export file missing on disk" };
      }

      const downloadFileName = `${toAsciiFilenameBase(presentation.title)}.pptx`;

      reply.header(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      );
      reply.header("Content-Disposition", `attachment; filename="${downloadFileName}"; filename*=UTF-8''${encodeURIComponent(downloadFileName)}`);

      return reply.send(createReadStream(filePath));
    },
  );

  app.get<{ Params: { artifactId: string } }>("/exports/:artifactId/download-url", async (request, reply) => {
    const artifact = await prisma.file.findUnique({ where: { id: request.params.artifactId } });
    if (!artifact) {
      reply.code(404);
      return { errorCode: "NOT_FOUND", message: "Artifact not found" };
    }

    return {
      artifactId: artifact.id,
      storageKey: artifact.fileUrl,
      url: `/local-exports/${artifact.fileUrl.replace("local/", "")}`,
    };
  });

  app.get<{ Params: { jobId: string } }>("/jobs/:jobId", async (request, reply) => {
    const job = await prisma.job.findUnique({ where: { id: request.params.jobId } });
    if (!job) {
      reply.code(404);
      return { errorCode: "NOT_FOUND", message: "Job not found" };
    }

    return {
      jobId: job.id,
      presentationId: job.presentationId,
      status: job.status,
      error: job.error ? { code: "JOB_ERROR", message: job.error } : null,
      result: job.resultJson,
    };
  });
}
