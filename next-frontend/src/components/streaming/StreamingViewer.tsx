"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ApiSlide } from "@/lib/types";
import { GammaSlideRenderer } from "@/components/gamma/GammaSlideRenderer";

type StreamReq = {
  userId: string;
  topic: string;
  tone?: "professional" | "casual" | "educational";
  slideCount: number;
  templateKey?: string;
};

type PreviewSlide = {
  slideIndex: number;
  title: string;
  bullets: string[];
  description?: string;
  layoutType?: string;
  keyMessage?: string;
  layoutPreset?: "hero_split" | "two_column" | "three_cards" | "stats_split" | "title_bullets";
  persisted?: boolean;
};

type Props = {
  request: StreamReq;
  onCompleted: (args: { presentationId: string; jobId: string }) => void;
  onFallbackRequired: (message: string) => void;
  onOpenDraft?: (presentationId: string) => void;
  theme: {
    pageBg: string;
    cardBg: string;
    accent: string;
    body: string;
    titleGradientFrom: string;
    titleGradientTo: string;
    titleColor?: string;
    keyMuted?: string;
  };
};

function parseSsePayload(raw: string): { event: string; data: Record<string, unknown> } | null {
  try {
    return JSON.parse(raw) as { event: string; data: Record<string, unknown> };
  } catch {
    return null;
  }
}

