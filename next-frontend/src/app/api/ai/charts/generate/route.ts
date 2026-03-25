import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function backendBaseUrl(): string {
  if (process.env.BACKEND_URL) return process.env.BACKEND_URL.replace(/\/$/, "");
  const pub = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
  return pub.replace(/\/api\/v1\/?$/, "").replace(/\/$/, "") || "http://127.0.0.1:4000";
}

export async function POST(request: NextRequest) {
  const form = await request.formData();
  const upstreamForm = new FormData();
  const userId = String(form.get("userId") ?? "");
  const prompt = String(form.get("prompt") ?? "");
  const file = form.get("file");

  upstreamForm.set("userId", userId);
  if (prompt) upstreamForm.set("prompt", prompt);
  if (file instanceof File) upstreamForm.set("file", file);

  const upstream = await fetch(`${backendBaseUrl()}/api/v1/ai/charts/generate`, {
    method: "POST",
    body: upstreamForm,
    cache: "no-store",
  });
  if (!upstream.ok) {
    const text = await upstream.text().catch(() => "");
    return new Response(text || "Upstream error", { status: upstream.status });
  }
  return upstream;
}

