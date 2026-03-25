import type { FastifyReply, FastifyRequest } from "fastify";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { prisma } from "./prisma";

export type AuthPayload = {
  userId: string;
  email: string;
};

export function signAuthToken(payload: AuthPayload) {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: "7d" });
}

export function verifyAuthToken(token: string): AuthPayload | null {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as AuthPayload;
    if (!decoded?.userId || !decoded?.email) return null;
    return decoded;
  } catch {
    return null;
  }
}

function extractTokenFromCookie(cookieHeader: string | undefined, names: string[]): string | null {
  if (!cookieHeader) return null;
  // Very small cookie parser: "a=b; c=d"
  const parts = cookieHeader.split(";").map((s) => s.trim());
  for (const p of parts) {
    const [k, ...rest] = p.split("=");
    if (!k || rest.length === 0) continue;
    const key = k.trim();
    if (!names.includes(key)) continue;
    return rest.join("=").trim();
  }
  return null;
}

export function getAuthTokenFromRequest(request: FastifyRequest): string | null {
  const authHeader = request.headers.authorization;
  if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice("bearer ".length).trim();
  }
  const cookieHeader = request.headers.cookie;
  return extractTokenFromCookie(cookieHeader, ["token", "auth_token", "jwt"]);
}

function shouldSkipAuth(url: string): boolean {
  // Allow public endpoints.
  if (url.includes("/auth/login")) return true;
  if (url.includes("/auth/register")) return true;
  if (url.includes("/health")) return true;
  if (url.includes("/templates")) return true;
  return false;
}

/**
 * JWT middleware.
 * - If no token is provided, it allows the request (backward compatibility with current UI).
 * - If a token is provided:
 *   - invalid token => 401
 *   - for routes with `userId`/`presentationId`/`slideId`, verify ownership => 403
 */
export async function optionalJwtAuthHook(request: FastifyRequest, reply: FastifyReply) {
  const url = request.raw.url ?? "";
  if (shouldSkipAuth(url)) return;

  const token = getAuthTokenFromRequest(request);
  const params = (request as any).params ?? {};
  if (!token) return;

  const payload = verifyAuthToken(token);
  if (!payload) {
    reply.code(401);
    return { errorCode: "UNAUTHORIZED", message: "Invalid or expired token." };
  }

  // Attach for downstream handlers if they want it.
  (request as any).auth = payload;

  // If the route includes a `userId` param, ensure it matches the token.
  if (typeof params.userId === "string" && params.userId.trim()) {
    if (params.userId !== payload.userId) {
      reply.code(403);
      return { errorCode: "FORBIDDEN", message: "Token userId does not match route userId." };
    }
  }

  // If the route includes a `presentationId` param, verify slide ownership.
  if (typeof params.presentationId === "string" && params.presentationId.trim()) {
    const presentation = await prisma.presentation.findUnique({
      where: { id: params.presentationId },
      select: { userId: true },
    });
    if (!presentation || presentation.userId !== payload.userId) {
      reply.code(403);
      return { errorCode: "FORBIDDEN", message: "Token does not own this presentation." };
    }
  }

  // If the route includes a `slideId` param, verify slide ownership.
  if (typeof params.slideId === "string" && params.slideId.trim()) {
    const slide = await prisma.slide.findUnique({
      where: { id: params.slideId },
      select: { presentationId: true },
    });
    if (!slide) {
      reply.code(404);
      return { errorCode: "NOT_FOUND", message: "Slide not found." };
    }
    const presentation = await prisma.presentation.findUnique({
      where: { id: slide.presentationId },
      select: { userId: true },
    });
    if (!presentation || presentation.userId !== payload.userId) {
      reply.code(403);
      return { errorCode: "FORBIDDEN", message: "Token does not own this slide." };
    }
  }
}