export function StreamingViewer({ request, onCompleted, onFallbackRequired, onOpenDraft, theme }: Props) {
  const [slides, setSlides] = useState<PreviewSlide[]>([]);
  const [statusText, setStatusText] = useState("Starting generation…");
  const [presentationId, setPresentationId] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const streamListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!streamListRef.current) return;
    streamListRef.current.scrollTo({ top: streamListRef.current.scrollHeight, behavior: "smooth" });
  }, [slides.length, statusText]);

  const progress = useMemo(() => {
    const total = Math.max(1, request.slideCount);
    const generated = slides.filter((s) => s.persisted).length;
    return Math.min(100, Math.round((generated / total) * 100));
  }, [slides, request.slideCount]);

  useEffect(() => {
    const qs = new URLSearchParams({
      userId: request.userId,
      topic: request.topic,
      slideCount: String(request.slideCount),
      ...(request.tone ? { tone: request.tone } : {}),
      ...(request.templateKey ? { templateKey: request.templateKey } : {}),
    });
    const es = new EventSource(`/api/ai/generate-stream?${qs.toString()}`);
    esRef.current = es;

    const onJobCreated = (ev: MessageEvent) => {
      const parsed = parseSsePayload(ev.data);
      if (!parsed) return;
      const pid = typeof parsed.data.presentationId === "string" ? parsed.data.presentationId : null;
      const jid = typeof parsed.data.jobId === "string" ? parsed.data.jobId : null;
      setPresentationId(pid);
      setJobId(jid);
      setStatusText("Pipeline started");
    };

    const onOutline = (ev: MessageEvent) => {
      const parsed = parseSsePayload(ev.data);
      if (!parsed) return;
      const count = Number(parsed.data.slideCount ?? request.slideCount);
      setSlides(
        Array.from({ length: count }).map((_, i) => ({
          slideIndex: i + 1,
          title: i === 0 ? "Title slide" : `Slide ${i + 1}`,
          bullets: [],
        })),
      );
      setStatusText("Outline generated");
    };

    const onSlideGenerated = (ev: MessageEvent) => {
      const parsed = parseSsePayload(ev.data);
      if (!parsed) return;
      const idx = Number(parsed.data.slideIndex ?? 0);
      const title = String(parsed.data.title ?? `Slide ${idx}`);
      const bullets = Array.isArray(parsed.data.bullets) ? (parsed.data.bullets as string[]).slice(0, 6) : [];
      const description = typeof parsed.data.description === "string" ? parsed.data.description : undefined;
      const keyMessage =
        typeof parsed.data.keyMessage === "string"
          ? String(parsed.data.keyMessage)
          : bullets.length
            ? bullets[0]
            : undefined;
      setSlides((prev) =>
        prev.map((s) => (s.slideIndex === idx ? { ...s, title, bullets, description, keyMessage } : s)),
      );
      setStatusText(`Generating slide ${idx} of ${request.slideCount}...`);
    };

    const onLayoutApplied = (ev: MessageEvent) => {
      const parsed = parseSsePayload(ev.data);
      if (!parsed) return;
      const idx = Number(parsed.data.slideIndex ?? 0);
      const layoutType = String(parsed.data.layoutType ?? "");
      const layoutPreset =
        layoutType === "image-left"
          ? "hero_split"
          : layoutType === "comparison"
            ? "three_cards"
            : layoutType === "timeline"
              ? "stats_split"
              : "title_bullets";
      setSlides((prev) =>
        prev.map((s) => (s.slideIndex === idx ? { ...s, layoutType, layoutPreset } : s)),
      );
      setStatusText(`Layout applied for slide ${idx}`);
    };

    const onPersisted = (ev: MessageEvent) => {
      const parsed = parseSsePayload(ev.data);
      if (!parsed) return;
      const idx = Number(parsed.data.slideIndex ?? 0);
      setSlides((prev) => prev.map((s) => (s.slideIndex === idx ? { ...s, persisted: true } : s)));
    };

    const onCompletedEvent = (ev: MessageEvent) => {
      const parsed = parseSsePayload(ev.data);
      if (!parsed) return;
      const pid = String(parsed.data.presentationId ?? presentationId ?? "");
      const jid = String(parsed.data.jobId ?? jobId ?? "");
      setIsStreaming(false);
      setStatusText("Completed");
      es.close();
      if (pid && jid) onCompleted({ presentationId: pid, jobId: jid });
      else onFallbackRequired("Stream completed but missing identifiers.");
    };

    const onFailed = (ev: MessageEvent) => {
      const parsed = parseSsePayload(ev.data);
      const msg = String(parsed?.data?.message ?? "Streaming generation failed.");
      setError(msg);
      setIsStreaming(false);
      es.close();
      onFallbackRequired(msg);
    };

    es.addEventListener("job_created", onJobCreated as EventListener);
    es.addEventListener("outline_generated", onOutline as EventListener);
    es.addEventListener("slide_generated", onSlideGenerated as EventListener);
    es.addEventListener("layout_applied", onLayoutApplied as EventListener);
    es.addEventListener("slide_persisted", onPersisted as EventListener);
    es.addEventListener("completed", onCompletedEvent as EventListener);
    es.addEventListener("failed", onFailed as EventListener);

    es.onerror = () => {
      if (!isStreaming) return;
      setError("Connection dropped during streaming generation.");
      es.close();
      onFallbackRequired("Connection dropped during streaming generation.");
    };

    return () => {
      es.close();
      esRef.current = null;
    };
  }, [request.userId, request.topic, request.slideCount, request.tone, request.templateKey]);

  function toApiSlideForStreaming(s: PreviewSlide): ApiSlide {
    const bullets = Array.isArray(s.bullets) ? s.bullets : [];
    const keyMessage = s.keyMessage ?? bullets[0] ?? "";
    return {
      id: `stream-${s.slideIndex}`,
      presentationId: request.userId,
      title: s.title,
      order: s.slideIndex,
      content: {
        bullets,
        description: s.description ?? "",
        keyMessage,
        references: [],
        gammaStyle: {
          layoutPreset: s.layoutPreset ?? "title_bullets",
        },
        generatedImageUrl: "",
      },
    };
  }

  return (
    <div className="rounded-3xl border border-white/10 bg-white/5 p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-white">Real-time generation</div>
          <div className="mt-1 text-xs text-zinc-300">{statusText}</div>
        </div>
        <div className="text-right">
          <div className="text-3xl font-black text-white">{progress}%</div>
          <div className="text-[11px] text-zinc-400">{isStreaming ? "Streaming" : "Done"}</div>
        </div>
      </div>

      <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-gradient-to-r from-yellow-300 via-yellow-200 to-yellow-400" style={{ width: `${progress}%` }} />
      </div>

      {presentationId && onOpenDraft ? (
        <button
          type="button"
          onClick={() => onOpenDraft(presentationId)}
          className="mt-4 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/15"
        >
          Open draft editor now
        </button>
      ) : null}

      <div ref={streamListRef} className="mt-4 grid max-h-[46vh] grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
        {slides.map((s) => (
          <div key={s.slideIndex} className={["rounded-2xl border border-white/10 bg-black/20 p-1", s.persisted ? "opacity-100" : "opacity-95"].join(" ")}>
            {/* Render the same Gamma preview component as the deck preview/editor. */}
            <GammaSlideRenderer
              slide={toApiSlideForStreaming(s)}
              theme={theme}
              isSelected={false}
              onSelect={() => {}}
              showChrome={false}
            />
          </div>
        ))}
      </div>

      {error ? <div className="mt-4 rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-xs text-red-200">{error}</div> : null}
    </div>
  );
}

