import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function backendBaseUrl(): string {
  if (process.env.BACKEND_URL) {
    // Accept BACKEND_URL with or without /api/v1 suffix.
    return process.env.BACKEND_URL.replace(/\/api\/v1\/?$/, "").replace(/\/$/, "");
  }
  const pub = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
  const stripped = pub.replace(/\/api\/v1\/?$/, "").replace(/\/$/, "");
  return stripped || "http://127.0.0.1:4000";
}

/** Proxies PDF export from the Fastify API (same-origin fetch for the browser). */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ presentationId: string }> },
) {
  const { presentationId } = await context.params;
  const url = `${backendBaseUrl()}/api/v1/presentations/${presentationId}/export/pdf`;

  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: "GET",
      cache: "no-store",
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return Response.json(
      { errorCode: "PROXY_FETCH_FAILED", message: `Cannot reach backend at ${backendBaseUrl()}: ${msg}` },
      { status: 502 },
    );
  }

  if (!upstream.ok) {
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") ?? "application/json",
      },
    });
  }

  const headers = new Headers();
  const ct = upstream.headers.get("Content-Type");
  const cd = upstream.headers.get("Content-Disposition");
  if (ct) headers.set("Content-Type", ct);
  if (cd) headers.set("Content-Disposition", cd);

  return new Response(upstream.body, {
    status: 200,
    headers,
  });
}
