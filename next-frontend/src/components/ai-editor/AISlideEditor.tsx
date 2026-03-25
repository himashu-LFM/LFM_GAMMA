"use client";

import React, { useEffect, useMemo, useState } from "react";
import { PromptInput } from "./PromptInput";
import { ActionButtons, type AiEditAction } from "./ActionButtons";
import { LayoutButton } from "./LayoutButton";
import { updateSlide } from "@/lib/api";
import type { ApiSlide, SlideQualitySnapshot } from "@/lib/types";
import { useToast } from "@/components/common/ToastProvider";
import { ChartRenderer, type ChartPayload } from "@/components/charts/ChartRenderer";

type EditResponse =
  | { type: "content"; data: { title?: string; slideContentPatch: Record<string, unknown> } }
  | {
      type: "layout";
      data: {
        layoutType: string;
        gammaStylePatch: Record<string, unknown>;
        slideContentPatch: Record<string, unknown>;
      };
    }
  | { type: "image"; data: { imagePrompt: string; keywords: string[] } };

type SuggestionItem = {
  type: "content" | "design" | "visual" | "structure";
  message: string;
  action?: "improve" | "grammar" | "simplify" | "visual" | "layout";
};

type Props = {
  open: boolean;
  onClose: () => void;
  slide: ApiSlide;
  /** Called with a deep clone of the slide immediately before any AI-driven mutation (for Undo). */
  onBeforeAiSlideChange?: (previous: ApiSlide) => void;
  onOptimisticUpdate: (updated: ApiSlide) => void;
};

function buildRequestBody(args: {
  slideId: string;
  action: AiEditAction;
  userPrompt?: string;
  currentContent: unknown;
}) {
  return {
    slideId: args.slideId,
    action: args.action,
    userPrompt: args.userPrompt,
    currentContent: JSON.stringify(args.currentContent ?? {}),
  };
}

