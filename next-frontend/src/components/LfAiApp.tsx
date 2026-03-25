'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LogoHeader } from "./LogoHeader";
import { GammaSlideRenderer } from "./gamma/GammaSlideRenderer";
import { SlideCustomizePopover } from "./gamma/SlideCustomizePopover";
import { AISlideEditor } from "./ai-editor/AISlideEditor";
import { getMergedGammaStyle } from "@/lib/gammaDefaults";
import type { GammaSlideStyle } from "@/lib/gammaTypes";
import {
  createPresentation,
  generatePresentation,
  getJob,
  getPresentation,
  listUserPresentations,
  updateSlide,
  applyPremiumDeck,
  type PresentationSummary,
} from "@/lib/api";
import type { ApiPresentation, ApiSlide, ApiJob, SlideContent } from "@/lib/types";
import { TEMPLATE_CARDS } from "@/lib/templates";
import { AntigravityBg } from "./AntigravityBg";
import { clearStoredUser, getStoredUser } from "@/lib/auth";
import { useToast } from "@/components/common/ToastProvider";
import { StreamingViewer } from "@/components/streaming/StreamingViewer";
import { useTheme } from "@/context/ThemeContext";
import { ChartRenderer, type ChartPayload } from "@/components/charts/ChartRenderer";

type View = "home" | "generating" | "editor";

type User = { userId: string; email: string; name?: string };
type StreamRequest = {
  userId: string;
  topic: string;
  tone?: "professional" | "casual" | "educational";
  slideCount: number;
  templateKey?: string;
};

const CARD_COUNT_OPTIONS: Array<{ value: number; tier?: "PLUS" | "PRO" | "ULTRA" }> = [
  { value: 1 },
  { value: 2 },
  { value: 3 },
  { value: 4 },
  { value: 5 },
  { value: 6 },
  { value: 7 },
  { value: 8 },
  { value: 9 },
  { value: 10 },
  { value: 15 },
  { value: 20 },
  { value: 25 },
  { value: 30 },
  { value: 40 },
  { value: 50 },
  { value: 75 }
];

const SAMPLE_PROMPT_POOL = [
  "Lecture about frogs for inquisitive second graders",
  "Conducting market analysis and providing strategic recommendations for business growth",
  "Seminar on the future of artificial intelligence in healthcare",
  "Creating a marketing campaign for a non-profit organization",
  "How to land your first internship",
  "Editing and refining creative projects such as videos or artwork",
  "Climate adaptation strategy for coastal cities by 2035",
  "Beginner guide to personal finance for college students",
  "Roadmap for launching a SaaS product in 90 days",
  "Future of electric mobility and charging infrastructure",
  "Cybersecurity awareness training for remote teams",
  "How storytelling improves product design and user adoption",
];

const CHART_SAMPLE_DATASETS: Array<{ label: string; text: string }> = [
  {
    label: "Quarterly revenue",
    text: ["Q1: 120", "Q2: 180", "Q3: 165", "Q4: 210"].join("\n"),
  },
  {
    label: "Website traffic",
    text: ["Jan: 8200", "Feb: 9400", "Mar: 10150", "Apr: 11800", "May: 12600"].join("\n"),
  },
  {
    label: "Market share",
    text: ["Product A: 42", "Product B: 27", "Product C: 18", "Product D: 13"].join("\n"),
  },
];

const MANUAL_CHART_TYPES: Array<{ value: ChartPayload["chartType"]; label: string }> = [
  { value: "bar", label: "Bar" },
  { value: "horizontal_bar", label: "Horizontal Bar" },
  { value: "line", label: "Line" },
  { value: "area", label: "Area" },
  { value: "stacked_area", label: "Stacked Area" },
  { value: "pie", label: "Pie" },
  { value: "donut", label: "Donut" },
  { value: "stacked_bar", label: "Stacked Bar" },
];

function toSupportedSlideCount(n: number): number {
  return Math.max(3, Math.min(30, n));
}

