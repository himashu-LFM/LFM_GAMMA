import type {
  ApiJob,
  ApiPresentation,
  ApiPresentationResponse,
  ApiSlide,
} from "./types";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";

class ApiError extends Error {
  status?: number;
  body?: unknown;
  constructor(message: string, opts?: { status?: number; body?: unknown }) {
    super(message);
    this.name = "ApiError";
    this.status = opts?.status;
    this.body = opts?.body;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ApiError(`Network request failed: ${msg}`, { status: 0 });
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    // Try to surface backend validation/auth messages.
    try {
      const j = JSON.parse(text) as { message?: string; errorCode?: string };
      const msg = j?.message ? `${j.errorCode ? `${j.errorCode}: ` : ""}${j.message}` : `Request failed: ${res.status}`;
      throw new ApiError(msg, { status: res.status, body: j });
    } catch {
      throw new ApiError(`Request failed: ${res.status}`, { status: res.status, body: text });
    }
  }

  return (await res.json()) as T;
}

export async function createUser(input: { email: string; name?: string }) {
  return request<{ userId: string; email: string; name?: string }>("/users", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Email/password login. Returns JWT token (frontend may ignore token for now). */
export async function loginOrCreateUser(input: { email: string; password: string }) {
  return request<{ userId: string; email: string; token: string }>("/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function registerUser(input: {
  firstName: string;
  lastName: string;
  mobile: string;
  email: string;
  password: string;
}) {
  return request<{ userId: string }>("/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function createPresentation(input: {
  userId: string;
  prompt: string;
  title?: string;
  templateId?: string;
  templateName?: string;
}) {
  return request<ApiPresentationResponse>("/presentations", {
    method: "POST",
    body: JSON.stringify({
      userId: input.userId,
      prompt: input.prompt,
      title: input.title,
      templateId: input.templateId,
      templateName: input.templateName,
    }),
  });
}

export async function generatePresentation(presentationId: string, slideCountTarget: number) {
  return request<{ jobId: string; status: string }>(`/presentations/${presentationId}/generate`, {
    method: "POST",
    body: JSON.stringify({ slideCountTarget }),
  });
}

/** Agentic full deck generation from user topic (queue-based). */
export async function generatePresentationFromTopic(input: {
  userId: string;
  topic: string;
  tone?: "professional" | "casual" | "educational";
  slideCount?: number;
  templateKey?: string;
}) {
  const res = await fetch("/api/ai/generate-presentation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(text || `Request failed (${res.status})`);
  }
  return (await res.json()) as { jobId: string };
}

export async function getPresentation(presentationId: string) {
  return request<{ presentation: ApiPresentation; latestJobStatus: string | null }>(
    `/presentations/${presentationId}`,
  );
}

export type PresentationSummary = {
  id: string;
  title: string;
  prompt: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  slideCount: number;
  lastActivityAt: string;
};

export async function listUserPresentations(userId: string) {
  return request<{ presentations: PresentationSummary[] }>(`/users/${encodeURIComponent(userId)}/presentations`, {
    method: "GET",
  });
}

export async function deletePresentation(presentationId: string, userId?: string) {
  const query = userId ? `?userId=${encodeURIComponent(userId)}` : "";
  const res = await fetch(`/api/presentations/${encodeURIComponent(presentationId)}${query}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(text || `Delete failed (${res.status})`);
  }
  return (await res.json()) as { ok: boolean; presentationId: string };
}

export async function updateSlide(input: {
  slideId: string;
  title?: string;
  content?: Record<string, unknown>;
}) {
  return request<{ slideId: string; updatedAt: string }>(`/slides/${input.slideId}`, {
    method: "PATCH",
    body: JSON.stringify({ title: input.title, content: input.content }),
  });
}

export async function aiEditSlide(input: {
  slideId: string;
  prompt: string;
  quickAction?: "improve" | "grammar" | "longer" | "shorter" | "simplify" | "visual" | "image";
}) {
  return request<{ slide: ApiSlide; warning?: string }>(`/slides/${input.slideId}/ai-edit`, {
    method: "POST",
    body: JSON.stringify({ prompt: input.prompt, quickAction: input.quickAction }),
  });
}

export async function exportPresentation(presentationId: string) {
  return request<{
    jobId: string;
    status: string;
    result?: unknown;
    error?: { code: string; message: string } | null;
  }>(`/presentations/${presentationId}/export`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function getJob(jobId: string) {
  return request<ApiJob>(`/jobs/${jobId}`, { method: "GET" });
}

/** Replaces all slides with a premium deck. Omit body or `slides` to use the built-in AI sample. */
export async function applyPremiumDeck(
  presentationId: string,
  body?: { slides?: Array<Record<string, unknown>> },
) {
  return request<{ ok: boolean; slideCount: number; usedSample: boolean }>(
    `/presentations/${presentationId}/premium-deck`,
    {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    },
  );
}

export type { ApiSlide, ApiPresentation };

