"use client";

import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";
import type { ApiSlide, SlideContent } from "@/lib/types";
import type { GammaSlideStyle } from "@/lib/gammaTypes";
import { getMergedGammaStyle } from "@/lib/gammaDefaults";
import { ChartRenderer, type ChartPayload } from "@/components/charts/ChartRenderer";
import { plainToRuns, runsToPlain, type RichTextRun } from "@/lib/richText";
import { RichTextBlock } from "@/components/gamma/RichTextBlock";
import { DeckRichFormattingToolbar } from "@/components/gamma/DeckRichFormattingToolbar";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Bold emphasis words from Slide Quality Enhancement (case-insensitive). */
function renderWithEmphasis(text: string, words: string[]): ReactNode {
  const trimmed = words.map((w) => w.trim()).filter(Boolean);
  if (!trimmed.length || !text) return text;
  const pattern = new RegExp(`(${trimmed.map(escapeRegExp).join("|")})`, "gi");
  const parts: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  const copy = text;
  while ((m = pattern.exec(copy)) !== null) {
    if (m.index > last) parts.push(copy.slice(last, m.index));
    parts.push(
      <strong key={`${m.index}-${m[0]}`} className="font-semibold">
        {m[0]}
      </strong>,
    );
    last = m.index + m[0].length;
  }
  if (last < copy.length) parts.push(copy.slice(last));
  return parts.length ? <>{parts}</> : text;
}

