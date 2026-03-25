import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  API_BASE_URL: z.string().default("http://localhost:4000"),
  OPENAI_API_KEY: z.string().optional(),
  /** Main OpenAI chat model for generation/edit agents. */
  OPENAI_CHAT_MODEL: z.string().default("gpt-4o-mini"),
  /** Unsplash API (stock images in advanced image pipeline). https://unsplash.com/developers */
  UNSPLASH_ACCESS_KEY: z.string().optional(),
  /** Pexels API (stock images). https://www.pexels.com/api/ */
  PEXELS_API_KEY: z.string().optional(),
  /**
   * When true, presentation generation uses LangGraph (outline → content → AI enrich → layout).
   * Requires OPENAI_API_KEY. Falls back to classic pipeline if false or on graph failure.
   */
  USE_LANGGRAPH_GENERATION: z
    .string()
    .optional()
    .transform((s) => s === "1" || /^true$/i.test(s ?? "")),
  /** If true, export may call OpenAI image generation when Picsum fails (slow). Default false. */
  EXPORT_USE_OPENAI_IMAGES: z
    .string()
    .optional()
    .transform((s) => s === "1" || /^true$/i.test(s ?? "")),
  /** Picsum only; never OpenAI fallback even if EXPORT_USE_OPENAI_IMAGES is set. */
  EXPORT_FAST_IMAGES: z
    .string()
    .optional()
    .transform((s) => s === "1" || /^true$/i.test(s ?? "")),
  EXPORT_FETCH_TIMEOUT_MS: z.preprocess(
    (v) => {
      if (v === undefined || v === "") return 15000;
      const n = Number(v);
      return Number.isFinite(n) ? n : 15000;
    },
    z.number().min(1000).max(120000),
  ),
  EXPORT_OPENAI_IMAGE_TIMEOUT_MS: z.preprocess(
    (v) => {
      if (v === undefined || v === "") return 120000;
      const n = Number(v);
      return Number.isFinite(n) ? n : 120000;
    },
    z.number().min(5000).max(600000),
  ),
  /** OpenAI model used by PPT export image generation fallback (e.g. dall-e-3, gpt-image-1). */
  EXPORT_OPENAI_IMAGE_MODEL: z.string().default("dall-e-3"),
  /**
   * When true, PPTX export uses legacy visualPlan inch coordinates (can differ from deck preview).
   * Default false: export uses the same layout presets as the Gamma deck preview.
   */
  USE_VISUAL_PLAN_EXPORT: z
    .string()
    .optional()
    .transform((s) => s === "1" || /^true$/i.test(s ?? "")),

  /** JWT secret used for email-password authentication. */
  JWT_SECRET: z.string().min(16).default("dev_jwt_secret_change_me"),
});

export const env = envSchema.parse(process.env);
