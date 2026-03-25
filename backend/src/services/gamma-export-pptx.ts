/**
 * PPTX layouts aligned with next-frontend `GammaSlideRenderer` + `LfAiApp` `gammaEditorTheme`
 * (dark canvas #05070c, card #0c1118, white titles, slate body, orange bullet accents).
 */

import type { GammaExportPreset } from "../lib/gamma-export-preset";
import { GAMMA_DECK_PREVIEW } from "../lib/gamma-deck-theme";

function normalizeHexColor(input: string | undefined, fallback: string): string {
  const raw = (input ?? fallback).replace("#", "").trim();
  if (raw.length === 3) {
    return raw
      .split("")
      .map((c) => c + c)
      .join("")
      .toUpperCase();
  }
  return raw.padStart(6, "0").slice(0, 6).toUpperCase();
}

type SlideApi = {
  addText: (text: string | unknown[], opts?: Record<string, unknown>) => void;
  addShape: (name: string, opts: Record<string, unknown>) => void;
  addImage: (opts: Record<string, unknown>) => void;
};

type RichRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
};

type Content = {
  bullets?: string[];
  keyMessage?: string;
  references?: string[];
  generatedImageUrl?: string;
  slideType?: string;
  visualPriority?: "low" | "medium" | "high";
  contentDensity?: "low" | "medium" | "high";
  premiumDeckIntent?: boolean;
  titleRuns?: RichRun[];
  bulletRuns?: RichRun[][];
  gammaStyle?: {
    cardColor?: string;
    imagePlacement?: "left" | "right";
    textPrimary?: boolean;
    bulletMarker?: "circle" | "square" | "check" | "arrow";
    fontFamily?: string;
    fontWeight?: number;
    fontSize?: number;
  };
};

function toPptxRuns(
  runs: RichRun[],
  base: { fontFace: string; fontSize: number; color: string; boldDefault?: boolean },
): Array<{ text: string; options: Record<string, unknown> }> {
  return runs.map((r) => ({
    text: r.text,
    options: {
      fontFace: base.fontFace,
      fontSize: base.fontSize,
      color: base.color,
      bold: r.bold ?? base.boldDefault,
      italic: r.italic,
      underline: r.underline ? { style: "sng" } : undefined,
      strike: r.strike ? "sngStrike" : undefined,
    },
  }));
}

