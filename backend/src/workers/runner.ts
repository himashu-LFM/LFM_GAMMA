import "dotenv/config";
import { Worker } from "bullmq";
import { JobStatus } from "@prisma/client";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import {
  EXPORT_QUEUE,
  GENERATE_QUEUE,
  aiGeneratePresentationQueue,
  AI_GENERATE_PRESENTATION_QUEUE,
} from "../queue/queues";
import { aiGeneratePresentationJobPayloadSchema, exportJobPayloadSchema, generateJobPayloadSchema } from "../queue/job-types";
import { runPresentationExport } from "../services/export.service";
import { runPresentationGeneration } from "../services/generation.service";
import { runPresentationGenerationLangGraph } from "../services/generation.langgraph.service";
import { runGammaFullPresentationGeneration } from "../services/ai-full-presentation-generation.service";

function configureProcessEvents() {
  process.on("SIGINT", async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

async function bootstrapWorkers() {
  configureProcessEvents();

  const generateWorker = new Worker(
    GENERATE_QUEUE,
    async (job) => {
      const payload = generateJobPayloadSchema.parse(job.data);
      const useGraph = env.USE_LANGGRAPH_GENERATION && Boolean(env.OPENAI_API_KEY);
      if (useGraph) {
        await runPresentationGenerationLangGraph(payload.presentationId, job.id ?? "", payload.slideCountTarget);
      } else {
        if (env.USE_LANGGRAPH_GENERATION && !env.OPENAI_API_KEY) {
          console.warn(
            "[worker] USE_LANGGRAPH_GENERATION is set but OPENAI_API_KEY is missing — using classic generation.",
          );
        }
        await runPresentationGeneration(payload.presentationId, job.id ?? "", payload.slideCountTarget);
      }
    },
    { connection: { url: env.REDIS_URL }, concurrency: 5 },
  );

  const exportWorker = new Worker(
    EXPORT_QUEUE,
    async (job) => {
      const payload = exportJobPayloadSchema.parse(job.data);
      await runPresentationExport(payload.presentationId, job.id ?? "");
    },
    { connection: { url: env.REDIS_URL }, concurrency: 3 },
  );

  const aiGenerateWorker = new Worker(
    AI_GENERATE_PRESENTATION_QUEUE,
    async (job) => {
      const payload = aiGeneratePresentationJobPayloadSchema.parse(job.data);
      await runGammaFullPresentationGeneration(payload, job.id ?? "");
    },
    { connection: { url: env.REDIS_URL }, concurrency: 3 },
  );

  const markFailed = async (jobId: string | undefined, error: Error) => {
    if (!jobId) {
      return;
    }
    await prisma.job.update({
      where: { id: jobId },
      data: {
        status: JobStatus.FAILED,
        error: error.message.slice(0, 500),
        completedAt: new Date(),
      },
    });
  };

  generateWorker.on("failed", async (job, error) => {
    await markFailed(job?.id, error);
  });

  exportWorker.on("failed", async (job, error) => {
    await markFailed(job?.id, error);
  });

  aiGenerateWorker.on("failed", async (job, error) => {
    await markFailed(job?.id, error);
  });

  console.log("Workers started for generate, export, and AI-generate queues");
}

bootstrapWorkers().catch((error) => {
  console.error("Failed to start workers", error);
  process.exit(1);
});
