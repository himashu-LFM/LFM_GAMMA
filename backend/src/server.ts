import "dotenv/config";
import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import fastifyMultipart from "@fastify/multipart";
import { env } from "./config/env";
import { presentationRoutes } from "./routes/presentation-routes";
import { aiRoutes } from "./routes/ai-routes";
import { ensureTemplatesSeeded } from "./lib/template-seed-db";
import { optionalJwtAuthHook } from "./lib/auth-jwt";

async function bootstrap() {
  const app = Fastify({
    logger: {
      level: env.NODE_ENV === "production" ? "info" : "debug",
      transport:
        env.NODE_ENV === "production"
          ? undefined
          : {
              target: "pino-pretty",
              options: { colorize: true, translateTime: "SYS:standard" },
            },
    },
  });

  await app.register(cors, {
    origin: true,
    // Fastify CORS defaults may omit PATCH, which breaks slide saving.
    // Allow PATCH explicitly in preflight.
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: "*",
  });
  await app.register(fastifyStatic, {
    root: path.resolve(process.cwd(), "exports"),
    prefix: "/local-exports/",
  });
  await app.register(fastifyMultipart, {
    limits: {
      fileSize: 15 * 1024 * 1024,
      files: 1,
    },
  });

  // JWT auth is optional for backward compatibility:
  // - If token exists => validate & verify ownership
  // - If token missing => allow (UI can keep using userId-based access)
  app.addHook("preHandler", async (request, reply) => optionalJwtAuthHook(request, reply));

  await app.register(presentationRoutes, { prefix: "/api/v1" });
  await app.register(aiRoutes, { prefix: "/api/v1" });

  app.get("/health", async () => ({ status: "ok" }));

  // Ensure template themes exist for the UI.
  await ensureTemplatesSeeded();

  await app.listen({ port: env.PORT, host: "0.0.0.0" });

  // Avoid Unicode tree chars from printRoutes() — they render as mojibake in some Windows consoles.
  if (env.NODE_ENV !== "production") {
    app.log.info(
      "API ready: POST .../auth/register | POST .../auth/login | POST .../presentations/:id/generate | POST .../premium-deck | POST .../export | GET .../export/file",
    );
  }
}

bootstrap().catch((error) => {
  console.error("Failed to start API server", error);
  process.exit(1);
});
