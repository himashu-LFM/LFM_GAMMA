import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function backendBaseUrl(): string {
  if (process.env.BACKEND_URL) {
    return process.env.BACKEND_URL.replace(/\/$/, "");
  }
  const pub = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
  return pub.replace(/\/api\/v1\/?$/, "").replace(/\/$/, "") || "http://127.0.0.1:4000";
}

export async function POST(request: NextRequest, context: { params: Promise<{ slideId: string }> }) {
  const { slideId } = await context.params;
  let body: unknown = {};
  try {
    const text = await request.text();
    if (text) body = JSON.parse(text);
  } catch {
    return Response.json({ errorCode: "INVALID_JSON", message: "Request body must be JSON" }, { status: 400 });
  }

  const url = `${backendBaseUrl()}/api/v1/slides/${encodeURIComponent(slideId)}/quality-enhance`;
  const upstream = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  if (!upstream.ok) {
    const text = await upstream.text().catch(() => "");
    return new Response(text || "Upstream error", { status: upstream.status });
  }

  return upstream;
}
