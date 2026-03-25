import { z } from "zod";

export const generateJobPayloadSchema = z.object({
  presentationId: z.string().min(1),
  slideCountTarget: z.number().int().min(3).max(30),
});

export const exportJobPayloadSchema = z.object({
  presentationId: z.string().min(1),
});

export type GenerateJobPayload = z.infer<typeof generateJobPayloadSchema>;
export type ExportJobPayload = z.infer<typeof exportJobPayloadSchema>;

export const aiGeneratePresentationJobPayloadSchema = z.object({
  presentationId: z.string().min(1),
  slideCountTarget: z.number().int().min(3).max(30),
  topic: z.string().min(1),
  tone: z.enum(["professional", "casual", "educational"]).optional(),
  templateKey: z.string().optional(),
});

export type AiGeneratePresentationJobPayload = z.infer<typeof aiGeneratePresentationJobPayloadSchema>;