/** Blend two #RRGGBB colors (for muted key line vs body). */
function mixHexWithHex(a: string, b: string, weightB: number): string {
  const parse = (h: string) => {
    const x = h.replace("#", "").trim().padEnd(6, "0").slice(0, 6);
    return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16));
  };
  const A = parse(a);
  const B = parse(b);
  const w = Math.max(0, Math.min(1, weightB));
  const u = 1 - w;
  return `#${A.map((v, i) => Math.round(u * v + w * B[i]!).toString(16).padStart(2, "0")).join("")}`;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function downloadChartAsPng(containerId: string, fileNameBase: string) {
  const root = document.getElementById(containerId);
  const svg = root?.querySelector("svg");
  if (!svg) throw new Error("Chart SVG not found.");

  const cloned = svg.cloneNode(true) as SVGElement;
  cloned.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const viewBox = cloned.getAttribute("viewBox");
  const rect = svg.getBoundingClientRect();
  const width = Math.max(900, Math.round((rect.width || 450) * 2));
  const height = Math.max(500, Math.round((rect.height || 250) * 2));
  if (!viewBox) cloned.setAttribute("viewBox", `0 0 ${width} ${height}`);

  const svgText = new XMLSerializer().serializeToString(cloned);
  const img = new Image();
  img.decoding = "async";
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;

  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to render chart image."));
    img.src = dataUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable.");
  ctx.fillStyle = "#0b0f1a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const pngUrl = canvas.toDataURL("image/png");
  const a = document.createElement("a");
  a.href = pngUrl;
  a.download = `${fileNameBase.replace(/[<>:"/\\|?*]+/g, "_") || "chart"}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function pollJob(jobId: string, opts?: { timeoutMs?: number }) {
  const timeoutMs = opts?.timeoutMs ?? 240000; // 4 minutes
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const job = await getJob(jobId);
    if (job.status === "COMPLETED" || job.status === "FAILED") return job;
    await sleep(2000);
  }

  throw new Error("Job polling timed out.");
}

function bulletsToText(bullets: string[] | undefined) {
  return (bullets ?? []).join("\n");
}

function textToBullets(text: string) {
  return text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 8);
}

function extractSlideFields(slide: ApiSlide | null) {
  const c = slide?.content ?? {};
  const bullets = Array.isArray(c.bullets) ? (c.bullets as string[]) : [];
  return {
    title: slide?.title ?? "",
    bulletsText: bulletsToText(bullets),
    keyMessage: typeof c.keyMessage === "string" ? c.keyMessage : "",
    speakerNotes: typeof c.speakerNotes === "string" ? c.speakerNotes : "",
  };
}

export function LfAiApp({
  initialPresentationId = null,
  resumeOnLoadDefault = true,
}: {
  initialPresentationId?: string | null;
  resumeOnLoadDefault?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { push: pushToast } = useToast();
  const { currentTheme, setTheme, themes } = useTheme();
  const [view, setView] = useState<View>("home");

  /** Wait for client + session (same storage key as `/` sign-in). */
  const [appReady, setAppReady] = useState(false);

  const [user, setUser] = useState<User | null>(null);

  const [cardType, setCardType] = useState<"Presentation" | "Webpage" | "Document" | "Social" | "Graphic">(
    "Presentation",
  );
  const [cardsCount, setCardsCount] = useState(10);
  const [templateName, setTemplateName] = useState<string>(TEMPLATE_CARDS[0]?.key ?? "gammaDefault");
  const [language, setLanguage] = useState("English (US)");
  const [themePickerOpen, setThemePickerOpen] = useState(false);

  const [prompt, setPrompt] = useState("");
  const [samplePrompts, setSamplePrompts] = useState<string[]>(() => SAMPLE_PROMPT_POOL.slice(0, 6));
  const [fileExtracting, setFileExtracting] = useState(false);
  const [uploadDragActive, setUploadDragActive] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const [chartPrompt, setChartPrompt] = useState("");
  const [chartFile, setChartFile] = useState<File | null>(null);
  const [chartGenerating, setChartGenerating] = useState(false);
  const [pptStarting, setPptStarting] = useState(false);
  const [generatedChart, setGeneratedChart] = useState<(ChartPayload & { id?: string }) | null>(null);
  const [manualChartType, setManualChartType] = useState<ChartPayload["chartType"] | "">("");
  const chartInputRef = useRef<HTMLInputElement | null>(null);
  const [presentation, setPresentation] = useState<ApiPresentation | null>(null);
  const [selectedSlideId, setSelectedSlideId] = useState<string | null>(null);

  const [draftTitle, setDraftTitle] = useState("");
  const [draftBulletsText, setDraftBulletsText] = useState("");
  const [draftKeyMessage, setDraftKeyMessage] = useState("");
  const [draftSpeakerNotes, setDraftSpeakerNotes] = useState("");

  const [error, setError] = useState<string | null>(null);

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [aiUndoStack, setAiUndoStack] = useState<{ slideId: string; slide: ApiSlide }[]>([]);
  const [showSlideRail, setShowSlideRail] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [aiEditOpen, setAiEditOpen] = useState(false);
  const [loadingPremiumSample, setLoadingPremiumSample] = useState(false);
  const [streamRequest, setStreamRequest] = useState<StreamRequest | null>(null);

  /** Decks owned by user (from DB). Used after sign-in to resume work. */
  const [deckSummaries, setDeckSummaries] = useState<PresentationSummary[]>([]);
  const [loadingDecks, setLoadingDecks] = useState(true);
  /** When true, open most recently active deck once after load. False after user goes "home" without signing out. */
  const [resumeOnLoad, setResumeOnLoad] = useState(resumeOnLoadDefault);
  const [openingResume, setOpeningResume] = useState(false);
  const [openedFromRoute, setOpenedFromRoute] = useState(false);

  const slides = presentation?.slides ?? [];
  const selectedTemplate = useMemo(
    () => TEMPLATE_CARDS.find((t) => t.key === templateName) ?? TEMPLATE_CARDS[0],
    [templateName],
  );
  const selectedSlide = useMemo(() => {
    if (!selectedSlideId) return null;
    return slides.find((s) => s.id === selectedSlideId) ?? null;
  }, [selectedSlideId, slides]);

  /** Premium Gamma-style dark canvas for both home and editor. */
  const isDark = view === "home" || view === "editor" || view === "generating";

  const inputClass = isDark
    ? "bg-black/35 border-white/10 text-zinc-100"
    : "bg-white border-black/10 text-zinc-900";
  const inputBorderClass = isDark ? "border-white/10" : "border-black/10";

  const textPrimary = isDark ? "text-zinc-100" : "text-zinc-900";
  const textSecondary = isDark ? "text-zinc-300" : "text-zinc-600";
  const textMuted = isDark ? "text-zinc-400" : "text-zinc-500";
  const textLabel = isDark ? "text-zinc-200" : "text-zinc-700";

  const editorTemplate = selectedTemplate?.theme;
  const editorTitleColor = editorTemplate?.title?.color ?? "#1B6EF3";

  /** Align preview tokens with export (`resolveGammaExportTheme`) for the selected template. */
  const gammaEditorTheme = useMemo(() => {
    const t = editorTemplate;
    if (!t) {
      return {
        pageBg: "#05070c",
        cardBg: "#0c1118",
        accent: editorTitleColor,
        body: "#cbd5e1",
        titleColor: "#ffffff",
        keyMuted: "#a1a1aa",
        titleGradientFrom: "#fecdd3",
        titleGradientTo: "#fdba74",
      };
    }
    const body = t.body.color;
    return {
      pageBg: t.background,
      cardBg: t.card.fill,
      accent: t.title.color,
      body,
      titleColor: t.title.color,
      keyMuted: mixHexWithHex(body, "#64748b", 0.35),
      titleGradientFrom: "#fecdd3",
      titleGradientTo: "#fdba74",
    };
  }, [editorTemplate, editorTitleColor]);

  useEffect(() => {
    const u = getStoredUser();
    if (!u) {
      router.replace("/login");
      return;
    }
    setUser(u);
    setAppReady(true);
  }, [router]);

  const refreshDeckList = useCallback(async () => {
    if (!user) return;
    const { presentations } = await listUserPresentations(user.userId);
    setDeckSummaries(presentations);
  }, [user]);

  useEffect(() => {
    if (!appReady || !user) return;
    let cancelled = false;
    setLoadingDecks(true);
    void (async () => {
      try {
        await refreshDeckList();
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoadingDecks(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [appReady, user, refreshDeckList]);

  /** After decks load, resume the most recently active presentation (same userId in DB after sign-in). */
  useEffect(() => {
    if (!appReady || !user) return;
    if (!resumeOnLoad) return;
    if (presentation !== null) return;
    if (loadingDecks) return;
    if (deckSummaries.length === 0) return;

    let cancelled = false;
    setOpeningResume(true);
    void (async () => {
      try {
        const top = deckSummaries[0]!;
        const full = await getPresentation(top.id);
        if (cancelled) return;
        setPresentation(full.presentation);
        setSelectedSlideId(full.presentation.slides[0]?.id ?? null);
        setView("editor");
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setOpeningResume(false);
      }
    })();
    return () => {
      cancelled = true;
      setOpeningResume(false);
    };
  }, [appReady, user, resumeOnLoad, presentation, loadingDecks, deckSummaries]);

  /** Deep-link open: `/app?presentationId=...` (used by dashboard `/presentation/[id]`). */
  useEffect(() => {
    if (!appReady || !user) return;
    if (!initialPresentationId || openedFromRoute) return;
    if (presentation !== null || loadingDecks) return;
    setResumeOnLoad(false);
    setOpenedFromRoute(true);
    void handleOpenDeck(initialPresentationId);
  }, [appReady, user, initialPresentationId, openedFromRoute, presentation, loadingDecks]);

  async function handleOpenDeck(presentationId: string) {
    setError(null);
    setResumeOnLoad(false);
    try {
      const full = await getPresentation(presentationId);
      setPresentation(full.presentation);
      setSelectedSlideId(full.presentation.slides[0]?.id ?? null);
      setView("editor");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    const fields = extractSlideFields(selectedSlide);
    setDraftTitle(fields.title);
    setDraftBulletsText(fields.bulletsText);
    setDraftKeyMessage(fields.keyMessage);
    setDraftSpeakerNotes(fields.speakerNotes);
  }, [selectedSlideId]); // intentionally only when slide selection changes

  /** Match theme picker to the template stored for this deck (same template export uses). */
  useEffect(() => {
    if (!presentation) return;
    let name = presentation.template?.name ?? presentation.templateKey ?? null;
    if (!name || !TEMPLATE_CARDS.some((t) => t.key === name)) {
      try {
        const s = sessionStorage.getItem(`lf_deck_tpl_${presentation.id}`);
        if (s && TEMPLATE_CARDS.some((t) => t.key === s)) name = s;
      } catch {
        /* ignore */
      }
    }
    if (name && TEMPLATE_CARDS.some((t) => t.key === name)) {
      setTemplateName(name);
      try {
        sessionStorage.removeItem(`lf_deck_tpl_${presentation.id}`);
      } catch {
        /* ignore */
      }
    }
    // Never force-reset to gammaDefault here — that overwrote the user's theme when templateId was missing.
  }, [presentation?.id]);

  useEffect(() => {
    setAiUndoStack([]);
  }, [presentation?.id]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      const el = exportMenuRef.current;
      if (el && !el.contains(e.target as Node)) setExportMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [exportMenuOpen]);

  const generatingTitle = presentation?.title ?? "Untitled Deck";

  function handleBackHome() {
    // Route semantics: if we're on `/preview/[id]`, navigate to `/home` so refreshing
    // doesn't reopen the same deck.
    if (pathname?.startsWith("/preview/")) {
      router.push("/home");
      return;
    }
    setThemePickerOpen(false);
    setExportMenuOpen(false);
    setExporting(false);
    setAiUndoStack([]);
    setPresentation(null);
    setSelectedSlideId(null);
    setError(null);
    setResumeOnLoad(false);
    setView("home");
    void refreshDeckList();
  }

  function handleSignOut() {
    clearStoredUser();
    setUser(null);
    router.push("/login");
    router.refresh();
  }

  async function runClassicGeneration(promptText: string) {
    const slideCountTarget = toSupportedSlideCount(cardsCount);
    const created = await createPresentation({
      userId: user!.userId,
      prompt: promptText,
      title: undefined,
      templateId: undefined,
      templateName,
    });

    try {
      sessionStorage.setItem(`lf_deck_tpl_${created.presentationId}`, templateName);
    } catch {
      /* ignore */
    }

    setPresentation(null);
    setSelectedSlideId(null);

    const gen = await generatePresentation(created.presentationId, slideCountTarget);
    const job = (await pollJob(gen.jobId, { timeoutMs: 240000 })) as ApiJob;

    if (job.status === "FAILED") {
      throw new Error(job.error?.message ?? "Generation failed.");
    }

    const p = await getPresentation(created.presentationId);
    setPresentation(p.presentation);
    setSelectedSlideId(p.presentation.slides[0]?.id ?? null);
    setView("editor");
    setResumeOnLoad(false);
    await refreshDeckList();
    pushToast({ variant: "success", title: "Presentation ready", message: p.presentation.title });
  }

  async function handleGenerate() {
    setError(null);
    if (!user) {
      setError("Please create a user first.");
      return;
    }
    if (!prompt.trim()) {
      setError("Please enter a prompt.");
      return;
    }

    setPptStarting(true);
    const promptText = prompt.trim();
    const slideCountTarget = toSupportedSlideCount(cardsCount);
    if (slideCountTarget !== cardsCount) {
      pushToast({
        variant: "info",
        title: "Slide count adjusted",
        message: `Current backend supports 3-30 slides. Generating ${slideCountTarget}.`,
      });
    }

    // Auto theme suggestion (non-blocking fallback).
    try {
      const suggested = await fetch("/api/ai/suggest-theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presentationTitle: promptText.slice(0, 80), topic: promptText }),
      });
      if (suggested.ok) {
        const json = (await suggested.json()) as { success: boolean; data?: { themeName?: string; reasoning?: string } };
        const themeName = json.data?.themeName;
        if (themeName && themes.some((t) => t.id === themeName)) {
          setTheme(themeName);
          pushToast({
            variant: "info",
            title: "Auto theme selected",
            message: `${themeName} theme matched this topic.`,
          });
        }
      }
    } catch {
      // ignore theme suggestion failures
    }

    setThemePickerOpen(false);
    setView("generating");
    pushToast({ variant: "info", title: "Generating deck…", message: "Creating outline, slides, and layout." });

    try {
      if (typeof window !== "undefined" && "EventSource" in window) {
        setStreamRequest({
          userId: user.userId,
          topic: promptText,
          slideCount: slideCountTarget,
          tone: "professional",
          templateKey: templateName,
        });
        setPptStarting(false);
        return;
      }
      await runClassicGeneration(promptText);
    } catch (e) {
      setThemePickerOpen(false);
      setView("home");
      setStreamRequest(null);
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      pushToast({ variant: "error", title: "Generation failed", message: msg });
    } finally {
      setPptStarting(false);
    }
  }

  function shuffleSamplePrompts() {
    const shuffled = [...SAMPLE_PROMPT_POOL]
      .map((value) => ({ value, sort: Math.random() }))
      .sort((a, b) => a.sort - b.sort)
      .map((x) => x.value)
      .slice(0, 6);
    setSamplePrompts(shuffled);
  }

  async function handleSourceFileUpload(file: File) {
    if (!file) return;
    setFileExtracting(true);
    pushToast({
      variant: "info",
      title: "Reading file…",
      message: `Extracting content from ${file.name}`,
    });
    try {
      const form = new FormData();
      form.set("file", file);
      const res = await fetch("/api/ai/extract-source-file", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `File extract failed (${res.status})`);
      }
      const json = (await res.json()) as {
        success: boolean;
        extractedText: string;
        fileName: string;
        fileType: string;
      };
      const extracted = (json.extractedText ?? "").trim();
      if (!extracted) throw new Error("No readable text found in uploaded file.");
      setPrompt(`Source file: ${json.fileName}\n\n${extracted}`);
      pushToast({
        variant: "success",
        title: "File imported",
        message: "Content added to prompt. Generate to build a deck from this file.",
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      pushToast({ variant: "error", title: "Upload failed", message: msg });
    } finally {
      setFileExtracting(false);
      if (uploadInputRef.current) uploadInputRef.current.value = "";
    }
  }

  async function handleSaveSlide() {
    if (!selectedSlide) return;
    setError(null);

    try {
      await updateSlide({
        slideId: selectedSlide.id,
        title: draftTitle,
        content: {
          ...(selectedSlide.content ?? {}),
          bullets: textToBullets(draftBulletsText),
          keyMessage: draftKeyMessage,
          speakerNotes: draftSpeakerNotes,
        },
      });

      // Refresh presentation to keep UI consistent.
      if (presentation) {
        const p = await getPresentation(presentation.id);
        setPresentation(p.presentation);
      }
      pushToast({ variant: "success", title: "Slide saved", message: "Your changes were applied." });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      pushToast({ variant: "error", title: "Save failed", message: msg });
    }
  }

  async function handleGenerateChartAsset() {
    if (!user) return;
    if (!chartPrompt.trim() && !chartFile) {
      pushToast({
        variant: "info",
        title: "Add chart input",
        message: "Enter prompt data or upload Excel/PDF/Image.",
      });
      return;
    }
    setChartGenerating(true);
    try {
      const form = new FormData();
      form.set("userId", user.userId);
      if (chartPrompt.trim()) form.set("prompt", chartPrompt.trim());
      if (chartFile) form.set("file", chartFile);
      const res = await fetch("/api/ai/charts/generate", { method: "POST", body: form });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `Chart generation failed (${res.status})`);
      const json = (await res.json()) as {
        success: boolean;
        chart: {
          id: string;
          title: string;
          chartType: "bar" | "line" | "pie";
          data: Array<{ label: string; value: number }>;
        };
      };
      setGeneratedChart({
        id: json.chart.id,
        title: json.chart.title,
        chartType: json.chart.chartType,
        data: json.chart.data,
      });
      setManualChartType("");
      pushToast({
        variant: "success",
        title: "Chart generated",
        message: "Saved to your profile chart panel.",
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      pushToast({ variant: "error", title: "Chart generation failed", message: msg });
    } finally {
      setChartGenerating(false);
    }
  }

  function applyChartSample(text: string) {
    setChartPrompt(text);
    setChartFile(null);
  }

  const displayedGeneratedChart = useMemo(() => {
    if (!generatedChart) return null;
    if (!manualChartType) return generatedChart;
    return { ...generatedChart, chartType: manualChartType };
  }, [generatedChart, manualChartType]);

  async function handleLoadPremiumSampleDeck() {
    if (!presentation) return;
    setError(null);
    setLoadingPremiumSample(true);
    try {
      await applyPremiumDeck(presentation.id);
      const p = await getPresentation(presentation.id);
      setPresentation(p.presentation);
      if (p.presentation.slides?.[0]?.id) {
        setSelectedSlideId(p.presentation.slides[0].id);
      }
      await refreshDeckList();
      pushToast({ variant: "success", title: "Sample deck loaded", message: "Premium layout applied." });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      pushToast({ variant: "error", title: "Failed to load sample deck", message: msg });
    } finally {
      setLoadingPremiumSample(false);
    }
  }

  async function handleApplyGammaStyle(next: GammaSlideStyle) {
    if (!selectedSlide || !presentation) return;
    setError(null);
    try {
      await Promise.all(
        presentation.slides.map((s) => {
          const prevG = ((s.content as SlideContent).gammaStyle ?? {}) as GammaSlideStyle;
          const isSel = s.id === selectedSlide.id;
          const mergedGamma: GammaSlideStyle = isSel
            ? { ...prevG, ...next }
            : {
                ...prevG,
                ...(next.fontFamily !== undefined ? { fontFamily: next.fontFamily } : {}),
                ...(next.fontWeight !== undefined ? { fontWeight: next.fontWeight } : {}),
                ...(next.fontSize !== undefined ? { fontSize: next.fontSize } : {}),
                ...(next.bulletMarker !== undefined ? { bulletMarker: next.bulletMarker } : {}),
              };
          return updateSlide({
            slideId: s.id,
            content: {
              ...(s.content ?? {}),
              gammaStyle: mergedGamma,
            },
          });
        }),
      );
      const p = await getPresentation(presentation.id);
      setPresentation(p.presentation);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleRichContentPatch(slideId: string, patch: Partial<SlideContent>) {
    if (!presentation) return;
    const s = presentation.slides.find((x) => x.id === slideId);
    if (!s) return;
    setError(null);
    try {
      await updateSlide({
        slideId,
        content: {
          ...s.content,
          ...patch,
        },
      });
      const p = await getPresentation(presentation.id);
      setPresentation(p.presentation);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function pushAiUndoSnapshot(prev: ApiSlide) {
    const snap = JSON.parse(JSON.stringify(prev)) as ApiSlide;
    setAiUndoStack((s) => [...s.slice(-24), { slideId: snap.id, slide: snap }]);
  }

  async function handleAiUndo() {
    const last = aiUndoStack[aiUndoStack.length - 1];
    if (!last || !presentation) return;
    setAiUndoStack((s) => s.slice(0, -1));
    setError(null);
    try {
      await updateSlide({
        slideId: last.slide.id,
        title: last.slide.title,
        content: last.slide.content as Record<string, unknown>,
      });
      const p = await getPresentation(presentation.id);
      setPresentation(p.presentation);
      if (selectedSlideId === last.slide.id) {
        setDraftTitle(last.slide.title);
        const f = extractSlideFields(last.slide);
        setDraftBulletsText(f.bulletsText);
        setDraftKeyMessage(f.keyMessage);
        setDraftSpeakerNotes(f.speakerNotes);
      }
      pushToast({ variant: "success", title: "Undone", message: "Reverted the last AI change on this deck." });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      pushToast({ variant: "error", title: "Undo failed", message: msg });
    }
  }

  async function downloadExportBlob(
    exportFileUrl: string,
    safeFileName: string,
    info: { title: string; message: string },
  ): Promise<boolean> {
    if (!presentation) return false;
    setError(null);
    setExporting(true);
    pushToast({ variant: "info", title: info.title, message: info.message });

    try {
      const controller = new AbortController();
      const timeoutMs = 35 * 60 * 1000;
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);

      const res = await fetch(exportFileUrl, {
        method: "GET",
        signal: controller.signal,
      });
      window.clearTimeout(timer);

      if (!res.ok) {
        const text = await res.text();
        let msg = `Export failed (${res.status})`;
        try {
          const j = JSON.parse(text) as { message?: string };
          if (j.message) msg = j.message;
        } catch {
          if (text) msg = text.slice(0, 500);
        }
        throw new Error(msg);
      }

      const blob = await res.blob();
      if (blob.size < 100) {
        throw new Error("Download was empty or invalid. Check API logs.");
      }

      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = safeFileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);

      pushToast({ variant: "success", title: "Download started", message: safeFileName });
      return true;
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        const msg = "Export timed out (very large deck). Try again or reduce slides.";
        setError(msg);
        pushToast({ variant: "error", title: "Export timed out", message: msg });
      } else {
        const msg = e instanceof Error ? e.message : String(e);
        setError(msg);
        pushToast({ variant: "error", title: "Export failed", message: msg });
      }
      return false;
    } finally {
      setExporting(false);
    }
  }

  async function handleExportPptx() {
    if (!presentation) return;
    // Ensure any in-progress rich text edits are persisted (onBlur) before exporting.
    try {
      const ae = document.activeElement as HTMLElement | null;
      if (ae && (ae.isContentEditable || ae.getAttribute("contenteditable") === "true")) {
        ae.blur();
      } else {
        ae?.blur?.();
      }
      await new Promise((r) => window.setTimeout(r, 150));
    } catch {
      // Ignore: export should still work.
    }
    const safeBase = presentation.title.replace(/[<>:"/\\|?*]/g, "_").slice(0, 80) || "presentation";
    const safeFileName = `${safeBase}.pptx`;
    await downloadExportBlob(`/api/export/${presentation.id}`, safeFileName, {
      title: "Exporting PowerPoint…",
      message: "Preparing your .pptx file.",
    });
  }

  async function handleExportPdf() {
    if (!presentation) return;
    try {
      const ae = document.activeElement as HTMLElement | null;
      if (ae && (ae.isContentEditable || ae.getAttribute("contenteditable") === "true")) {
        ae.blur();
      } else {
        ae?.blur?.();
      }
      await new Promise((r) => window.setTimeout(r, 150));
    } catch {
      // Ignore
    }
    const safeBase = presentation.title.replace(/[<>:"/\\|?*]/g, "_").slice(0, 80) || "presentation";
    const safeFileName = `${safeBase}.pdf`;
    await downloadExportBlob(`/api/export/${presentation.id}/pdf`, safeFileName, {
      title: "Exporting PDF…",
      message: "Building a text-based PDF of your slides.",
    });
  }

  async function handleExportGoogleSlides() {
    if (!presentation) return;
    try {
      const ae = document.activeElement as HTMLElement | null;
      if (ae && (ae.isContentEditable || ae.getAttribute("contenteditable") === "true")) {
        ae.blur();
      } else {
        ae?.blur?.();
      }
      await new Promise((r) => window.setTimeout(r, 150));
    } catch {
      // Ignore
    }
    setExportMenuOpen(false);
    const safeBase = presentation.title.replace(/[<>:"/\\|?*]/g, "_").slice(0, 80) || "presentation";
    const safeFileName = `${safeBase}.pptx`;
    const ok = await downloadExportBlob(`/api/export/${presentation.id}`, safeFileName, {
      title: "Preparing for Google Slides…",
      message: "Downloading .pptx — import it in Google Slides next.",
    });
    if (ok) {
      window.open("https://docs.google.com/presentation/u/0/create", "_blank", "noopener,noreferrer");
      pushToast({
        variant: "info",
        title: "Google Slides",
        message: "In the new tab: File → Import slides → Upload and choose the .pptx you downloaded.",
      });
    }
  }

  // Simulated generation progress for better UX (backend job polling has only status).
  const [simProgress, setSimProgress] = useState(0);
  useEffect(() => {
    if (view !== "generating") return;
    setSimProgress(0);
    const start = Date.now();

    const t = window.setInterval(() => {
      const elapsed = Date.now() - start;
      // Friendly curve that feels like Gamma: outline quickly, then content, then layout.
      const p =
        elapsed < 8000 ? 42 :
        elapsed < 17000 ? 66 :
        elapsed < 28000 ? 84 :
        elapsed < 42000 ? 93 :
        95;
      setSimProgress(p);
    }, 500);

    return () => window.clearInterval(t);
  }, [view]);

  const generationCards = [
    { title: "Outline", subtitle: "Understanding prompt & structure", doneAfterPct: 35 },
    { title: "Slide Content", subtitle: "Drafting bullets & notes", doneAfterPct: 65 },
    { title: "Layout", subtitle: "Design tokens & visual hints", doneAfterPct: 85 },
  ];

  if (!appReady || !user) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-slate-950 to-slate-900 flex items-center justify-center">
        <div className="h-10 w-10 animate-pulse rounded-2xl bg-yellow-300/20 ring-1 ring-yellow-300/30" />
      </div>
    );
  }

  if (openingResume) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-slate-950 to-slate-900 flex flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="h-10 w-10 animate-pulse rounded-2xl bg-yellow-300/20 ring-1 ring-yellow-300/30" />
        <p className="text-sm font-medium text-zinc-300">Opening your last deck…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen overflow-x-hidden" style={{ backgroundColor: currentTheme.colors.background, color: currentTheme.colors.text }}>
      <AntigravityBg mode={isDark ? "dark" : "light"} />
      <div
        className={[
          "absolute inset-0 -z-10 bg-gradient-to-b",
          isDark ? "from-[#0B0F1A] via-[#0B0F1A] to-black" : "from-white via-sky-50 to-slate-100",
        ].join(" ")}
      />
      <LogoHeader userEmail={user?.email} onSignOut={handleSignOut} />

      {view === "home" ? (
        <main className="mx-auto max-w-6xl px-5 pb-8">
          <div className="rounded-3xl border border-[#1F2937] bg-[#111827]/90 backdrop-blur-xl shadow-[0_30px_90px_rgba(0,0,0,0.45)]">
            <div className="p-6 sm:p-10">
              <div className="flex flex-col gap-7 lg:flex-row lg:items-start lg:justify-between">
                <section className="flex-1">
                  <div className={`flex items-center gap-2 text-sm ${textSecondary}`}>
                    <span className={`font-semibold ${textPrimary}`}>LF AI</span>
                    <span className={textMuted}>•</span>
                    <span>AI-powered PPT Generator</span>
                  </div>

                  <h1 className={`mt-3 text-3xl font-black tracking-tight ${textPrimary} sm:text-4xl`}>
                    Create Premium Presentations
                  </h1>

                  <p className={`mt-3 max-w-xl ${textSecondary}`}>
                    Describe your idea. LF AI generates a structured outline, editable slide content, and export-ready design.
                  </p>

                  {loadingDecks ? (
                    <div className="mt-6 rounded-2xl border border-[#1F2937] bg-[#0B0F1A]/70 px-4 py-3 text-sm text-[#9CA3AF]">
                      Loading your decks…
                    </div>
                  ) : deckSummaries.length > 0 ? (
                    <div className="mt-6">
                      <div className={`text-sm font-bold ${textPrimary}`}>Your decks</div>
                      <p className={`mt-1 text-xs ${textMuted}`}>
                        Saved in your account — sign out and sign back in anytime to continue.
                      </p>
                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {deckSummaries.slice(0, 8).map((d) => (
                          <div
                            key={d.id}
                            className="flex flex-col gap-2 rounded-2xl border border-[#1F2937] bg-[#0B0F1A]/70 p-3 transition-all duration-200 hover:border-[#FACC15]/50 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0">
                              <div className={`truncate text-sm font-bold ${textPrimary}`}>{d.title}</div>
                              <div className={`text-xs ${textMuted}`}>
                                {d.slideCount} slide{d.slideCount === 1 ? "" : "s"} ·{" "}
                                {new Date(d.lastActivityAt).toLocaleString(undefined, {
                                  dateStyle: "medium",
                                  timeStyle: "short",
                                })}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => router.push(`/preview/${d.id}`)}
                              className="shrink-0 rounded-full bg-[#FACC15] px-4 py-2 text-xs font-bold text-black transition-all duration-200 hover:scale-[1.02] hover:brightness-110"
                            >
                              Open
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {(["Presentation", "Webpage", "Document", "Social", "Graphic"] as const).map((t) => {
                      const active = cardType === t;
                      return (
                        <button
                          key={t}
                          onClick={() => setCardType(t)}
                          className={[
                            "rounded-2xl border px-3 py-4 text-left transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.99]",
                            active
                              ? "border-[#FACC15]/60 bg-[#FACC15]/10"
                              : isDark
                                ? "border-[#1F2937] bg-[#0B0F1A]/70 hover:border-[#FACC15]/40 hover:bg-[#0B0F1A]"
                                : "border-black/10 bg-white/70 hover:bg-white",
                          ].join(" ")}
                        >
                          <div className={`text-xs font-semibold ${isDark ? "text-zinc-100" : "text-zinc-800"}`}>{t}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div
                      className={[
                        "rounded-2xl border p-3",
                        isDark ? "border-[#1F2937] bg-[#0B0F1A]/70" : "border-black/10 bg-white/70",
                      ].join(" ")}
                    >
                      <div className={`text-xs font-semibold ${textLabel}`}>Cards</div>
                      <select
                        className={[
                          "mt-2 w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-yellow-400/60",
                          isDark
                            ? "border-[#1F2937] bg-[#0B0F1A] text-zinc-100"
                            : "border-black/10 bg-white text-zinc-900",
                        ].join(" ")}
                        value={cardsCount}
                        onChange={(e) => setCardsCount(Number(e.target.value))}
                      >
                        {CARD_COUNT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.value} cards{opt.tier ? ` (${opt.tier})` : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div
                      className={[
                        "rounded-2xl border p-3",
                        isDark ? "border-[#1F2937] bg-[#0B0F1A]/70" : "border-black/10 bg-white/70",
                      ].join(" ")}
                    >
                      <div className={`text-xs font-semibold ${textLabel}`}>Language</div>
                      <select
                        className={[
                          "mt-2 w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-yellow-400/60",
                          isDark
                            ? "border-[#1F2937] bg-[#0B0F1A] text-zinc-100"
                            : "border-black/10 bg-white text-zinc-900",
                        ].join(" ")}
                        value={language}
                        onChange={(e) => setLanguage(e.target.value)}
                      >
                        {["English (US)", "Hindi", "French"].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="mt-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className={`text-sm font-semibold ${isDark ? "text-zinc-200" : "text-zinc-800"}`}>Theme</div>
                        <div className={`text-xs ${textMuted}`}>Pick one template before generating</div>
                      </div>
                      <div className="hidden sm:block text-xs font-semibold text-[#FACC15]">
                        Selected: {selectedTemplate?.displayName}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setThemePickerOpen(true)}
                      className={[
                        "mt-3 w-full rounded-3xl border p-4 text-left shadow-[0_18px_45px_rgba(10,37,64,0.10)] transition",
                        isDark ? "border-[#1F2937] bg-[#0B0F1A]/70 hover:border-[#FACC15]/40 hover:bg-[#0B0F1A]" : "border-black/10 bg-white/75 hover:bg-white",
                      ].join(" ")}
                    >
                      <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={["h-10 w-10 shrink-0 rounded-2xl border", isDark ? "border-white/10" : "border-black/10"].join(" ")}
                            style={{ background: selectedTemplate?.theme.background }}
                          />
                          <div className="min-w-0">
                            <div className={`text-sm font-bold ${textPrimary} truncate`}>Selected template</div>
                            <div className={`text-xs font-semibold ${textMuted} truncate`}>
                              {selectedTemplate?.displayName}
                            </div>
                          </div>
                        </div>
                        <div className="text-xs font-bold text-[#FACC15] shrink-0">Change</div>
                      </div>
                    </button>
                  </div>

                  {themePickerOpen ? (
                    <div className="fixed inset-0 z-[80]">
                      <div
                        className="absolute inset-0 bg-black/55"
                        onClick={() => setThemePickerOpen(false)}
                      />
                      <div
                        className={[
                          "relative mx-auto mt-10 max-w-6xl rounded-3xl backdrop-blur-xl shadow-[0_60px_180px_rgba(0,0,0,0.55)] ring-1 overflow-hidden",
                          isDark ? "bg-[#111827]/95 ring-[#1F2937]" : "bg-white/95 ring-black/10",
                        ].join(" ")}
                      >
                        <div
                          className={[
                            "flex items-center justify-between gap-4 border-b p-5",
                            isDark ? "border-white/10" : "border-black/10",
                          ].join(" ")}
                        >
                          <div>
                            <div className={`text-sm font-bold ${textPrimary}`}>Choose a template</div>
                            <div className={`text-xs ${textMuted}`}>Used for your slide styling & deck look</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setThemePickerOpen(false)}
                            className={[
                              "rounded-2xl border px-3 py-2 text-sm font-bold hover:brightness-110",
                              isDark ? "border-[#1F2937] bg-[#0B0F1A] text-zinc-100 hover:border-[#FACC15]/50 hover:bg-black/70" : "border-black/10 bg-white hover:bg-zinc-50",
                            ].join(" ")}
                          >
                            ✕
                          </button>
                        </div>

                        <div className="p-5">
                          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                            {TEMPLATE_CARDS.map((t) => {
                              const radiusPx = Math.round((t.theme.card.radius ?? 0.4) * 24);
                              const isActive = t.key === templateName;
                              return (
                                <button
                                  key={t.key}
                                  type="button"
                                  onClick={() => {
                                    setTemplateName(t.key);
                                    setThemePickerOpen(false);
                                  }}
                                  className={[
                                    "relative overflow-hidden rounded-3xl border p-3 text-left transition",
                                    isActive
                                      ? "border-[#FACC15]/70 bg-[#0B0F1A]/80 ring-1 ring-[#FACC15]/30"
                                      : "border-[#1F2937] bg-[#0B0F1A]/70 hover:border-[#FACC15]/35 hover:bg-[#0B0F1A]",
                                    "hover:shadow-[0_25px_80px_rgba(10,37,64,0.22)] active:scale-[0.99]",
                                  ].join(" ")}
                                  style={{ background: t.theme.background }}
                                  aria-pressed={isActive}
                                >
                                  <div
                                    className="absolute inset-0 opacity-10 pointer-events-none"
                                    style={{
                                      background:
                                        "radial-gradient(circle at 20% 10%, rgba(255,255,255,0.9), rgba(255,255,255,0) 55%), radial-gradient(circle at 70% 70%, rgba(0,0,0,0.25), rgba(0,0,0,0) 55%)",
                                    }}
                                  />

                                  <div className="relative" style={{ borderRadius: radiusPx }}>
                                    <div
                                      className="overflow-hidden border border-white/5"
                                      style={{
                                        background: t.theme.card.fill,
                                        borderRadius: radiusPx,
                                        boxShadow: t.theme.card.shadow ? "0 18px 45px rgba(0,0,0,0.18)" : "none",
                                      }}
                                    >
                                      <div className="p-3">
                                        <div
                                          className="leading-tight font-black"
                                          style={{
                                            color: t.theme.title.color,
                                            fontSize: t.theme.title.fontSize,
                                            fontWeight: t.theme.title.bold ? 800 : 700,
                                          }}
                                        >
                                          Title
                                        </div>
                                        <div
                                          className="mt-1 text-sm font-semibold leading-tight"
                                          style={{
                                            color: t.theme.body.color,
                                            fontSize: t.theme.body.fontSize,
                                          }}
                                        >
                                          Body &{" "}
                                          <span style={{ color: t.theme.title.color }}>link</span>
                                        </div>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="absolute top-2 right-2">
                                    <div
                                      className={[
                                        "flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold",
                                        isActive
                                          ? "bg-yellow-300/40 text-yellow-900 ring-1 ring-yellow-400/60"
                                          : "bg-black/40 text-zinc-400 ring-1 ring-white/10",
                                      ].join(" ")}
                                    >
                                      {isActive ? "✓" : "…"}
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          <div className={`mt-5 text-xs ${textMuted}`}>
                            Tip: you can change the template only before generating.
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-6">
                    <div className="flex items-center justify-between">
                      <label className={`text-sm font-semibold ${textLabel}`}>Describe what you want to make</label>
                      <div className="text-xs font-semibold text-[#FACC15]">Yellow + Black theme</div>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-4">
                      <textarea
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        placeholder='Example: "Create a presentation on AI in Healthcare for hospital administrators"'
                        className={[
                          "min-h-[140px] w-full resize-none rounded-3xl border px-5 py-4 text-sm outline-none focus:ring-2 focus:ring-yellow-400/60 lg:col-span-2",
                          isDark ? "border-[#1F2937] bg-[#0B0F1A] text-zinc-100" : "border-black/10 bg-white text-zinc-900",
                        ].join(" ")}
                      />

                      <button
                        type="button"
                        disabled={fileExtracting}
                        onClick={() => uploadInputRef.current?.click()}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setUploadDragActive(true);
                        }}
                        onDragLeave={(e) => {
                          e.preventDefault();
                          setUploadDragActive(false);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          setUploadDragActive(false);
                          const f = e.dataTransfer.files?.[0];
                          if (f) void handleSourceFileUpload(f);
                        }}
                        className={[
                          "relative flex min-h-[140px] w-full flex-col items-center justify-center rounded-3xl border px-4 py-4 text-center transition-all duration-200",
                          uploadDragActive
                            ? "border-[#FACC15] bg-[#FACC15]/10"
                            : "border-[#1F2937] bg-[#0B0F1A]/70 hover:border-[#FACC15]/45 hover:bg-black/70",
                          "disabled:cursor-not-allowed disabled:opacity-60",
                        ].join(" ")}
                      >
                        <input
                          ref={uploadInputRef}
                          type="file"
                          className="hidden"
                          accept=".pptx,.pdf,.txt,.docx,.md,.markdown,.ppt,.doc"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleSourceFileUpload(f);
                          }}
                        />
                        <svg viewBox="0 0 24 24" className="h-8 w-8 text-[#FACC15]" aria-hidden="true">
                          <path
                            fill="currentColor"
                            d="M11 3a1 1 0 0 1 2 0v7.59l2.3-2.3a1 1 0 1 1 1.4 1.42l-4 3.98a1 1 0 0 1-1.4 0l-4-3.98a1 1 0 1 1 1.4-1.42l2.3 2.3V3zM4 15a1 1 0 0 1 1 1v2a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2a1 1 0 1 1 2 0v2a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-2a1 1 0 0 1 1-1z"
                          />
                        </svg>
                        <div className="mt-2 text-sm font-bold text-zinc-100">
                          {fileExtracting ? "Uploading..." : "Upload Source File"}
                        </div>
                        <div className="mt-1 text-[11px] text-zinc-400">
                          Drop here or click • PPTX, PDF, TXT, DOCX, MD
                        </div>
                      </button>

                      <div className="rounded-3xl border border-[#1F2937] bg-[#0B0F1A]/70 p-4 lg:col-span-2">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <div className="text-sm font-bold text-zinc-100">Generate Chart</div>
                            <div className="mt-1 text-[11px] text-zinc-400">Prompt + Excel/PDF/Image data</div>
                          </div>
                          <div className="hidden text-[10px] font-semibold uppercase tracking-wide text-zinc-500 sm:block">
                            AI chart mode
                          </div>
                        </div>
                        <textarea
                          value={chartPrompt}
                          onChange={(e) => setChartPrompt(e.target.value)}
                          placeholder={"Example:\nQ1: 120\nQ2: 180\nQ3: 165\nQ4: 210"}
                          className="mt-3 min-h-[96px] w-full resize-none rounded-2xl border border-[#1F2937] bg-black/40 px-3 py-2.5 text-xs text-zinc-100 outline-none focus:ring-2 focus:ring-yellow-400/50"
                        />
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">Sample data:</span>
                          {CHART_SAMPLE_DATASETS.map((sample) => (
                            <button
                              key={sample.label}
                              type="button"
                              onClick={() => applyChartSample(sample.text)}
                              className="rounded-full border border-[#1F2937] bg-black/35 px-2.5 py-1 text-[10px] font-semibold text-zinc-300 hover:border-[#FACC15]/50 hover:text-[#FACC15]"
                            >
                              {sample.label}
                            </button>
                          ))}
                        </div>
                        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_132px]">
                          <button
                            type="button"
                            onClick={() => chartInputRef.current?.click()}
                            className="min-w-0 rounded-xl border border-[#1F2937] bg-black/35 px-3 py-2 text-[11px] font-semibold text-zinc-200 hover:border-[#FACC15]/50"
                          >
                            <span className="block truncate">
                              {chartFile ? `File: ${chartFile.name}` : "Upload data file"}
                            </span>
                          </button>
                          <input
                            ref={chartInputRef}
                            type="file"
                            className="hidden"
                            accept=".xlsx,.xls,.csv,.pdf,.png,.jpg,.jpeg,.webp"
                            onChange={(e) => setChartFile(e.target.files?.[0] ?? null)}
                          />
                          <button
                            type="button"
                            disabled={chartGenerating}
                            onClick={() => void handleGenerateChartAsset()}
                            className="w-full rounded-xl bg-[#FACC15] px-4 py-2 text-[11px] font-bold text-black disabled:opacity-60"
                          >
                            <span className="inline-flex items-center justify-center gap-2">
                              {chartGenerating ? (
                                <span className="inline-flex items-center gap-2">
                                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black/35 border-t-black" />
                                  Generating…
                                </span>
                              ) : (
                                "Generate"
                              )}
                            </span>
                          </button>
                        </div>
                        {generatedChart ? (
                          <div className="mt-2">
                            <div className="mb-2 flex items-center gap-2">
                              <label className="text-[11px] font-semibold text-zinc-300">Chart type</label>
                              <select
                                value={manualChartType || generatedChart.chartType}
                                onChange={(e) => setManualChartType(e.target.value as ChartPayload["chartType"])}
                                className="rounded-lg border border-[#1F2937] bg-black/35 px-2 py-1 text-[11px] text-zinc-200 outline-none focus:ring-2 focus:ring-yellow-400/40"
                                style={{ colorScheme: "dark" }}
                              >
                                {MANUAL_CHART_TYPES.map((t) => (
                                  <option key={t.value} value={t.value} className="bg-[#0B0F1A] text-zinc-100">
                                    {t.label}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => setManualChartType("")}
                                className="rounded-md border border-[#1F2937] bg-black/35 px-2 py-1 text-[10px] font-semibold text-zinc-300 hover:border-[#FACC15]/50 hover:text-[#FACC15]"
                              >
                                AI choice
                              </button>
                            </div>
                            <div id="home-generated-chart-preview">
                              <ChartRenderer chart={displayedGeneratedChart ?? generatedChart} className="scale-[0.93] origin-top-left" />
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void downloadChartAsPng(
                                  "home-generated-chart-preview",
                                  (displayedGeneratedChart ?? generatedChart).title || "generated-chart",
                                ).catch((e) =>
                                  pushToast({
                                    variant: "error",
                                    title: "Download failed",
                                    message: e instanceof Error ? e.message : String(e),
                                  }),
                                )
                              }
                              className="mt-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/20"
                            >
                              Download PNG
                            </button>
                          </div>
                        ) : null}
                      </div>
                      </div>
                  </div>

                  <div className="mt-5">
                    <div className="flex items-center justify-between">
                      <div className="text-sm font-semibold text-zinc-200">Example prompts</div>
                      <button
                        type="button"
                        onClick={shuffleSamplePrompts}
                        className="rounded-full border border-[#1F2937] bg-[#0B0F1A]/70 px-4 py-1.5 text-xs font-semibold text-zinc-200 hover:border-[#FACC15]/50 hover:text-[#FACC15]"
                      >
                        Shuffle
                      </button>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {samplePrompts.map((ex) => (
                        <button
                          key={ex}
                          type="button"
                          onClick={() => setPrompt(ex)}
                          className={[
                            "rounded-xl border px-3 py-3 text-left text-sm transition-all duration-200 hover:-translate-y-0.5",
                            isDark
                              ? "border-[#1F2937] bg-[#0B0F1A]/70 text-zinc-200 hover:border-[#FACC15]/45 hover:bg-black/70"
                              : "border-black/10 bg-white/80 text-zinc-700 hover:bg-white",
                          ].join(" ")}
                        >
                          {ex}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="text-xs text-[#9CA3AF]">
                      Signed in as{" "}
                      <span className={`font-semibold ${textPrimary}`}>{user?.email ?? "—"}</span>
                    </div>

                    <button
                      onClick={handleGenerate}
                      disabled={!prompt.trim() || !user || pptStarting}
                      className="rounded-2xl bg-gradient-to-r from-yellow-300 via-yellow-200 to-yellow-400 px-7 py-3 text-sm font-bold text-black shadow-[0_18px_45px_rgba(246,196,69,0.35)] hover:brightness-105 hover:-translate-y-0.5 active:scale-[0.99] disabled:opacity-60"
                    >
                      <span className="inline-flex items-center justify-center gap-2">
                        {pptStarting ? (
                          <>
                            <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/35 border-t-black" />
                            Starting…
                          </>
                        ) : (
                          "Generate"
                        )}
                      </span>
                    </button>
                  </div>

                  {error ? (
                    <div className="mt-4 rounded-2xl border border-red-400/30 bg-red-50 px-4 py-3 text-sm text-red-700">
                      {error}
                    </div>
                  ) : null}
                </section>

                <aside className="hidden lg:block w-96">
                  <div className="rounded-3xl border border-[#1F2937] bg-[#111827]/80 p-5">
                    <div className="flex items-center gap-2">
                      <div className="h-2.5 w-2.5 rounded-full bg-yellow-400" />
                      <div className={`text-sm font-bold ${textPrimary}`}>How it works</div>
                    </div>
                    <div className={`mt-4 space-y-3 text-sm ${textSecondary}`}>
                      <div>
                        <span className={`font-bold ${textPrimary}`}>1.</span> Outline from your prompt
                      </div>
                      <div>
                        <span className={`font-bold ${textPrimary}`}>2.</span> Slide content + notes
                      </div>
                      <div>
                        <span className={`font-bold ${textPrimary}`}>3.</span> Layout hints & export
                      </div>
                      <div className={`pt-2 text-xs ${textMuted}`}>
                        MVP: slides are editable and export as PPTX.
                      </div>
                    </div>
                  </div>
                </aside>
              </div>
            </div>
          </div>
        </main>
      ) : null}

      {view === "generating" ? (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/55" />
          <div className="relative flex min-h-full items-center justify-center px-5">
            <div className="w-full max-w-5xl rounded-3xl border border-white/10 bg-slate-900/95 p-6 sm:p-10 shadow-[0_40px_120px_rgba(0,0,0,0.6)]">
              <div className="flex items-start justify-between gap-6">
                <div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-yellow-300/10 ring-1 ring-yellow-300/20">
                      <div className="h-3 w-3 rounded-full bg-yellow-300" />
                    </div>
                    <div>
                      <div className="text-sm text-yellow-200 font-bold">AI Generating</div>
                      <div className="text-xs text-zinc-300">Don’t close the tab</div>
                    </div>
                  </div>
                  <div className="mt-4 text-2xl font-black text-white">{generationCards[0].title}</div>
                  <div className="mt-2 text-sm text-zinc-300">{generationCards[0].subtitle}</div>
                </div>

                <div className="text-right">
                  <button
                    type="button"
                    onClick={handleBackHome}
                    className="mb-4 inline-flex items-center justify-center rounded-2xl border border-white/15 bg-white/10 px-4 py-2 text-xs font-bold text-white hover:bg-white/15 active:scale-[0.99]"
                  >
                    ← Back to Home
                  </button>
                  <div className="text-5xl font-black text-white">{simProgress}%</div>
                  <div className="text-xs text-zinc-300 mt-1">{generatingTitle}</div>
                </div>
              </div>

              {streamRequest ? (
                <StreamingViewer
                  request={streamRequest}
                  theme={gammaEditorTheme}
                  onCompleted={async ({ presentationId }) => {
                    const p = await getPresentation(presentationId);
                    setPresentation(p.presentation);
                    setSelectedSlideId(p.presentation.slides[0]?.id ?? null);
                    setStreamRequest(null);
                    setView("editor");
                    setResumeOnLoad(false);
                    await refreshDeckList();
                    pushToast({ variant: "success", title: "Presentation ready", message: p.presentation.title });
                  }}
                  onOpenDraft={(presentationId) => {
                    void handleOpenDeck(presentationId);
                    setResumeOnLoad(false);
                  }}
                  onFallbackRequired={async (message) => {
                    setStreamRequest(null);
                    pushToast({ variant: "info", title: "Switching to fallback generation", message });
                    try {
                      await runClassicGeneration(prompt.trim());
                    } catch (e) {
                      const msg = e instanceof Error ? e.message : String(e);
                      setError(msg);
                      setView("home");
                      pushToast({ variant: "error", title: "Generation failed", message: msg });
                    }
                  }}
                />
              ) : (
                <div className="mt-6 rounded-3xl border border-white/10 bg-white/5 p-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    {generationCards.map((c) => {
                      const done = simProgress >= c.doneAfterPct;
                      return (
                        <div key={c.title} className="rounded-3xl bg-black/20 ring-1 ring-white/10 p-4">
                          <div className="flex items-center justify-between">
                            <div className="text-sm font-bold text-white">{c.title}</div>
                            <div
                              className={[
                                "h-8 w-8 rounded-2xl flex items-center justify-center text-xs font-bold",
                                done ? "bg-yellow-300/20 text-yellow-200" : "bg-white/5 text-zinc-300",
                              ].join(" ")}
                            >
                              {done ? "✓" : "•"}
                            </div>
                          </div>
                          <div className="mt-2 text-xs text-zinc-300">{c.subtitle}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs text-zinc-300">
                  Tip: You can edit slides after generation finishes.
                </div>
                <div className="text-xs text-zinc-400">
                  Theme: <span className="text-yellow-200 font-semibold">{selectedTemplate?.displayName}</span> • Cards:{" "}
                  <span className="text-yellow-200 font-semibold">{cardsCount}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

            {view === "editor" && presentation ? (
        <main className="min-h-screen bg-zinc-950 pb-16 pt-2">
          <div className="mx-auto max-w-7xl px-4">
            <div className="mt-2 flex flex-col gap-4 lg:flex-row lg:items-start">
              {showSlideRail ? (
              <div className="order-2 shrink-0 lg:order-1 lg:w-72">
                <div className="rounded-3xl border border-white/10 bg-zinc-900/50 p-4 backdrop-blur-xl">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-zinc-400">Slides</div>
                    <div className="text-xs font-semibold text-amber-400/90">{slides.length}</div>
                  </div>
                  <div className="mt-3 max-h-[70vh] space-y-3 overflow-auto pr-1">
                    {slides.map((s, idx) => {
                      const active = s.id === selectedSlideId;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setSelectedSlideId(s.id)}
                          className={[
                            "w-full rounded-2xl border p-3 text-left transition",
                            active
                              ? "border-amber-400/50 bg-amber-500/10"
                              : "border-white/10 bg-black/35 hover:bg-black/25",
                          ].join(" ")}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div
                              className={active ? "text-xs font-bold text-amber-200" : "text-xs font-bold text-zinc-500"}
                            >
                              #{idx + 1}
                            </div>
                            <div className="text-[10px] font-bold text-zinc-500">Deck</div>
                          </div>
                          <div
                            className={[
                              "mt-2 line-clamp-2 text-xs font-semibold",
                              active ? "text-zinc-100" : "text-zinc-400",
                            ].join(" ")}
                          >
                            {s.title}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              ) : null}

              <div className="order-1 flex min-w-0 flex-1 flex-col gap-4 lg:order-2">
                <div className="rounded-3xl border border-white/10 bg-zinc-900/40 p-4 backdrop-blur-xl sm:p-5">
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div className="min-w-0">
                        <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-zinc-400">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                          Deck preview
                        </div>
                        <div className="mt-2 truncate text-xl font-black leading-tight text-zinc-100">{presentation.title}</div>
                        <div className="mt-1 text-xs text-zinc-500">Full-deck preview (Gamma-style) — review before exporting.</div>
                      </div>
                      <button
                        type="button"
                        onClick={handleBackHome}
                        className="inline-flex h-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/30 px-4 text-sm font-semibold text-zinc-200 transition hover:bg-black/15"
                      >
                        ← Home
                      </button>
                    </div>

                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
                      <button
                        type="button"
                        onClick={() => setShowSlideRail((v) => !v)}
                        className="inline-flex h-10 items-center justify-center rounded-xl border border-white/10 bg-black/30 px-4 text-sm font-semibold text-zinc-200 transition hover:bg-black/15"
                      >
                        {showSlideRail ? "Hide slides panel" : "Show slides panel"}
                      </button>
                        <button
                          type="button"
                          disabled={exporting}
                          onClick={() => void handleExportPptx()}
                          className="inline-flex h-10 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 text-sm font-semibold text-amber-100 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                          title="Download the full PPTX using the current Deck Preview edits."
                        >
                          Download Preview PPT
                        </button>
                      <button
                        type="button"
                        disabled={loadingPremiumSample}
                        onClick={() => void handleLoadPremiumSampleDeck()}
                        title="Replaces all slides with the built-in premium AI deck (try export after). Revert via git if you don’t like it."
                        className="inline-flex h-10 items-center justify-center rounded-xl border border-violet-400/35 bg-violet-500/12 px-4 text-sm font-semibold text-violet-100 transition hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {loadingPremiumSample ? "Loading..." : "Try premium sample"}
                      </button>
                      <div className="relative" ref={exportMenuRef}>
                        <button
                          type="button"
                          onClick={() => setExportMenuOpen((v) => !v)}
                          disabled={exporting}
                          className="inline-flex h-10 min-w-[7.5rem] items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-300 via-amber-300 to-orange-400 px-5 text-sm font-black text-black shadow-[0_10px_30px_rgba(251,191,36,0.3)] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
                          aria-expanded={exportMenuOpen}
                          aria-haspopup="menu"
                        >
                          Export
                          <span className="text-[10px] font-bold opacity-80" aria-hidden>
                            ▾
                          </span>
                        </button>
                        {exportMenuOpen ? (
                          <div
                            role="menu"
                            className="absolute right-0 top-full z-50 mt-2 min-w-[240px] overflow-hidden rounded-2xl border border-white/15 bg-zinc-900/95 py-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.5)] backdrop-blur-xl"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              disabled={exporting}
                              onClick={() => {
                                setExportMenuOpen(false);
                                void handleExportPptx();
                              }}
                              className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-zinc-100 transition hover:bg-white/10 disabled:opacity-50"
                            >
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-black text-xs font-black text-amber-300">
                                PPT
                              </span>
                              <span>
                                <span className="block">PowerPoint</span>
                                <span className="text-[11px] font-normal text-zinc-500">.pptx download</span>
                              </span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              disabled={exporting}
                              onClick={() => {
                                setExportMenuOpen(false);
                                void handleExportPdf();
                              }}
                              className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-zinc-100 transition hover:bg-white/10 disabled:opacity-50"
                            >
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-500/20 text-xs font-black text-red-300">
                                PDF
                              </span>
                              <span>
                                <span className="block">PDF</span>
                                <span className="text-[11px] font-normal text-zinc-500">Text-based pages</span>
                              </span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              disabled={exporting}
                              onClick={() => void handleExportGoogleSlides()}
                              className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-zinc-100 transition hover:bg-white/10 disabled:opacity-50"
                            >
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-500/20 text-[10px] font-black leading-tight text-blue-200">
                                G
                              </span>
                              <span>
                                <span className="block">Google Slides</span>
                                <span className="text-[11px] font-normal text-zinc-500">Download .pptx, then import</span>
                              </span>
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="mt-6 max-h-[min(78vh,calc(100vh-10rem))] flex-1 overflow-y-auto pr-1">
                    <div className="space-y-20 pb-16 pt-2">
                      {slides.map((s) => (
                        <GammaSlideRenderer
                          key={s.id}
                          slide={s}
                          theme={gammaEditorTheme}
                          isSelected={s.id === selectedSlideId}
                          onSelect={() => setSelectedSlideId(s.id)}
                          onCustomize={() => {
                            setSelectedSlideId(s.id);
                            setCustomizeOpen(true);
                          }}
                          onAiEdit={() => {
                            setSelectedSlideId(s.id);
                            setAiEditOpen(true);
                          }}
                          onImageEdit={() => {
                            setSelectedSlideId(s.id);
                            setAiEditOpen(true);
                          }}
                          onRichContentPatch={(slideId, patch) => void handleRichContentPatch(slideId, patch)}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="order-3 w-full shrink-0 lg:w-[22rem]">
                <div className="rounded-3xl border border-white/10 bg-zinc-900/50 p-4">
                  <div className="text-xs font-semibold text-zinc-400">Edit slide</div>
                  {!selectedSlide ? (
                    <div className="mt-3 text-sm text-zinc-500">Pick a slide in the list or on the canvas.</div>
                  ) : (
                    <div className="mt-4 space-y-4">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setCustomizeOpen(true)}
                          className="min-w-[7rem] flex-1 rounded-2xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-bold text-zinc-100 hover:bg-white/10"
                        >
                          Customize layout
                        </button>
                        <button
                          type="button"
                          onClick={() => setAiEditOpen(true)}
                          className="min-w-[7rem] flex-1 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-100 hover:bg-amber-500/20"
                        >
                          ✦ AI edit
                        </button>
                        <button
                          type="button"
                          disabled={aiUndoStack.length === 0}
                          onClick={() => void handleAiUndo()}
                          title="Undo the last change made from the AI edit panel (this deck)"
                          className="min-w-[7rem] flex-1 rounded-2xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-bold text-zinc-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Undo AI
                        </button>
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-zinc-300">Title</label>
                        <input
                          className="mt-2 w-full rounded-2xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-zinc-100 outline-none focus:ring-2 focus:ring-amber-400/40"
                          value={draftTitle}
                          onChange={(e) => setDraftTitle(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-zinc-300">Bullets (one per line)</label>
                        <textarea
                          className="mt-2 min-h-[110px] w-full resize-none rounded-2xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-zinc-100 outline-none focus:ring-2 focus:ring-amber-400/40"
                          value={draftBulletsText}
                          onChange={(e) => setDraftBulletsText(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-zinc-300">Key message</label>
                        <input
                          className="mt-2 w-full rounded-2xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-zinc-100 outline-none focus:ring-2 focus:ring-amber-400/40"
                          value={draftKeyMessage}
                          onChange={(e) => setDraftKeyMessage(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-zinc-300">Speaker notes</label>
                        <textarea
                          className="mt-2 min-h-[80px] w-full resize-none rounded-2xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-zinc-100 outline-none focus:ring-2 focus:ring-amber-400/40"
                          value={draftSpeakerNotes}
                          onChange={(e) => setDraftSpeakerNotes(e.target.value)}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleSaveSlide}
                        className="w-full rounded-2xl bg-zinc-100 px-4 py-3 text-sm font-bold text-zinc-900 hover:bg-white"
                      >
                        Save slide
                      </button>
                    </div>
                  )}

                  {error ? (
                    <div className="mt-4 rounded-2xl border border-red-400/30 bg-red-950/50 px-4 py-3 text-sm text-red-200">
                      {error}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </main>
      ) : null}

      <SlideCustomizePopover
        open={customizeOpen && !!selectedSlide}
        onClose={() => setCustomizeOpen(false)}
        style={selectedSlide ? getMergedGammaStyle(selectedSlide) : {}}
        onApply={(next) => {
          void handleApplyGammaStyle(next);
          setCustomizeOpen(false);
        }}
      />

      {aiEditOpen && selectedSlide ? (
        <AISlideEditor
          open={true}
          onClose={() => setAiEditOpen(false)}
          slide={selectedSlide}
          onBeforeAiSlideChange={pushAiUndoSnapshot}
          onOptimisticUpdate={(updated) => {
            setPresentation((prev) => {
              if (!prev) return prev;
              return { ...prev, slides: prev.slides.map((s) => (s.id === updated.id ? updated : s)) };
            });
            const fields = extractSlideFields(updated);
            setDraftTitle(updated.title);
            setDraftBulletsText(fields.bulletsText);
            setDraftKeyMessage(fields.keyMessage);
            setDraftSpeakerNotes(fields.speakerNotes);
          }}
        />
      ) : null}
    </div>
  );
}