function hexToRgba(hex: string, alpha: number) {
  const raw = hex.replace("#", "").trim();
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function hashOf(text: string): number {
  return text.split("").reduce((acc, ch, i) => (acc + ch.charCodeAt(0) * (i + 1)) % 2147483647, 0);
}

type Theme = {
  pageBg: string;
  cardBg: string;
  accent: string;
  body: string;
  titleGradientFrom: string;
  titleGradientTo: string;
  /** Plain title color when `gradientTitle` is off (matches template title color). */
  titleColor?: string;
  /** Muted line for key message (optional). */
  keyMuted?: string;
};

type Props = {
  slide: ApiSlide;
  theme: Theme;
  isSelected: boolean;
  onSelect: () => void;
  showChrome?: boolean;
  onCustomize?: () => void;
  onAiEdit?: () => void;
  onImageEdit?: () => void;
  /** When set, title/bullets support inline formatting and persist to slide.content. */
  onRichContentPatch?: (slideId: string, patch: Partial<SlideContent>) => void | Promise<void>;
};

/**
 * Deck preview uses structured layouts only.
 * We do NOT map PPTX visualPlan (inch coords → %) here — that caused overlapping title/bullets at preview size.
 * PPTX export uses the same layout presets (see backend `gamma-export-pptx.ts`).
 */
export function GammaSlideRenderer({
  slide,
  theme,
  isSelected,
  onSelect,
  showChrome = true,
  onCustomize,
  onAiEdit,
  onImageEdit,
  onRichContentPatch,
}: Props) {
  const [richToolbarActive, setRichToolbarActive] = useState(false);
  const g = getMergedGammaStyle(slide) as GammaSlideStyle & {
    layoutPreset: NonNullable<GammaSlideStyle["layoutPreset"]>;
    fontSize: number;
    fontWeight: number;
  };
  const bullets = Array.isArray(slide.content.bullets) ? (slide.content.bullets as string[]) : [];
  const maxBullets = g.textPrimary ? 7 : 5;
  const bulletsDisplay = bullets.slice(0, maxBullets);
  const refs = Array.isArray(slide.content.references) ? (slide.content.references as string[]) : [];
  const keyMessage = typeof slide.content.keyMessage === "string" ? slide.content.keyMessage : "";
  const subtitle =
    typeof slide.content.subtitle === "string" && slide.content.subtitle.trim().length > 0
      ? slide.content.subtitle.trim()
      : "";
  const highlightLine =
    (typeof slide.content.highlight === "string" && slide.content.highlight.trim().length > 0
      ? slide.content.highlight.trim()
      : "") || keyMessage;
  const qualityScore =
    typeof slide.content.qualityScore === "number" && !Number.isNaN(slide.content.qualityScore)
      ? slide.content.qualityScore
      : undefined;
  const emphasisWords = g.emphasisWords ?? [];
  const bulletMarker = g.bulletMarker ?? "circle";
  const chart = (slide.content.chart ?? null) as ChartPayload | null;
  const generatedImageUrl = typeof slide.content.generatedImageUrl === "string" ? slide.content.generatedImageUrl : "";
  const splitTitleSizeClass =
    slide.title.length > 78
      ? "text-base sm:text-lg md:text-xl"
      : slide.title.length > 52
        ? "text-lg sm:text-xl md:text-2xl"
        : "text-xl sm:text-2xl md:text-3xl";

  const cardBg = g.cardColor ?? theme.cardBg;
  const align =
    g.contentAlign === "top" ? "justify-start" : g.contentAlign === "bottom" ? "justify-end" : "justify-center";
  const maxW = g.cardWidth === "M" ? "max-w-3xl" : "max-w-5xl";

  const titleClass = g.gradientTitle
    ? "bg-gradient-to-r from-rose-200 via-orange-200 to-amber-200 bg-clip-text text-transparent"
    : "";
  const plainTitleColor = theme.titleColor ?? theme.accent;
  const titleStyle =
    g.gradientTitle === true
      ? { wordBreak: "break-word" as const }
      : { wordBreak: "break-word" as const, color: plainTitleColor };

  const bodyPt = g.fontSize;
  // Prevent user-selected large font sizes from making the title collide with bullets.
  const titlePtCap = g.layoutPreset === "hero_split" || g.layoutPreset === "two_column" ? 34 : 28;
  const titlePt = Math.min(titlePtCap, Math.max(bodyPt + 3, Math.round(bodyPt * 1.08)));
  const typoBody: CSSProperties = {
    fontFamily: g.fontFamily,
    fontWeight: g.fontWeight,
    fontSize: `${bodyPt}pt`,
  };
  const typoTitle: CSSProperties = {
    fontFamily: g.fontFamily,
    fontWeight: Math.max(g.fontWeight, 500),
    fontSize: `${titlePt}pt`,
  };
  const titleRuns = Array.isArray(slide.content.titleRuns) ? (slide.content.titleRuns as RichTextRun[]) : undefined;
  const bulletRuns = Array.isArray(slide.content.bulletRuns)
    ? (slide.content.bulletRuns as RichTextRun[][])
    : undefined;
  const richEdit = Boolean(onRichContentPatch);
  const titleFontClass = g.fontFamily ? "" : "font-display";

  const patchTitle = (runs: RichTextRun[]) => {
    void onRichContentPatch?.(slide.id, { titleRuns: runs, title: runsToPlain(runs) });
  };
  const patchBulletLine = (index: number, runs: RichTextRun[]) => {
    const nextBullets = bullets.slice();
    nextBullets[index] = runsToPlain(runs);
    const nextRuns: RichTextRun[][] = bullets.map((_, i) => {
      if (i === index) return runs;
      return bulletRuns?.[i]?.length ? bulletRuns[i]! : plainToRuns(bullets[i] ?? "");
    });
    void onRichContentPatch?.(slide.id, { bullets: nextBullets, bulletRuns: nextRuns });
  };

  return (
    <div
      className={[
        "group relative mx-auto w-full scroll-mt-24 transition-[box-shadow,transform] duration-200",
        maxW,
        g.fullBleed ? "px-0" : "px-2",
      ].join(" ")}
    >
      <button
        type="button"
        onClick={onSelect}
        className={[
          "relative flex w-full min-h-0 flex-col overflow-hidden rounded-2xl border text-left shadow-2xl ring-offset-2 transition",
          "aspect-[16/9] focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80",
          isSelected ? "ring-2 ring-amber-400/90" : "ring-transparent",
        ].join(" ")}
        style={{
          background: theme.pageBg,
          borderColor: hexToRgba(theme.accent, 0.22),
        }}
      >
        {qualityScore != null ? (
          <span
            className="pointer-events-none absolute right-2 top-2 z-20 rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums sm:right-3 sm:top-3 sm:text-[11px]"
            style={{
              borderColor: hexToRgba(theme.accent, 0.45),
              background: hexToRgba(cardBg, 0.92),
              color: hexToRgba(theme.body, 0.95),
            }}
            title="Slide quality score"
          >
            {qualityScore.toFixed(1)}
          </span>
        ) : null}
        {g.layoutPreset === "hero_split" || g.layoutPreset === "two_column" ? (
          <div
            className={`flex h-full min-h-0 w-full flex-row ${align} ${g.imagePlacement === "right" ? "flex-row-reverse" : ""}`}
          >
            {/* Visual column */}
            <div
              className={`relative h-full w-[38%] shrink-0 overflow-hidden sm:w-[40%] ${g.imagePlacement === "right" ? "border-l" : "border-r"}`}
              style={
                g.imagePlacement === "right"
                  ? { borderLeftColor: hexToRgba(theme.accent, 0.28) }
                  : { borderRightColor: hexToRgba(theme.accent, 0.28) }
              }
            >
              {generatedImageUrl ? (
                <img
                  src={generatedImageUrl}
                  alt="Slide visual"
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : (
                <>
                  <div
                    className="absolute inset-0"
                    style={{
                      backgroundImage: `linear-gradient(145deg, ${hexToRgba(theme.accent, 0.35)}, ${hexToRgba(
                        theme.titleGradientTo,
                        0.15,
                      )} 60%, transparent)`,
                    }}
                  />
                  <div className="absolute inset-0 flex items-center justify-center p-3">
                    <div
                      className="max-h-[85%] max-w-[90%] rounded-2xl opacity-80"
                      style={{
                        aspectRatio: "4/3",
                        background: `radial-gradient(circle at 30% 30%, ${hexToRgba(theme.accent, 0.5)}, transparent 70%)`,
                        boxShadow: `0 0 60px ${hexToRgba(theme.accent, 0.25)}`,
                      }}
                    />
                  </div>
                </>
              )}
              {generatedImageUrl ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onImageEdit?.();
                  }}
                  className="absolute right-2 top-2 z-20 rounded-md border border-white/20 bg-black/45 px-2 py-1 text-[10px] font-semibold text-white hover:bg-black/60"
                  title="Edit this image with AI"
                >
                  Edit image
                </button>
              ) : null}
              {refs[0] ? (
                <div
                  className="absolute bottom-2 left-2 right-2 line-clamp-2 text-center text-[9px] font-medium leading-tight sm:text-[10px]"
                  style={{ color: hexToRgba(theme.body, 0.55) }}
                >
                  {refs[0]}
                </div>
              ) : null}
            </div>

            {/* Copy column: flex stack so title never overlaps bullets */}
            <div
              className="flex min-h-0 min-w-0 flex-1 flex-col px-4 py-4 sm:px-6 sm:py-5"
              style={{ background: hexToRgba(cardBg, 0.94) }}
            >
              {richEdit ? (
                <RichTextBlock
                  runs={titleRuns}
                  plain={slide.title}
                  className={`line-clamp-4 shrink-0 leading-tight ${splitTitleSizeClass} ${titleClass} ${titleFontClass} font-semibold`}
                  style={{ ...titleStyle, ...typoTitle }}
                  emphasisWords={titleRuns?.length ? [] : emphasisWords}
                  editable
                  onPatchRuns={patchTitle}
                  onRichUiChange={setRichToolbarActive}
                />
              ) : titleRuns?.length ? (
                <RichTextBlock
                  runs={titleRuns}
                  plain={slide.title}
                  className={`line-clamp-4 shrink-0 leading-tight ${splitTitleSizeClass} ${titleClass} ${titleFontClass} font-semibold`}
                  style={{ ...titleStyle, ...typoTitle }}
                  emphasisWords={emphasisWords}
                />
              ) : (
                <h2
                  className={`line-clamp-4 shrink-0 font-semibold leading-tight ${splitTitleSizeClass} ${titleClass} ${titleFontClass}`}
                  style={{ ...titleStyle, ...typoTitle }}
                >
                  {renderWithEmphasis(slide.title, emphasisWords)}
                </h2>
              )}
              {subtitle ? (
                <p
                  className="mt-1 line-clamp-1 shrink-0 text-[11px] font-medium leading-snug sm:text-xs"
                  style={{ color: hexToRgba(theme.body, 0.72), ...typoBody, fontSize: "11pt" }}
                >
                  {renderWithEmphasis(subtitle, emphasisWords)}
                </p>
              ) : null}
              <div className="mt-2 min-h-0 flex-1 overflow-y-auto pr-1 [scrollbar-width:thin]">
                <ul className="space-y-2 text-left leading-snug sm:leading-relaxed">
                  {bulletsDisplay.map((b, i) => (
                    <li key={i} className="flex gap-2">
                      <span
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                        style={
                          g.gradientTitle
                            ? {
                                backgroundImage:
                                  "linear-gradient(to bottom right, rgb(252 165 165), rgb(253 186 116))",
                              }
                            : { background: theme.accent }
                        }
                      />
                      <RichTextBlock
                        runs={bulletRuns?.[i]}
                        plain={b}
                        className="min-w-0 text-[12px] sm:text-[13px]"
                        style={{ color: theme.body, ...typoBody }}
                        emphasisWords={bulletRuns?.[i]?.length ? [] : emphasisWords}
                        editable={richEdit}
                        onPatchRuns={richEdit ? (r) => patchBulletLine(i, r) : undefined}
                        onRichUiChange={setRichToolbarActive}
                      />
                    </li>
                  ))}
                </ul>
              </div>
              {highlightLine ? (
                <p
                  className="mt-2 line-clamp-2 shrink-0 border-l-2 pl-3 text-[11px] font-semibold leading-snug sm:text-xs"
                  style={{
                    borderColor: hexToRgba(theme.accent, 0.7),
                    color: theme.keyMuted ?? hexToRgba(theme.body, 0.95),
                  }}
                >
                  {renderWithEmphasis(highlightLine, emphasisWords)}
                </p>
              ) : null}
            </div>
          </div>
        ) : g.layoutPreset === "three_cards" ? (
          <div
            className={`flex h-full min-h-0 flex-col ${align} px-4 py-5 sm:px-8 sm:py-6`}
            style={{ background: hexToRgba(cardBg, 0.95) }}
          >
            <h2
              className={`shrink-0 px-1 text-center text-lg font-semibold leading-tight sm:text-2xl ${titleClass} ${titleFontClass}`}
              style={{ ...titleStyle, ...typoTitle }}
            >
              {renderWithEmphasis(slide.title, emphasisWords)}
            </h2>
            {subtitle ? (
              <p
                className="mx-auto mt-2 line-clamp-2 max-w-2xl text-center text-[11px] font-medium sm:text-xs"
                style={{ color: hexToRgba(theme.body, 0.72) }}
              >
                {renderWithEmphasis(subtitle, emphasisWords)}
              </p>
            ) : null}
            <div className="mt-4 grid min-h-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
              {[0, 1, 2].map((i) => {
                // Cards should always show 3 strong cards; use the first 3 full bullets (not truncated display)
                // and derive a body when the bullet isn't in "Title: body" form.
                const line = bullets[i] ?? bullets[0] ?? "—";
                const raw = String(line).trim();
                const colonIdx = raw.indexOf(":");
                const hasColon = colonIdx > 0 && colonIdx < raw.length - 2;
                const titlePart = hasColon ? raw.slice(0, colonIdx).trim() : raw.slice(0, 46);
                let bodyPart = hasColon ? raw.slice(colonIdx + 1).trim() : "";
                if (!bodyPart) {
                  // Fill body from the remainder of the bullet, or fall back to description/highlight.
                  const remainder = raw.slice(titlePart.length).replace(/^[-—:]\s*/, "").trim();
                  bodyPart = remainder || (typeof slide.content.description === "string" ? slide.content.description : "") || highlightLine || "";
                }
                bodyPart = bodyPart.trim();
                return (
                  <div
                    key={i}
                    className="flex min-h-0 flex-col rounded-xl border bg-black/10 p-3 shadow-inner sm:p-4"
                    style={{
                      borderColor: hexToRgba(theme.accent, 0.22),
                      borderLeftWidth: 3,
                      borderLeftColor: hexToRgba(theme.accent, 0.85),
                    }}
                  >
                    <div className="line-clamp-2 text-xs font-semibold sm:text-sm" style={{ color: plainTitleColor }}>
                      {renderWithEmphasis(titlePart, emphasisWords)}
                    </div>
                    <div className="mt-2 line-clamp-6 text-[11px] leading-relaxed sm:text-xs" style={{ color: theme.body }}>
                      {renderWithEmphasis(bodyPart || "—", emphasisWords)}
                    </div>
                  </div>
                );
              })}
            </div>
            {highlightLine ? (
              <p
                className="mt-3 line-clamp-3 shrink-0 text-center text-[11px] font-semibold leading-snug sm:text-xs"
                style={{ color: theme.keyMuted ?? hexToRgba(theme.body, 0.88) }}
              >
                {renderWithEmphasis(highlightLine, emphasisWords)}
              </p>
            ) : null}
          </div>
        ) : g.layoutPreset === "stats_split" ? (
          <div
            className={`flex h-full min-h-0 flex-col ${align} px-6 py-6 sm:px-8 sm:py-8`}
            style={{ background: hexToRgba(cardBg, 0.95) }}
          >
            <h2
              className={`mb-4 line-clamp-3 shrink-0 text-center text-lg font-semibold leading-tight sm:mb-6 sm:text-2xl ${titleClass} ${titleFontClass}`}
              style={{ ...titleStyle, ...typoTitle }}
            >
              {renderWithEmphasis(slide.title, emphasisWords)}
            </h2>
            {subtitle ? (
              <p
                className="-mt-2 mb-4 line-clamp-2 text-center text-[11px] font-medium sm:text-xs"
                style={{ color: hexToRgba(theme.body, 0.72) }}
              >
                {renderWithEmphasis(subtitle, emphasisWords)}
              </p>
            ) : null}
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-4 sm:gap-8">
              {[0, 1].map((i) => {
                const rawLine = bulletsDisplay[i] ?? "—";
                const statMatch = rawLine.match(/^(\d+%?)\s+(.+)/);
                const big = statMatch ? statMatch[1] : rawLine.slice(0, 8);
                const label = statMatch ? statMatch[2] : rawLine.slice(8) || "Metric";
                return (
                  <div key={i} className="flex min-h-0 flex-col items-center justify-center text-center">
                    <div className="text-2xl font-black tracking-tight sm:text-4xl md:text-5xl" style={{ color: plainTitleColor }}>
                      {big}
                    </div>
                    <div className="mt-2 line-clamp-4 text-xs font-semibold sm:text-sm" style={{ color: theme.body }}>
                      {renderWithEmphasis(label, emphasisWords)}
                    </div>
                  </div>
                );
              })}
            </div>
            {highlightLine ? (
              <p
                className="mt-6 line-clamp-4 shrink-0 text-center text-xs font-semibold leading-relaxed sm:text-sm"
                style={{ color: theme.keyMuted ?? hexToRgba(theme.body, 0.92) }}
              >
                {renderWithEmphasis(highlightLine, emphasisWords)}
              </p>
            ) : null}
          </div>
        ) : bullets.length === 0 &&
          (slide.content as { layoutType?: string }).layoutType === "section_break" ? (
          <div
            className="flex h-full min-h-0 flex-col items-center justify-center px-8 py-10"
            style={{ background: hexToRgba(cardBg, 0.95) }}
          >
            <h2
              className={`max-w-[95%] text-center text-2xl font-semibold leading-tight sm:text-4xl ${titleClass} ${titleFontClass}`}
              style={{ ...titleStyle, ...typoTitle }}
            >
              {renderWithEmphasis(slide.title, emphasisWords)}
            </h2>
            {subtitle ? (
              <p className="mt-3 max-w-xl text-center text-sm font-medium" style={{ color: hexToRgba(theme.body, 0.75) }}>
                {renderWithEmphasis(subtitle, emphasisWords)}
              </p>
            ) : null}
            {highlightLine ? (
              <p className="mt-6 max-w-xl text-center text-sm font-semibold" style={{ color: theme.keyMuted ?? hexToRgba(theme.body, 0.88) }}>
                {renderWithEmphasis(highlightLine, emphasisWords)}
              </p>
            ) : null}
          </div>
        ) : (
          <div
            className={`flex h-full min-h-0 flex-col px-5 py-6 sm:px-10 sm:py-8 ${align}`}
            style={{ background: hexToRgba(cardBg, 0.95) }}
          >
            {richEdit ? (
              <RichTextBlock
                runs={titleRuns}
                plain={slide.title}
                className={`${
                  g.textPrimary ? "line-clamp-4" : "line-clamp-3"
                } shrink-0 text-center leading-snug ${titleClass} ${titleFontClass} font-semibold`}
                style={{ ...titleStyle, ...typoTitle }}
                emphasisWords={titleRuns?.length ? [] : emphasisWords}
                editable
                onPatchRuns={patchTitle}
                onRichUiChange={setRichToolbarActive}
              />
            ) : titleRuns?.length ? (
              <RichTextBlock
                runs={titleRuns}
                plain={slide.title}
                className={`${
                  g.textPrimary ? "line-clamp-4" : "line-clamp-3"
                } shrink-0 text-center leading-snug ${titleClass} ${titleFontClass} font-semibold`}
                style={{ ...titleStyle, ...typoTitle }}
                emphasisWords={emphasisWords}
              />
            ) : (
              <h2
                className={`${
                  g.textPrimary ? "line-clamp-4" : "line-clamp-3"
                } shrink-0 text-center text-lg font-semibold leading-snug sm:text-2xl md:text-3xl ${titleClass} ${titleFontClass}`}
                style={{ ...titleStyle, ...typoTitle }}
              >
                {renderWithEmphasis(slide.title, emphasisWords)}
              </h2>
            )}
            <div className="mx-auto mt-5 min-h-0 w-full max-w-5xl flex-1 overflow-y-auto px-1 [scrollbar-width:thin]">
              {(() => {
                const slideType = typeof slide.content.slideType === "string" ? slide.content.slideType.toLowerCase() : "";
                const visualPriority =
                  slide.content.visualPriority === "low" ||
                  slide.content.visualPriority === "medium" ||
                  slide.content.visualPriority === "high"
                    ? slide.content.visualPriority
                    : "medium";
                const contentDensity =
                  slide.content.contentDensity === "low" ||
                  slide.content.contentDensity === "medium" ||
                  slide.content.contentDensity === "high"
                    ? slide.content.contentDensity
                    : "medium";
                const premium = Boolean((slide.content as { premiumDeckIntent?: boolean }).premiumDeckIntent);
                const textPrimary = g.textPrimary === true;
                const shouldUseSupportImage = premium
                  ? !textPrimary && Boolean(generatedImageUrl)
                  : visualPriority === "high"
                    ? true
                    : slideType === "visual" || slideType === "hero" || slideType === "comparison"
                      ? true
                      : contentDensity === "high" || bulletsDisplay.length >= 6
                        ? false
                        : hashOf(`${slide.title}|${highlightLine}|${bulletsDisplay.join("|")}`) % 3 === 0;
                const hasImage = Boolean(generatedImageUrl) && shouldUseSupportImage;
                const imageOnLeft = g.imagePlacement
                  ? g.imagePlacement === "left"
                  : hashOf(`${slide.title}|${highlightLine}`) % 2 === 0;
                return (
                  <div className={`grid h-full gap-5 ${hasImage ? "grid-cols-[34%_1fr]" : "grid-cols-1"}`}>
                    {hasImage && imageOnLeft ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onImageEdit?.();
                        }}
                        className="block h-44 w-full self-start"
                        title="Edit this image with AI"
                      >
                        <img
                          src={generatedImageUrl}
                          alt="Slide visual"
                          className="h-full w-full rounded-xl border border-white/10 object-cover"
                        />
                      </button>
                    ) : null}

                    <div className="min-w-0">
                      {chart ? <ChartRenderer chart={chart} className="mb-4" /> : null}
                      <ul className="space-y-3 text-left leading-relaxed">
                        {bulletsDisplay.map((b, i) => (
                          <li key={i} className="flex gap-3">
                            {/* Bullet marker icon (replaces hardcoded 01/02/03 numbering). */}
                            {bulletMarker === "circle" ? (
                              <span
                                className="mt-1.5 shrink-0 h-2.5 w-2.5 rounded-full"
                                style={{ background: hexToRgba(theme.accent, 0.85) }}
                              />
                            ) : bulletMarker === "square" ? (
                              <span
                                className="mt-1.5 shrink-0 h-2.5 w-2.5 rounded-sm"
                                style={{ background: hexToRgba(theme.accent, 0.85) }}
                              />
                            ) : bulletMarker === "check" ? (
                              <span
                                className="mt-0.5 shrink-0 text-[12px] font-bold leading-none"
                                style={{ color: hexToRgba(theme.accent, 0.9) }}
                              >
                                ✓
                              </span>
                            ) : (
                              <span
                                className="mt-0.5 shrink-0 text-[12px] font-bold leading-none"
                                style={{ color: hexToRgba(theme.accent, 0.9) }}
                              >
                                →
                              </span>
                            )}
                            <RichTextBlock
                              runs={bulletRuns?.[i]}
                              plain={b}
                              className="min-w-0 text-sm sm:text-base"
                              style={{ color: theme.body, ...typoBody }}
                              emphasisWords={bulletRuns?.[i]?.length ? [] : emphasisWords}
                              editable={richEdit}
                              onPatchRuns={richEdit ? (r) => patchBulletLine(i, r) : undefined}
                              onRichUiChange={setRichToolbarActive}
                            />
                          </li>
                        ))}
                      </ul>
                    </div>

                    {hasImage && !imageOnLeft ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onImageEdit?.();
                        }}
                        className="block h-44 w-full self-start"
                        title="Edit this image with AI"
                      >
                        <img
                          src={generatedImageUrl}
                          alt="Slide visual"
                          className="h-full w-full rounded-xl border border-white/10 object-cover"
                        />
                      </button>
                    ) : null}
                  </div>
                );
              })()}
            </div>
            {highlightLine ? (
              <div
                className="mx-auto mt-4 line-clamp-4 max-w-2xl shrink-0 rounded-xl border bg-black/15 px-4 py-3 text-center text-xs font-semibold leading-snug sm:mt-6 sm:text-sm"
                style={{
                  borderColor: hexToRgba(theme.accent, 0.35),
                  color: theme.keyMuted ?? hexToRgba(theme.body, 0.95),
                }}
              >
                {renderWithEmphasis(highlightLine, emphasisWords)}
              </div>
            ) : null}
          </div>
        )}
      </button>

      {showChrome ? (
        <div className="pointer-events-none absolute -bottom-10 left-1/2 z-10 flex -translate-x-1/2 gap-2 opacity-0 transition group-hover:pointer-events-auto group-hover:opacity-100">
          <ToolbarBtn icon="+" title="Add block" onClick={() => {}} />
          <ToolbarBtn icon="✦" title="AI" onClick={onAiEdit} />
          <ToolbarBtn icon="▦" title="Layout" onClick={onCustomize} />
        </div>
      ) : null}
      <DeckRichFormattingToolbar active={richToolbarActive && !!onRichContentPatch} />
    </div>
  );
}

function ToolbarBtn({ icon, title, onClick }: { icon: string; title: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-zinc-900/95 text-sm text-zinc-200 shadow-lg backdrop-blur hover:bg-zinc-800"
    >
      {icon}
    </button>
  );
}
