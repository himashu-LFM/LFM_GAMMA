import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function backendBaseUrl(): string {
  if (process.env.BACKEND_URL) return process.env.BACKEND_URL.replace(/\/$/, "");
  const pub = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
  return pub.replace(/\/api\/v1\/?$/, "").replace(/\/$/, "") || "http://127.0.0.1:4000";
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ chartId: string }> }) {
  const { chartId } = await context.params;
  const userId = request.nextUrl.searchParams.get("userId") ?? "";
  if (!userId) return Response.json({ errorCode: "MISSING_USER", message: "userId is required" }, { status: 400 });

  const upstream = await fetch(
    `${backendBaseUrl()}/api/v1/ai/charts/${encodeURIComponent(chartId)}?userId=${encodeURIComponent(userId)}`,
    {
      method: "DELETE",
      cache: "no-store",
    },
  );
  if (!upstream.ok) {
    const text = await upstream.text().catch(() => "");
    return new Response(text || "Upstream error", { status: upstream.status });
  }
  return upstream;
}

