import { Queue } from "bullmq";
import { env } from "../config/env";
import type { ExportJobPayload, GenerateJobPayload, AiGeneratePresentationJobPayload } from "./job-types";

export const GENERATE_QUEUE = "presentation.generate";
export const EXPORT_QUEUE = "presentation.export";

export const generateQueue = new Queue<GenerateJobPayload>(GENERATE_QUEUE, {
  connection: { url: env.REDIS_URL },
});

export const exportQueue = new Queue<ExportJobPayload>(EXPORT_QUEUE, {
  connection: { url: env.REDIS_URL },
});

export const AI_GENERATE_PRESENTATION_QUEUE = "presentation.generate.ai";

export const aiGeneratePresentationQueue = new Queue<AiGeneratePresentationJobPayload>(
  AI_GENERATE_PRESENTATION_QUEUE,
  {
    connection: { url: env.REDIS_URL },
  },
);