export async function renderGammaDeckSlideToPptx(opts: {
  slide: SlideApi;
  slideW: number;
  slideH: number;
  title: string;
  content: Content;
  preset: GammaExportPreset;
  titleHex: string;
  bodyHex: string;
  cardFillHex: string;
  bgHex: string;
  /** Accent (template title color) — key message bar, borders */
  accentHex: string;
  /** Orange bullet dots — matches preview gradient bullets */
  bulletHex: string;
  /** Left visual column base */
  visualColHex: string;
  cardRadius: number;
  baseTitleSize: number;
  baseBodySize: number;
  fonts: { heading: string; body: string };
  getImagePathForQuery: (q: string) => Promise<string | null>;
}): Promise<void> {
  const {
    slide,
    slideW,
    slideH,
    title,
    content,
    preset,
    titleHex,
    bodyHex,
    cardFillHex,
    bgHex,
    accentHex,
    bulletHex,
    visualColHex,
    cardRadius,
    baseTitleSize,
    baseBodySize,
    fonts: themeFonts,
    getImagePathForQuery,
  } = opts;

  const gs = content.gammaStyle ?? {};
  const customFace = typeof gs.fontFamily === "string" && gs.fontFamily.trim() ? gs.fontFamily.trim() : "";
  let fonts = customFace ? { heading: customFace, body: customFace } : { ...themeFonts };
  const fw =
    typeof gs.fontWeight === "number"
      ? gs.fontWeight
      : typeof gs.fontWeight === "string"
        ? Number(gs.fontWeight)
        : 400;
  const bodyBoldDefault = fw >= 600;
  const titleBoldDefault = fw >= 600;
  const fzRaw = gs.fontSize;
  const fzCandidate = typeof fzRaw === "number" ? fzRaw : typeof fzRaw === "string" ? Number(fzRaw) : null;
  const fz =
    typeof fzCandidate === "number" && Number.isFinite(fzCandidate) && fzCandidate > 0
      ? Math.min(40, Math.max(8, fzCandidate))
      : null;
  // Make title size responsive to the user-selected body font size.
  // Previously we added a fixed offset which could keep titles "default big" even for small sizes.
  const effectiveBaseBody = fz ?? baseBodySize;
  const effectiveBaseTitle = fz != null ? Math.min(44, Math.round(fz * 1.15)) : baseTitleSize;

  const th = normalizeHexColor(titleHex, GAMMA_DECK_PREVIEW.titleText);
  const bh = normalizeHexColor(bodyHex, GAMMA_DECK_PREVIEW.bodyText);
  const ah = normalizeHexColor(accentHex, "1B6EF3");
  const bu = normalizeHexColor(bulletHex, GAMMA_DECK_PREVIEW.bulletAccent);
  const vch = normalizeHexColor(visualColHex, GAMMA_DECK_PREVIEW.visualColumnBg);
  const cf =
    typeof content.gammaStyle?.cardColor === "string" && content.gammaStyle.cardColor.length >= 4
      ? normalizeHexColor(content.gammaStyle.cardColor, cardFillHex)
      : normalizeHexColor(cardFillHex, "0A2540");

  const bullets = Array.isArray(content.bullets) ? content.bullets.filter((b) => typeof b === "string" && b.trim()) : [];
  const items = bullets.slice(0, 8);
  const keyMessage = typeof content.keyMessage === "string" ? content.keyMessage.trim() : "";
  const refs = Array.isArray(content.references) ? content.references.filter((r) => typeof r === "string") : [];

  const titleSize = preset === "hero_split" || preset === "two_column" ? effectiveBaseTitle + 2 : effectiveBaseTitle;
  const bodySize = effectiveBaseBody;
  const hashOf = (text: string) =>
    text.split("").reduce((acc, ch, i) => (acc + ch.charCodeAt(0) * (i + 1)) % 2147483647, 0);

  if (preset === "section_only") {
    slide.addShape("roundRect", {
      x: 0.5,
      y: 0.5,
      w: slideW - 1.0,
      h: slideH - 1.0,
      rectRadius: cardRadius,
      fill: { color: cf, transparency: 5 },
      line: { color: cf, transparency: 100, width: 0 },
    });
    slide.addText(title, {
      x: 1.0,
      y: 2.8,
      w: slideW - 2.0,
      h: 2.0,
      fontSize: Math.min(40, titleSize + 10),
      fontFace: fonts.heading,
      bold: titleBoldDefault,
      color: th,
      align: "center",
      valign: "middle",
    });
    if (keyMessage) {
      slide.addText(keyMessage, {
        x: 1.2,
        y: 5.0,
        w: slideW - 2.4,
        h: 1.2,
        fontSize: 14,
        fontFace: fonts.body,
        color: bh,
        align: "center",
      });
    }
    return;
  }

  if (preset === "hero_split" || preset === "two_column") {
    const margin = 0.45;
    const gutter = 0.25;
    const visualW = 5.15;
    const topY = 0.5;
    const panelH = slideH - 1.0;
    const imageOnRight = content.gammaStyle?.imagePlacement === "right";
    const visualX = imageOnRight ? slideW - margin - visualW : margin;
    const textX = imageOnRight ? margin : margin + visualW + gutter;
    const textW = imageOnRight ? slideW - margin - gutter - visualW - margin : slideW - (margin + visualW + gutter) - margin;

    /* Visual column — dark panel + soft accent glow (preview: gradient + radial) */
    slide.addShape("roundRect", {
      x: visualX,
      y: topY,
      w: visualW,
      h: panelH,
      rectRadius: 0.18,
      fill: { color: vch, transparency: 0 },
      line: { color: "FFFFFF", transparency: 85, width: 0.5 },
    });
    slide.addShape("ellipse", {
      x: visualX + 0.35,
      y: topY + 0.45,
      w: 2.4,
      h: 2.4,
      fill: { color: ah, transparency: 78 },
      line: { color: ah, transparency: 100, width: 0 },
    });
    slide.addShape("ellipse", {
      x: visualX + 2.4,
      y: topY + 3.0,
      w: 2.4,
      h: 2.0,
      fill: { color: bu, transparency: 72 },
      line: { color: bu, transparency: 100, width: 0 },
    });

    const imgSource =
      (typeof content.generatedImageUrl === "string" && content.generatedImageUrl.trim()) ||
      refs[0]?.trim();
    if (imgSource) {
      const imagePath = await getImagePathForQuery(imgSource).catch(() => null);
      if (imagePath) {
        slide.addImage({
          path: imagePath,
          x: visualX + 0.1,
          y: topY + 0.1,
          w: visualW - 0.2,
          h: panelH - 0.2,
          sizing: { type: "cover", w: visualW - 0.2, h: panelH - 0.2 },
        });
      }
    }

    if (refs[0]) {
      slide.addText(refs[0], {
        x: visualX + 0.2,
        y: topY + panelH - 0.55,
        w: visualW - 0.4,
        h: 0.45,
        fontSize: 7,
        fontFace: fonts.body,
        color: "94A3B8",
        align: "center",
        valign: "bottom",
      });
    }

    slide.addShape("roundRect", {
      x: textX,
      y: topY,
      w: textW,
      h: panelH,
      rectRadius: cardRadius,
      fill: { color: cf, transparency: 0 },
      line: { color: "FFFFFF", transparency: 90, width: 0.5 },
    });

    // Auto-fit title block to avoid collision with bullets on long titles.
    const titleBoxW = textW - 0.7;
    const approxCharsPerLine = Math.max(18, Math.floor(titleBoxW * 6.2));
    const titleLines = Math.max(1, Math.min(4, Math.ceil(title.length / approxCharsPerLine)));
    const titleMaxFont = 34;
    const fittedTitleSize = Math.min(
      titleMaxFont,
      title.length > 90
        ? Math.max(20, titleSize - 8)
        : title.length > 70
          ? Math.max(22, titleSize - 5)
          : titleSize,
    );
    const titleH = Math.min(1.95, 0.56 + titleLines * 0.34);

    const heroTitleRich = content.titleRuns?.length ? content.titleRuns : null;
    if (heroTitleRich?.length) {
      slide.addText(
        toPptxRuns(heroTitleRich, { fontFace: fonts.heading, fontSize: fittedTitleSize, color: th, boldDefault: titleBoldDefault }) as never,
        {
        x: textX + 0.35,
        y: topY + 0.35,
        w: titleBoxW,
        h: titleH,
        valign: "top",
        fit: "shrink",
        lineSpacingMultiple: 1.12,
        },
      );
    } else {
      slide.addText(title, {
        x: textX + 0.35,
        y: topY + 0.35,
        w: titleBoxW,
        h: titleH,
        fontSize: fittedTitleSize,
        fontFace: fonts.heading,
        bold: titleBoldDefault,
        color: th,
        valign: "top",
        fit: "shrink",
        lineSpacingMultiple: 1.12,
      });
    }

    const bulletsY = topY + 0.35 + titleH + 0.12;
    const keyBlockH = keyMessage ? 0.95 : 0.15;
    const bulletsH = Math.max(1.2, panelH - (bulletsY - topY) - keyBlockH);
    const bruns = Array.isArray(content.bulletRuns) ? (content.bulletRuns as RichRun[][]) : undefined;
    const bulletMarker = content.gammaStyle?.bulletMarker ?? "circle";
    const markerGlyph =
      bulletMarker === "square" ? "■" : bulletMarker === "check" ? "✓" : bulletMarker === "arrow" ? "→" : "●";
    const limitedItems = items.slice(0, 6);
    const bulletTextRuns: Array<{ text: string; options: Record<string, unknown> }> = [];
    for (let i = 0; i < limitedItems.length; i++) {
      const line = limitedItems[i] ?? "";
      const lineRuns =
        bruns?.[i]?.length
          ? toPptxRuns(bruns[i]!, {
              fontFace: fonts.body,
              fontSize: bodySize,
              color: bh,
              boldDefault: bodyBoldDefault,
            })
          : [
              {
                text: line,
                options: {
                  fontFace: fonts.body,
                  color: bh,
                  fontSize: bodySize,
                  bold: bodyBoldDefault,
                },
              },
            ];

      bulletTextRuns.push({
        text: `${markerGlyph}  `,
        options: { fontFace: fonts.body, color: bu, fontSize: Math.max(10, bodySize - 3), bold: false },
      });
      bulletTextRuns.push(...lineRuns);
      if (i < limitedItems.length - 1) {
        bulletTextRuns.push({ text: "\n", options: { fontFace: fonts.body, fontSize: bodySize, color: bh } });
      }
    }
    slide.addText(bulletTextRuns as Parameters<SlideApi["addText"]>[0], {
      x: textX + 0.4,
      y: bulletsY,
      w: textW - 0.8,
      h: bulletsH,
      fontSize: bodySize,
      fontFace: fonts.body,
      color: bh,
      valign: "top",
      fit: "resize",
      lineSpacingMultiple: 1.18,
    });

    if (keyMessage) {
      slide.addShape("rect", {
        x: textX + 0.4,
        y: topY + panelH - 0.95,
        w: 0.06,
        h: 0.65,
        fill: { color: ah, transparency: 15 },
        line: { color: ah, transparency: 100, width: 0 },
      });
      slide.addText(keyMessage, {
        x: textX + 0.55,
        y: topY + panelH - 0.95,
        w: textW - 1.0,
        h: 0.65,
        fontSize: 11,
        fontFace: fonts.body,
        bold: true,
        color: normalizeHexColor(undefined, GAMMA_DECK_PREVIEW.keyMuted),
      });
    }
    return;
  }

  if (preset === "three_cards") {
    slide.addShape("roundRect", {
      x: 0.5,
      y: 0.5,
      w: slideW - 1.0,
      h: slideH - 1.0,
      rectRadius: cardRadius,
      fill: { color: cf, transparency: 0 },
      line: { color: cf, transparency: 100, width: 0 },
    });

    slide.addText(title, {
      x: 0.9,
      y: 0.65,
      w: slideW - 1.8,
      h: 0.85,
      fontSize: titleSize,
      fontFace: fonts.heading,
      bold: titleBoldDefault,
      color: th,
      align: "center",
    });

    const cardW = (slideW - 1.4) / 3;
    const startX = 0.7;
    const cardY = 1.65;
    const cardH = 4.2;

    for (let i = 0; i < 3; i++) {
      const line = items[i] ?? items[0] ?? "—";
      const titlePart = line.includes(":") ? line.split(":")[0]!.trim() : line.slice(0, 50);
      const bodyPart = line.includes(":") ? line.slice(line.indexOf(":") + 1).trim() : "";

      const cx = startX + i * (cardW + 0.15);
      slide.addShape("roundRect", {
        x: cx,
        y: cardY,
        w: cardW,
        h: cardH,
        rectRadius: 0.1,
        fill: { color: bgHex, transparency: 25 },
        line: { color: th, transparency: 40, width: 0.5 },
      });
      slide.addText(titlePart, {
        x: cx + 0.2,
        y: cardY + 0.25,
        w: cardW - 0.4,
        h: 0.9,
        fontSize: 13,
        fontFace: fonts.heading,
        bold: titleBoldDefault,
        color: th,
      });
      if (bodyPart) {
        slide.addText(bodyPart, {
          x: cx + 0.2,
          y: cardY + 1.15,
          w: cardW - 0.4,
          h: cardH - 1.35,
          fontSize: 11,
          fontFace: fonts.body,
          color: bh,
          valign: "top",
        });
      }
    }

    if (keyMessage) {
      slide.addText(keyMessage, {
        x: 1.0,
        y: 6.15,
        w: slideW - 2.0,
        h: 0.9,
        fontSize: 11,
        fontFace: fonts.body,
        color: bh,
        align: "center",
      });
    }
    return;
  }

  if (preset === "stats_split") {
    slide.addShape("roundRect", {
      x: 0.5,
      y: 0.5,
      w: slideW - 1.0,
      h: slideH - 1.0,
      rectRadius: cardRadius,
      fill: { color: cf, transparency: 0 },
      line: { color: cf, transparency: 100, width: 0 },
    });

    slide.addText(title, {
      x: 0.9,
      y: 0.75,
      w: slideW - 1.8,
      h: 0.9,
      fontSize: titleSize,
      fontFace: fonts.heading,
      bold: titleBoldDefault,
      color: th,
      align: "center",
    });

    const parseStat = (raw: string) => {
      const m = raw.match(/^(\d+%?)\s+(.+)/);
      if (m) return { big: m[1], label: m[2] };
      return { big: raw.slice(0, 12), label: raw.slice(12) || "—" };
    };

    const a = parseStat(items[0] ?? "—");
    const b = parseStat(items[1] ?? "—");
    const hasNumericStats = /^(\d+%?)\s+/.test(items[0] ?? "") || /^(\d+%?)\s+/.test(items[1] ?? "");

    if (!hasNumericStats) {
      const left = items[0] ?? keyMessage ?? "Key takeaway";
      const right = items[1] ?? items[0] ?? "Next priority";
      const splitCard = (x: number, titleText: string, bodyText: string) => {
        slide.addShape("roundRect", {
          x,
          y: 2.0,
          w: 5.8,
          h: 2.75,
          rectRadius: 0.1,
          fill: { color: bgHex, transparency: 22 },
          line: { color: th, transparency: 45, width: 0.5 },
        });
        slide.addText(titleText.slice(0, 40), {
          x: x + 0.25,
          y: 2.25,
          w: 5.3,
          h: 0.7,
          fontSize: 18,
          fontFace: fonts.heading,
          bold: titleBoldDefault,
          color: th,
          align: "left",
        });
        slide.addText(bodyText, {
          x: x + 0.25,
          y: 3.0,
          w: 5.3,
          h: 1.45,
          fontSize: 12,
          fontFace: fonts.body,
          color: bh,
          valign: "top",
        });
      };
      const split = (txt: string) => {
        const idx = txt.indexOf(":");
        return idx > 0
          ? { t: txt.slice(0, idx).trim(), b: txt.slice(idx + 1).trim() || "—" }
          : { t: txt.slice(0, 38).trim(), b: txt };
      };
      const l = split(left);
      const r = split(right);
      splitCard(0.8, l.t, l.b);
      splitCard(6.75, r.t, r.b);
      if (keyMessage) {
        slide.addText(keyMessage, {
          x: 1.0,
          y: 5.35,
          w: slideW - 2.0,
          h: 1.0,
          fontSize: 12,
          fontFace: fonts.body,
          color: bh,
          align: "center",
          valign: "top",
        });
      }
      return;
    }

    slide.addText(a.big, {
      x: 0.8,
      y: 2.4,
      w: 5.8,
      h: 1.5,
      fontSize: 54,
      fontFace: fonts.heading,
      bold: titleBoldDefault,
      color: th,
      align: "center",
    });
    slide.addText(a.label, {
      x: 0.8,
      y: 3.85,
      w: 5.8,
      h: 1.0,
      fontSize: 13,
      fontFace: fonts.body,
      color: bh,
      align: "center",
    });

    slide.addText(b.big, {
      x: 6.75,
      y: 2.4,
      w: 5.8,
      h: 1.5,
      fontSize: 54,
      fontFace: fonts.heading,
      bold: titleBoldDefault,
      color: th,
      align: "center",
    });
    slide.addText(b.label, {
      x: 6.75,
      y: 3.85,
      w: 5.8,
      h: 1.0,
      fontSize: 13,
      fontFace: fonts.body,
      color: bh,
      align: "center",
    });

    if (keyMessage) {
      slide.addText(keyMessage, {
        x: 1.0,
        y: 5.2,
        w: slideW - 2.0,
        h: 1.5,
        fontSize: 13,
        fontFace: fonts.body,
        color: bh,
        align: "center",
        valign: "top",
      });
    }
    return;
  }

  // title_bullets (default — matches preview centered title + numbered list + optional key strip)
  slide.addShape("roundRect", {
    x: 0.5,
    y: 0.55,
    w: slideW - 1.0,
    h: slideH - 1.1,
    rectRadius: cardRadius,
    fill: { color: cf, transparency: 0 },
    line: { color: "FFFFFF", transparency: 88, width: 0.5 },
  });

  const titleBoxW = slideW - 2.0;
  const titleY = 0.72;
  const approxCharsPerLine = Math.max(22, Math.floor(titleBoxW * 5.4));
  const estLines = Math.max(1, Math.ceil(title.length / approxCharsPerLine));
  const titleLines = Math.min(5, estLines);
  const baseTb = titleSize + 2;
  const titleMaxFont = 28;
  const fittedTitleSize = Math.min(
    titleMaxFont,
    title.length > 110
      ? Math.max(15, baseTb - 12)
      : title.length > 88
        ? Math.max(17, baseTb - 9)
        : title.length > 64
          ? Math.max(19, baseTb - 6)
          : baseTb,
  );
  const titleH = Math.min(2.45, 0.38 + titleLines * 0.41);

  const titleRich = content.titleRuns?.length ? content.titleRuns : null;
  if (titleRich?.length) {
    slide.addText(
      toPptxRuns(titleRich, { fontFace: fonts.heading, fontSize: fittedTitleSize, color: th, boldDefault: titleBoldDefault }) as never,
      {
        x: 1.0,
        y: titleY,
        w: titleBoxW,
        h: titleH,
        align: "center",
        valign: "top",
        fit: "shrink",
        lineSpacingMultiple: 1.12,
      },
    );
  } else {
    slide.addText(title, {
      x: 1.0,
      y: titleY,
      w: titleBoxW,
      h: titleH,
      fontSize: fittedTitleSize,
      fontFace: fonts.heading,
      bold: titleBoldDefault,
      color: th,
      align: "center",
      valign: "top",
      fit: "shrink",
      lineSpacingMultiple: 1.12,
    });
  }

  const defaultImgSource =
    (typeof content.generatedImageUrl === "string" && content.generatedImageUrl.trim()) ||
    refs[0]?.trim();
  const textPrimary = content.gammaStyle?.textPrimary === true;
  const premium = content.premiumDeckIntent === true;
  const shouldUseSupportImage = (() => {
    if (premium) {
      if (textPrimary) return false;
      return Boolean(defaultImgSource);
    }
    const t = (content.slideType ?? "").toLowerCase();
    const vp = content.visualPriority ?? "medium";
    const density = content.contentDensity ?? "medium";
    if (vp === "high") return true;
    if (t === "visual" || t === "hero" || t === "comparison") return true;
    if (density === "high" || items.length >= 6) return false;
    const h = hashOf(`${title}|${keyMessage}|${items.join("|")}`);
    return h % 3 === 0;
  })();
  const defaultImagePath =
    shouldUseSupportImage && defaultImgSource
      ? await getImagePathForQuery(defaultImgSource).catch(() => null)
      : null;
  const hasDefaultImage = Boolean(defaultImagePath);
  const imageOnLeft = content.gammaStyle?.imagePlacement
    ? content.gammaStyle.imagePlacement === "left"
    : hashOf(`${title}|${keyMessage}`) % 2 === 0;
  const imageW = 3.2;
  const imageGap = 0.4;
  const leftMargin = 1.2;
  const rightMargin = 1.2;
  const listX = hasDefaultImage && imageOnLeft ? leftMargin + imageW + imageGap : leftMargin;
  const listY = titleY + titleH + 0.22;
  const listW = hasDefaultImage ? slideW - (leftMargin + rightMargin + imageW + imageGap) : slideW - 2.4;
  const listH = Math.max(1.5, slideH - listY - (keyMessage ? 1.05 : 0.4));

  if (defaultImagePath) {
    const ix = imageOnLeft ? leftMargin : slideW - rightMargin - imageW;
    const iy = listY;
    const iw = imageW;
    const ih = 2.1;
    slide.addShape("roundRect", {
      x: ix - 0.05,
      y: iy - 0.05,
      w: iw + 0.1,
      h: ih + 0.1,
      rectRadius: 0.1,
      fill: { color: bgHex, transparency: 12 },
      line: { color: "FFFFFF", transparency: 78, width: 0.5 },
    });
    slide.addImage({
      path: defaultImagePath,
      x: ix,
      y: iy,
      w: iw,
      h: ih,
      sizing: { type: "cover", w: iw, h: ih },
    });
  }

  const bruns = content.bulletRuns;
  const bulletMarker = content.gammaStyle?.bulletMarker ?? "circle";
  const numberedRuns: Array<{ text: string; options: Record<string, unknown> }> = [];
  for (let i = 0; i < items.length; i++) {
    const line = items[i]!;
    const markerGlyph =
      bulletMarker === "square" ? "■" : bulletMarker === "check" ? "✓" : bulletMarker === "arrow" ? "→" : "●";
    numberedRuns.push({
      text: `${markerGlyph}  `,
      options: {
        fontFace: fonts.body,
        color: "64748B",
        fontSize: Math.max(10, bodySize - 3),
      },
    });
    const lineRuns =
      Array.isArray(bruns?.[i]) && bruns![i]!.length > 0
        ? toPptxRuns(bruns![i]!, {
            fontFace: fonts.body,
            fontSize: bodySize,
            color: bh,
            boldDefault: bodyBoldDefault,
          })
        : [
            {
              text: line,
              options: {
                fontFace: fonts.body,
                color: bh,
                fontSize: bodySize,
                bold: bodyBoldDefault,
              },
            },
          ];
    numberedRuns.push(...lineRuns);
    if (i < items.length - 1) {
      numberedRuns.push({ text: "\n", options: { fontFace: fonts.body, fontSize: bodySize, color: bh } });
    }
  }

  slide.addText(numberedRuns as Parameters<SlideApi["addText"]>[0], {
    x: listX,
    y: listY,
    w: listW,
    h: listH,
    fontSize: bodySize,
    fontFace: fonts.body,
    color: bh,
    valign: "top",
    lineSpacingMultiple: 1.16,
  });

  if (keyMessage) {
    slide.addShape("roundRect", {
      x: 1.0,
      y: slideH - 1.15,
      w: slideW - 2.0,
      h: 0.75,
      rectRadius: 0.12,
      fill: { color: "000000", transparency: 55 },
      line: { color: ah, transparency: 45, width: 0.5 },
    });
    slide.addText(keyMessage, {
      x: 1.2,
      y: slideH - 1.05,
      w: slideW - 2.4,
      h: 0.55,
      fontSize: 12,
      fontFace: fonts.body,
      bold: true,
      color: normalizeHexColor(undefined, GAMMA_DECK_PREVIEW.keyMuted),
      align: "center",
    });
  }
}