export function AISlideEditor({ open, onClose, slide, onBeforeAiSlideChange, onOptimisticUpdate }: Props) {
  const { push: pushToast } = useToast();
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [chartLoading, setChartLoading] = useState(false);
  const [imageLoading, setImageLoading] = useState(false);
  const [titleLoading, setTitleLoading] = useState(false);
  const [titleSuggestions, setTitleSuggestions] = useState<string[]>([]);
  const [titleConfidence, setTitleConfidence] = useState<number | null>(null);
  const [pipelineStatus, setPipelineStatus] = useState<string | null>(null);
  const [enforceStyle, setEnforceStyle] = useState(true);
  const [imageEditPrompt, setImageEditPrompt] = useState("");
  const [imageEditLoading, setImageEditLoading] = useState(false);
  const [qualityLoading, setQualityLoading] = useState(false);
  const [refineLoading, setRefineLoading] = useState(false);
  const [qualityCompare, setQualityCompare] = useState<{ before: SlideQualitySnapshot; after: SlideQualitySnapshot } | null>(
    null,
  );

  useEffect(() => {
    try {
      const v = localStorage.getItem("lf_enforce_image_style");
      if (v === "0") setEnforceStyle(false);
      if (v === "1") setEnforceStyle(true);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    setQualityCompare(null);
  }, [slide.id]);

  const currentContent = useMemo(() => slide.content ?? {}, [slide.content]);
  const chartData = (currentContent.chart ?? null) as ChartPayload | null;
  const generatedImageUrl = typeof currentContent.generatedImageUrl === "string" ? currentContent.generatedImageUrl : "";
  const generatedImageOptions = Array.isArray(currentContent.generatedImageOptions)
    ? (currentContent.generatedImageOptions as Array<{
        imageUrl: string;
        source: "search" | "generate";
        promptUsed: string;
        confidence?: number;
        similarity?: number;
        isBestMatch?: boolean;
      }>)
    : [];
  const generatedImageConfidence =
    typeof currentContent.generatedImageConfidence === "number" ? currentContent.generatedImageConfidence : null;

  if (!open) return null;

  async function callAiEdit(action: AiEditAction, userPrompt?: string): Promise<EditResponse> {
    const res = await fetch("/api/ai/edit-slide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        buildRequestBody({
          slideId: slide.id,
          action,
          userPrompt,
          currentContent,
        }),
      ),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(text || `AI edit failed (${res.status})`);
    }
    return (await res.json()) as EditResponse;
  }

  function applyPatchFromResponse(resp: EditResponse): ApiSlide {
    const base = slide;
    if (resp.type === "content") {
      const patch = resp.data.slideContentPatch ?? {};
      const nextContent = { ...base.content, ...patch };
      return {
        ...base,
        title: resp.data.title ?? base.title,
        content: nextContent,
      };
    }

    if (resp.type === "image") {
      const nextContent = {
        ...base.content,
        references: resp.data.keywords,
      };
      return {
        ...base,
        content: nextContent,
      };
    }

    // layout
    const gammaStyle = (base.content as any).gammaStyle ?? {};
    const nextGammaStyle = { ...gammaStyle, ...(resp.data.gammaStylePatch ?? {}) };
    const slideContentPatch = resp.data.slideContentPatch ?? {};
    const nextContent = {
      ...base.content,
      ...slideContentPatch,
      gammaStyle: nextGammaStyle,
    };

    return {
      ...base,
      content: nextContent,
    };
  }

  async function runEdit(action: AiEditAction, userPrompt?: string) {
    if (loading) return;
    setLoading(true);
    pushToast({ variant: "info", title: "AI is updating slide…", message: "Applying your edits." });

    try {
      const resp = await callAiEdit(action, userPrompt);
      const optimistic = applyPatchFromResponse(resp);

      onBeforeAiSlideChange?.(JSON.parse(JSON.stringify(slide)) as ApiSlide);

      // Optimistic UI first.
      onOptimisticUpdate(optimistic);

      // Persist in background (no UI lock after AI response).
      void updateSlide({
        slideId: slide.id,
        title: optimistic.title !== slide.title ? optimistic.title : undefined,
        content: optimistic.content as Record<string, unknown>,
      });

      pushToast({ variant: "success", title: "Slide updated", message: "Your slide was updated." });
      onClose();
      setPrompt("");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      pushToast({ variant: "error", title: "AI edit failed", message: msg });
    } finally {
      setLoading(false);
    }
  }

  async function fetchSuggestions() {
    if (suggesting) return;
    setSuggesting(true);
    try {
      const res = await fetch("/api/ai/suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slideContent: {
            title: slide.title,
            bullets: Array.isArray(currentContent.bullets) ? currentContent.bullets : [],
          },
        }),
      });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `Suggestions failed (${res.status})`);
      const json = (await res.json()) as { success: boolean; data?: { suggestions: SuggestionItem[] } };
      setSuggestions(json.data?.suggestions ?? []);
      pushToast({ variant: "success", title: "Suggestions ready", message: "AI reviewed this slide." });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      pushToast({ variant: "error", title: "Suggestions failed", message: msg });
    } finally {
      setSuggesting(false);
    }
  }

  async function generateChart() {
    if (chartLoading) return;
    setChartLoading(true);
    try {
      const text = [slide.title, ...(Array.isArray(currentContent.bullets) ? currentContent.bullets : []), String(currentContent.description ?? "")]
        .filter(Boolean)
        .join("\n");

      const res = await fetch("/api/ai/generate-chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slideId: slide.id, slideContent: text }),
      });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `Chart generation failed (${res.status})`);
      const json = (await res.json()) as { success: true; data: ChartPayload };

      onBeforeAiSlideChange?.(JSON.parse(JSON.stringify(slide)) as ApiSlide);
      const optimistic: ApiSlide = { ...slide, content: { ...currentContent, chart: json.data } };
      onOptimisticUpdate(optimistic);
      void updateSlide({ slideId: slide.id, content: optimistic.content as Record<string, unknown> });
      pushToast({ variant: "success", title: "Chart created", message: "Chart added to this slide." });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      pushToast({ variant: "error", title: "Chart failed", message: msg });
    } finally {
      setChartLoading(false);
    }
  }

  async function generateImage() {
    if (imageLoading) return;
    setImageLoading(true);
    setPipelineStatus("Embeddings + deck style profile → semantic rank → crop & layout…");
    pushToast({
      variant: "info",
      title: "AI analyzing slide…",
      message: "Intent → queries → fetch → embedding rank → style filter → crop.",
    });
    try {
      const slideContent = [slide.title, ...(Array.isArray(currentContent.bullets) ? currentContent.bullets : [])]
        .filter(Boolean)
        .join("\n");

      const res = await fetch("/api/ai/generate-image-advanced", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slideId: slide.id,
          slideContent,
          persist: true,
          enforceStyleConsistency: enforceStyle,
          processImages: true,
        }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text.slice(0, 500) || `Image pipeline failed (${res.status})`);
      let raw: {
        success?: boolean;
        action?: "ok" | "skip";
        reason?: string;
        styleProfile?: { style?: string; tone?: string; colorPalette?: string[] };
        images?: Array<{
          url: string;
          originalUrl?: string;
          confidence: number;
          similarity?: number;
          source: string;
          score: number;
          reason: string;
          isBestMatch?: boolean;
        }>;
        promptUsed?: string;
        visualIntent?: { visualType?: string; primarySubject?: string };
      };
      try {
        raw = JSON.parse(text) as typeof raw;
      } catch {
        throw new Error("Invalid response from image pipeline");
      }

      if (raw.action === "skip" || !raw.images?.length) {
        setPipelineStatus(raw.reason ?? "No image returned.");
        pushToast({
          variant: "info",
          title: "No image selected",
          message: raw.reason ?? "Pipeline skipped or no candidate passed the quality bar.",
        });
        return;
      }

      onBeforeAiSlideChange?.(JSON.parse(JSON.stringify(slide)) as ApiSlide);

      const mappedOptions = raw.images.map((img, idx) => ({
        imageUrl: img.url,
        source: img.source === "ai" ? ("generate" as const) : ("search" as const),
        promptUsed: img.reason.slice(0, 220),
        confidence: img.confidence,
        similarity: img.similarity,
        originalUrl: img.originalUrl,
        croppedUrl: img.url,
        isBestMatch: img.isBestMatch ?? idx === 0,
      }));

      const topConfidence = raw.images[0]?.confidence ?? 0.75;

      const optimistic: ApiSlide = {
        ...slide,
        content: {
          ...currentContent,
          generatedImageUrl: raw.images[0]?.url ?? generatedImageUrl,
          generatedImagePrompt: raw.promptUsed ?? "",
          generatedImageOptions: mappedOptions,
          generatedImageConfidence: topConfidence,
          generatedImageStrategy: {
            action: raw.images.some((i) => i.source === "ai") ? "generate" : "search",
            reason: `Advanced pipeline (${raw.visualIntent?.visualType ?? "mixed"})`,
          },
          references: raw.promptUsed ? [raw.promptUsed] : [],
        },
      };
      onOptimisticUpdate(optimistic);
      void updateSlide({ slideId: slide.id, content: optimistic.content as Record<string, unknown> });
      setPipelineStatus(
        [
          raw.visualIntent?.primarySubject
            ? `Intent: ${raw.visualIntent.visualType ?? "?"} — ${raw.visualIntent.primarySubject}`
            : null,
          raw.styleProfile?.tone ? `Deck style: ${raw.styleProfile.style ?? "?"} / ${raw.styleProfile.tone}` : null,
        ]
          .filter(Boolean)
          .join(" · ") || null,
      );
      pushToast({
        variant: "success",
        title: "Ranked image options ready",
        message: `Top match ${(topConfidence * 100).toFixed(0)}% — pick a thumbnail or Regenerate.`,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setPipelineStatus(null);
      pushToast({ variant: "error", title: "Image failed", message: msg });
    } finally {
      setImageLoading(false);
    }
  }

  async function editImageWithAgent() {
    if (imageEditLoading) return;
    const promptText = imageEditPrompt.trim();
    if (!promptText) {
      pushToast({ variant: "info", title: "Add an edit instruction", message: "Example: make crowd more vivid, keep player sharp." });
      return;
    }
    setImageEditLoading(true);
    setPipelineStatus("Applying image edit instruction with visual-intent agents...");
    pushToast({
      variant: "info",
      title: "Editing image with AI…",
      message: "Using your instruction to regenerate and re-rank image options.",
    });
    try {
      const seedBullets = Array.isArray(currentContent.bullets) ? currentContent.bullets.map(String) : [];
      const guidedSlideContent = [
        slide.title,
        ...seedBullets.slice(0, 8),
        `Image edit instruction: ${promptText}`,
      ]
        .filter(Boolean)
        .join("\n");

      const res = await fetch("/api/ai/generate-image-advanced", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slideId: slide.id,
          slideContent: guidedSlideContent,
          persist: true,
          enforceStyleConsistency: enforceStyle,
          processImages: true,
        }),
      });

      const text = await res.text();
      if (!res.ok) throw new Error(text.slice(0, 500) || `Image edit failed (${res.status})`);

      const raw = JSON.parse(text) as {
        action?: "ok" | "skip";
        reason?: string;
        promptUsed?: string;
        visualIntent?: { visualType?: string; primarySubject?: string };
        images?: Array<{
          url: string;
          originalUrl?: string;
          confidence: number;
          similarity?: number;
          source: string;
          isBestMatch?: boolean;
        }>;
      };

      if (raw.action === "skip" || !raw.images?.length) {
        const reason = raw.reason ?? "No candidate passed the quality threshold.";
        setPipelineStatus(reason);
        pushToast({ variant: "info", title: "No edited image selected", message: reason });
        return;
      }

      onBeforeAiSlideChange?.(JSON.parse(JSON.stringify(slide)) as ApiSlide);
      const mappedOptions = raw.images.map((img, idx) => ({
        imageUrl: img.url,
        source: img.source === "ai" ? ("generate" as const) : ("search" as const),
        promptUsed: (raw.promptUsed ?? promptText).slice(0, 220),
        confidence: img.confidence,
        similarity: img.similarity,
        originalUrl: img.originalUrl,
        croppedUrl: img.url,
        isBestMatch: img.isBestMatch ?? idx === 0,
      }));

      const optimistic: ApiSlide = {
        ...slide,
        content: {
          ...currentContent,
          generatedImageUrl: raw.images[0]?.url ?? generatedImageUrl,
          generatedImagePrompt: raw.promptUsed ?? promptText,
          generatedImageOptions: mappedOptions,
          generatedImageConfidence: raw.images[0]?.confidence ?? 0.75,
          generatedImageStrategy: {
            action: raw.images.some((i) => i.source === "ai") ? "generate" : "search",
            reason: `Edited with instruction: ${promptText.slice(0, 120)}`,
          },
          references: raw.promptUsed ? [raw.promptUsed] : [],
        },
      };
      onOptimisticUpdate(optimistic);
      void updateSlide({ slideId: slide.id, content: optimistic.content as Record<string, unknown> });
      setImageEditPrompt("");
      setPipelineStatus(
        raw.visualIntent?.primarySubject
          ? `Edited intent: ${raw.visualIntent.visualType ?? "?"} — ${raw.visualIntent.primarySubject}`
          : "Image updated using your edit instruction.",
      );
      pushToast({ variant: "success", title: "Image updated", message: "Preview and export will use this image." });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setPipelineStatus(null);
      pushToast({ variant: "error", title: "Image edit failed", message: msg });
    } finally {
      setImageEditLoading(false);
    }
  }

  async function runQualityEnhance() {
    if (qualityLoading) return;
    setQualityLoading(true);
    pushToast({
      variant: "info",
      title: "Enhancing slide quality…",
      message: "Gamma-level pass: title, bullets, highlight, layout hints, scores.",
    });
    try {
      const res = await fetch(`/api/slides/${slide.id}/quality-enhance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tone: "professional" }),
      });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `Quality enhance failed (${res.status})`);
      const json = (await res.json()) as {
        before: SlideQualitySnapshot;
        after: SlideQualitySnapshot;
        slide: { id: string; title: string; order: number; content: Record<string, unknown> };
      };
      onBeforeAiSlideChange?.(JSON.parse(JSON.stringify(slide)) as ApiSlide);
      const optimistic: ApiSlide = {
        ...slide,
        title: json.slide.title,
        content: { ...(json.slide.content as ApiSlide["content"]) },
      };
      onOptimisticUpdate(optimistic);
      setQualityCompare({ before: json.before, after: json.after });
      pushToast({
        variant: "success",
        title: "Slide enhanced",
        message: "Review before/after below. Use Undo in the deck if you want the previous version.",
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      pushToast({ variant: "error", title: "Quality enhance failed", message: msg });
    } finally {
      setQualityLoading(false);
    }
  }

  async function runSlideRefine() {
    if (refineLoading) return;
    setRefineLoading(true);
    pushToast({
      variant: "info",
      title: "Refining slide…",
      message: "Critic review + targeted edits (one fast pass).",
    });
    try {
      const res = await fetch(`/api/slides/${slide.id}/refine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ minScore: 8, maxIters: 1 }),
      });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `Slide refine failed (${res.status})`);
      const json = (await res.json()) as {
        before: SlideQualitySnapshot;
        after: SlideQualitySnapshot;
        slide: { id: string; title: string; order: number; content: Record<string, unknown> };
      };
      onBeforeAiSlideChange?.(JSON.parse(JSON.stringify(slide)) as ApiSlide);
      const optimistic: ApiSlide = {
        ...slide,
        title: json.slide.title,
        content: { ...(json.slide.content as ApiSlide["content"]) },
      };
      onOptimisticUpdate(optimistic);
      setQualityCompare({ before: json.before, after: json.after });
      pushToast({
        variant: "success",
        title: "Slide refined",
        message: "Weak parts improved while keeping strong parts intact.",
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      pushToast({ variant: "error", title: "Slide refine failed", message: msg });
    } finally {
      setRefineLoading(false);
    }
  }

  async function improveTitle() {
    if (titleLoading) return;
    setTitleLoading(true);
    try {
      const context = [String(currentContent.keyMessage ?? ""), ...(Array.isArray(currentContent.bullets) ? currentContent.bullets : [])]
        .filter(Boolean)
        .join("\n");
      const res = await fetch("/api/ai/rewrite-title", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: slide.title,
          context,
          tone: "professional",
        }),
      });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `Title rewrite failed (${res.status})`);
      const json = (await res.json()) as {
        rewrittenTitle: string;
        styleUsed: string;
        confidence: number;
        variations?: string[];
      };
      const vars = Array.isArray(json.variations) && json.variations.length > 0 ? json.variations.slice(0, 3) : [json.rewrittenTitle];
      setTitleSuggestions(vars);
      setTitleConfidence(json.confidence);
      pushToast({ variant: "success", title: "Title suggestions ready", message: `Confidence ${(json.confidence * 100).toFixed(0)}%` });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      pushToast({ variant: "error", title: "Title rewrite failed", message: msg });
    } finally {
      setTitleLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
      <button
        type="button"
        className="absolute inset-0 bg-black/70"
        aria-label="Close"
        onClick={() => (loading ? null : onClose())}
      />
      <div
        role="dialog"
        aria-modal="true"
        className="relative z-10 max-h-[92vh] w-full max-w-4xl overflow-hidden rounded-2xl border border-zinc-700/80 bg-zinc-950 p-6 text-zinc-100 shadow-2xl transition-all"
      >
        <div className="grid gap-6 md:grid-cols-[1.2fr,0.8fr]">
          <div>
            <div className="text-sm font-bold">Edit this slide</div>
            <div className="mt-1 text-xs text-zinc-500 line-clamp-1">{slide.title}</div>

            <PromptInput value={prompt} onChange={setPrompt} loading={loading} onSend={() => runEdit("custom", prompt)} />

            <LayoutButton onLayout={() => runEdit("layout")} loading={loading} />

            <ActionButtons
              loading={loading}
              onAction={(a) => {
                if (a === "layout" || a === "custom") return;
                void runEdit(a);
              }}
            />

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void fetchSuggestions()}
                disabled={suggesting}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs hover:bg-zinc-800 disabled:opacity-60"
              >
                {suggesting ? "Analyzing..." : "Smart Suggestions"}
              </button>
              <button
                type="button"
                onClick={() => void generateChart()}
                disabled={chartLoading}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs hover:bg-zinc-800 disabled:opacity-60"
              >
                {chartLoading ? "Generating chart..." : "Generate Chart"}
              </button>
              <button
                type="button"
                onClick={() => void generateImage()}
                disabled={imageLoading}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs hover:bg-zinc-800 disabled:opacity-60"
              >
                {imageLoading ? "AI analyzing slide…" : "Generate Image"}
              </button>
              <button
                type="button"
                onClick={() => void generateImage()}
                disabled={imageLoading}
                className="rounded-lg border border-violet-700/60 bg-violet-950/40 px-3 py-2 text-xs hover:bg-violet-900/50 disabled:opacity-60"
              >
                {imageLoading ? "…" : "Regenerate"}
              </button>
              <button
                type="button"
                onClick={() => void improveTitle()}
                disabled={titleLoading}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs hover:bg-zinc-800 disabled:opacity-60"
              >
                {titleLoading ? "Rewriting title..." : "Improve Title"}
              </button>
              <button
                type="button"
                onClick={() => void runQualityEnhance()}
                disabled={qualityLoading}
                className="rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-xs font-medium text-amber-100 hover:bg-amber-900/45 disabled:opacity-60"
              >
                {qualityLoading ? "Enhancing quality…" : "Enhance slide quality"}
              </button>
              <button
                type="button"
                onClick={() => void runSlideRefine()}
                disabled={refineLoading}
                className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 px-3 py-2 text-xs font-medium text-emerald-100 hover:bg-emerald-900/45 disabled:opacity-60"
              >
                {refineLoading ? "Refining…" : "Refine this slide"}
              </button>
            </div>

            <label className="mt-3 flex cursor-pointer items-center gap-2 text-[11px] text-zinc-400">
              <input
                type="checkbox"
                checked={enforceStyle}
                onChange={(e) => {
                  const next = e.target.checked;
                  setEnforceStyle(next);
                  try {
                    localStorage.setItem("lf_enforce_image_style", next ? "1" : "0");
                  } catch {
                    /* ignore */
                  }
                }}
                className="rounded border-zinc-600 bg-zinc-900"
              />
              Keep consistent deck style (embedding match + style profile)
            </label>

            {qualityCompare ? (
              <div className="mt-4 rounded-xl border border-amber-900/50 bg-amber-950/20 p-3">
                <div className="text-xs font-semibold text-amber-200">Quality: before → after</div>
                <div className="mt-2 grid gap-3 md:grid-cols-2">
                  <QualityCompareColumn label="Before" snap={qualityCompare.before} />
                  <QualityCompareColumn label="After" snap={qualityCompare.after} accent="amber" />
                </div>
                <div className="mt-3 space-y-1 border-t border-amber-900/40 pt-2">
                  <QualityScoreRow
                    label="Overall"
                    before={qualityCompare.before.qualityScore}
                    after={qualityCompare.after.qualityScore}
                  />
                  <QualityScoreRow
                    label="Clarity"
                    before={qualityCompare.before.qualityClarity}
                    after={qualityCompare.after.qualityClarity}
                  />
                  <QualityScoreRow
                    label="Engagement"
                    before={qualityCompare.before.qualityEngagement}
                    after={qualityCompare.after.qualityEngagement}
                  />
                  <QualityScoreRow
                    label="Visual balance"
                    before={qualityCompare.before.qualityVisualBalance}
                    after={qualityCompare.after.qualityVisualBalance}
                  />
                </div>
              </div>
            ) : null}

            {titleSuggestions.length > 0 ? (
              <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-zinc-200">Title Suggestions</div>
                  {titleConfidence !== null ? (
                    <div className="text-[11px] text-zinc-400">Confidence {(titleConfidence * 100).toFixed(0)}%</div>
                  ) : null}
                </div>
                <div className="mt-2 space-y-2">
                  {titleSuggestions.map((t, idx) => (
                    <button
                      key={`${t}-${idx}`}
                      type="button"
                      className="w-full rounded-lg border border-zinc-700/70 bg-zinc-900 px-2 py-2 text-left text-xs text-zinc-200 hover:bg-zinc-800"
                      onClick={() => {
                        onBeforeAiSlideChange?.(JSON.parse(JSON.stringify(slide)) as ApiSlide);
                        const optimistic: ApiSlide = { ...slide, title: t, content: { ...currentContent } };
                        onOptimisticUpdate(optimistic);
                        void updateSlide({ slideId: slide.id, title: t });
                        pushToast({ variant: "success", title: "Title updated", message: "Applied improved title." });
                      }}
                    >
                      <span className="font-semibold text-zinc-400 mr-2">#{idx + 1}</span>
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {chartData ? <div className="mt-4"><ChartRenderer chart={chartData} /></div> : null}
            {pipelineStatus ? (
              <div className="mt-3 rounded-lg border border-zinc-800 bg-zinc-900/40 px-2 py-1.5 text-[11px] text-zinc-500">{pipelineStatus}</div>
            ) : null}
            {generatedImageUrl ? (
              <div className="mt-4">
                <div className="mb-2 text-xs font-semibold text-zinc-200">Image options (ranked)</div>
                <div className="mb-2 rounded-lg border border-zinc-700/70 bg-zinc-900/60 p-2">
                  <div className="text-[11px] text-zinc-300">Edit current image with AI agent</div>
                  <div className="mt-2 flex gap-2">
                    <input
                      value={imageEditPrompt}
                      onChange={(e) => setImageEditPrompt(e.target.value)}
                      placeholder="e.g. Make crowd more dynamic, keep Kohli sharp."
                      className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 outline-none focus:ring-2 focus:ring-amber-400/40"
                    />
                    <button
                      type="button"
                      onClick={() => void editImageWithAgent()}
                      disabled={imageEditLoading}
                      className="rounded-md border border-amber-700/70 bg-amber-950/50 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-900/60 disabled:opacity-60"
                    >
                      {imageEditLoading ? "Applying…" : "Apply edit"}
                    </button>
                  </div>
                </div>
                {generatedImageConfidence !== null ? (
                  <div className="mb-2 text-[11px] text-zinc-400">Top rank score: {(generatedImageConfidence * 100).toFixed(0)}%</div>
                ) : null}
                <img
                  src={generatedImageUrl}
                  alt="Generated slide visual"
                  loading="lazy"
                  className="h-48 w-full rounded-xl border border-zinc-700/60 object-cover transition-opacity duration-300 ease-out"
                />
                {generatedImageOptions.length > 0 ? (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {generatedImageOptions.slice(0, 3).map((opt, idx) => (
                      <button
                        key={`${opt.imageUrl}-${idx}`}
                        type="button"
                        className="relative rounded-lg border border-zinc-700/60 p-1 text-left transition-colors hover:border-emerald-500/50"
                        onClick={() => {
                          onBeforeAiSlideChange?.(JSON.parse(JSON.stringify(slide)) as ApiSlide);
                          const optimistic: ApiSlide = {
                            ...slide,
                            content: {
                              ...currentContent,
                              generatedImageUrl: opt.imageUrl,
                              generatedImageOptions,
                              generatedImageConfidence:
                                typeof opt.confidence === "number"
                                  ? opt.confidence
                                  : (generatedImageConfidence ?? undefined),
                            },
                          };
                          onOptimisticUpdate(optimistic);
                          void updateSlide({ slideId: slide.id, content: optimistic.content as Record<string, unknown> });
                          void fetch("/api/ai/image-selection-feedback", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              slideId: slide.id,
                              selectedUrl: opt.imageUrl,
                              rankScore: opt.confidence,
                            }),
                          }).catch(() => {});
                          pushToast({ variant: "success", title: "Image selected", message: `Option ${idx + 1} applied.` });
                        }}
                      >
                        {opt.isBestMatch || idx === 0 ? (
                          <span className="absolute left-1 top-1 z-10 rounded bg-amber-500/95 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-black shadow">
                            Best match
                          </span>
                        ) : null}
                        <img
                          src={opt.imageUrl}
                          alt={`Option ${idx + 1}`}
                          loading="lazy"
                          className="h-16 w-full rounded-md object-cover transition-transform duration-300 ease-out hover:brightness-110"
                        />
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-zinc-400">
                          <span>{opt.source}</span>
                          <span className="flex items-center gap-1">
                            {typeof opt.similarity === "number" ? (
                              <span className="rounded bg-zinc-800/80 px-1 font-mono text-sky-300/90" title="Semantic similarity">
                                sem {(opt.similarity * 100).toFixed(0)}%
                              </span>
                            ) : null}
                            {typeof opt.confidence === "number" ? (
                              <span className="rounded bg-zinc-800 px-1 font-mono text-emerald-300/90">
                                {(opt.confidence * 100).toFixed(0)}%
                              </span>
                            ) : null}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="max-h-[78vh] overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Suggestions</div>
            <div className="mt-3 max-h-[62vh] space-y-2 overflow-y-auto pr-1">
              {suggestions.length === 0 ? (
                <div className="text-xs text-zinc-500">No suggestions yet. Click Smart Suggestions.</div>
              ) : (
                suggestions.map((s, idx) => (
                  <div key={`${s.type}-${idx}`} className="rounded-lg border border-zinc-700/70 bg-zinc-900 p-2">
                    <div className="text-[11px] uppercase tracking-wide text-zinc-500">{s.type}</div>
                    <div className="mt-1 text-xs text-zinc-200">{s.message}</div>
                    {s.action ? (
                      <button
                        type="button"
                        className="mt-2 rounded-md border border-zinc-700 px-2 py-1 text-[11px] hover:bg-zinc-800"
                        onClick={() => {
                          if (!s.action) return;
                          void runEdit(s.action);
                        }}
                      >
                        Apply
                      </button>
                    ) : null}
                  </div>
                ))
              )}
            </div>
            <p className="mt-4 text-[11px] leading-relaxed text-zinc-500">
              OpenAI embeddings for semantic match, deck style profile, Sharp crop/WebP, then layout-aware placement metadata.
            </p>
          </div>
        </div>

        {loading ? <div className="mt-3 text-[11px] text-zinc-400">AI is updating slide…</div> : null}
      </div>
    </div>
  );
}

function QualityScoreRow({
  label,
  before,
  after,
}: {
  label: string;
  before?: number;
  after?: number;
}) {
  if (before == null && after == null) return null;
  const deltaNum = before != null && after != null ? after - before : null;
  const delta = deltaNum != null ? `${deltaNum >= 0 ? "+" : ""}${deltaNum.toFixed(1)}` : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-300">
      <span className="text-zinc-500">{label}</span>
      <span className="font-mono tabular-nums">
        {before != null ? before.toFixed(1) : "—"} → {after != null ? after.toFixed(1) : "—"}
        {delta != null && before != null && after != null ? (
          <span className={after >= before ? "ml-1 text-emerald-400" : "ml-1 text-rose-300"}>({delta})</span>
        ) : null}
      </span>
    </div>
  );
}

function QualityCompareColumn({
  label,
  snap,
  accent,
}: {
  label: string;
  snap: SlideQualitySnapshot;
  accent?: "amber";
}) {
  const border = accent === "amber" ? "border-amber-800/60" : "border-zinc-700/80";
  return (
    <div className={`rounded-lg border ${border} bg-zinc-950/60 p-2`}>
      <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-1 line-clamp-3 text-xs font-semibold text-zinc-100">{snap.title}</div>
      {snap.subtitle ? (
        <div className="mt-1 line-clamp-2 text-[11px] text-zinc-400">{snap.subtitle}</div>
      ) : null}
      <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-zinc-300">
        {snap.bullets.slice(0, 5).map((b, i) => (
          <li key={i} className="line-clamp-2">
            {b}
          </li>
        ))}
      </ul>
      {snap.highlight || snap.keyMessage ? (
        <div className="mt-2 border-l-2 border-amber-700/50 pl-2 text-[11px] font-medium leading-snug text-zinc-200 line-clamp-3">
          {snap.highlight ?? snap.keyMessage}
        </div>
      ) : null}
    </div>
  );
}

