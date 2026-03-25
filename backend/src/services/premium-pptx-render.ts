/**
 * Renders premium slide types (slide.content.slideType) into PptxGenJS shapes.
 * Used by export.service when slideType is set — avoids generic bullet dumps.
 */

export type PremiumContent = {
  slideType?: string;
  subtitle?: string;
  highlight?: string;
  bullets?: string[];
  keyMessage?: string;
  references?: string[];
};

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

export async function renderPremiumSlideToPptx(opts: {
  // PptxGenJS slide instance from addSlide()
  slide: {
    addText: (text: string | unknown[], opts?: Record<string, unknown>) => void;
    addShape: (name: string, opts: Record<string, unknown>) => void;
    addImage: (opts: Record<string, unknown>) => void;
    addNotes?: (text: string) => void;
  };
  slideW: number;
  slideH: number;
  title: string;
  content: PremiumContent;
  titleHex: string;
  bodyHex: string;
  cardFillHex: string;
  bgHex: string;
  cardRadius: number;
  fonts: { heading: string; body: string };
  getImagePathForQuery: (q: string) => Promise<string | null>;
}): Promise<void> {
  const {
    slide,
    slideW,
    slideH,
    title,
    content,
    titleHex,
    bodyHex,
    cardFillHex,
    bgHex,
    cardRadius,
    fonts,
    getImagePathForQuery,
  } = opts;

  const t = content.slideType ?? "content";
  const subtitle = typeof content.subtitle === "string" ? content.subtitle : "";
  const bullets = Array.isArray(content.bullets) ? content.bullets.filter(Boolean).slice(0, 6) : [];
  const highlight = typeof content.highlight === "string" ? content.highlight : "";
  const refs = Array.isArray(content.references) ? content.references : [];
  const imgQuery = refs[0]?.trim() ?? "";

  const th = normalizeHexColor(titleHex, "1B6EF3");
  const bh = normalizeHexColor(bodyHex, "8CA3C7");
  const cf = normalizeHexColor(cardFillHex, "0A2540");

  if (t === "hero") {
    slide.addShape("roundRect", {
      x: 0.5,
      y: 0.45,
      w: slideW - 1.0,
      h: slideH - 0.9,
      rectRadius: cardRadius,
      fill: { color: cf, transparency: 8 },
      line: { color: cf, transparency: 100, width: 0 },
    });
    slide.addText(title, {
      x: 0.9,
      y: 1.2,
      w: slideW - 1.8,
      h: 2.2,
      fontSize: 32,
      fontFace: fonts.heading,
      bold: true,
      color: th,
      align: "center",
      valign: "middle",
    });
    if (subtitle) {
      slide.addText(subtitle, {
        x: 1.2,
        y: 3.5,
        w: slideW - 2.4,
        h: 1.2,
        fontSize: 15,
        fontFace: fonts.body,
        color: bh,
        align: "center",
      });
    }
    if (imgQuery) {
      const p = await getImagePathForQuery(imgQuery).catch(() => null);
      if (p) {
        slide.addImage({
          path: p,
          x: 0.7,
          y: 5.0,
          w: slideW - 1.4,
          h: 2.2,
          sizing: { type: "cover", w: slideW - 1.4, h: 2.2 },
        });
      }
    }
    return;
  }

  if (t === "section") {
    slide.addShape("roundRect", {
      x: 0.35,
      y: 0.35,
      w: slideW - 0.7,
      h: slideH - 0.7,
      rectRadius: cardRadius,
      fill: { color: cf, transparency: 5 },
      line: { color: cf, transparency: 100, width: 0 },
    });
    slide.addText(title, {
      x: 0.8,
      y: 2.8,
      w: slideW - 1.6,
      h: 2.0,
      fontSize: 38,
      fontFace: fonts.heading,
      bold: true,
      color: th,
      align: "center",
      valign: "middle",
    });
    return;
  }

  if (t === "stat") {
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
      y: 0.85,
      w: slideW - 1.8,
      h: 0.9,
      fontSize: 22,
      fontFace: fonts.heading,
      bold: true,
      color: th,
      align: "center",
    });
    if (highlight) {
      slide.addText(highlight, {
        x: 0.8,
        y: 2.4,
        w: slideW - 1.6,
        h: 1.8,
        fontSize: 72,
        fontFace: fonts.heading,
        bold: true,
        color: th,
        align: "center",
        valign: "middle",
      });
    }
    const cap = subtitle || bullets[0] || "";
    if (cap) {
      slide.addText(cap, {
        x: 1.0,
        y: 4.5,
        w: slideW - 2.0,
        h: 1.5,
        fontSize: 14,
        fontFace: fonts.body,
        color: bh,
        align: "center",
      });
    }
    if (imgQuery) {
      const p = await getImagePathForQuery(imgQuery).catch(() => null);
      if (p) {
        slide.addImage({
          path: p,
          x: 0.6,
          y: 5.9,
          w: slideW - 1.2,
          h: 1.35,
          sizing: { type: "cover", w: slideW - 1.2, h: 1.35 },
        });
      }
    }
    return;
  }

  if (t === "split") {
    const leftW = 6.35;
    const leftX = 0.45;
    const rightX = 6.95;
    const rightW = slideW - rightX - 0.45;

    slide.addShape("roundRect", {
      x: leftX,
      y: 0.5,
      w: leftW,
      h: slideH - 1.0,
      rectRadius: cardRadius,
      fill: { color: cf, transparency: 0 },
      line: { color: cf, transparency: 100, width: 0 },
    });
    slide.addText(title, {
      x: leftX + 0.35,
      y: 0.75,
      w: leftW - 0.7,
      h: 1.0,
      fontSize: 22,
      fontFace: fonts.heading,
      bold: true,
      color: th,
    });
    const pts = bullets.slice(0, 4);
    if (pts.length) {
      slide.addText(
        pts.map((line) => ({ text: line, options: { bullet: { indent: 16 } } })),
        {
          x: leftX + 0.4,
          y: 1.85,
          w: leftW - 0.8,
          h: 4.8,
          fontSize: 14,
          fontFace: fonts.body,
          color: bh,
        },
      );
    }

    slide.addShape("roundRect", {
      x: rightX,
      y: 0.5,
      w: rightW,
      h: slideH - 1.0,
      rectRadius: cardRadius,
      fill: { color: bgHex, transparency: 20 },
      line: { color: bgHex, transparency: 100, width: 0 },
    });
    if (imgQuery) {
      const p = await getImagePathForQuery(imgQuery).catch(() => null);
      if (p) {
        slide.addImage({
          path: p,
          x: rightX + 0.08,
          y: 0.58,
          w: rightW - 0.16,
          h: slideH - 1.16,
          sizing: { type: "cover", w: rightW - 0.16, h: slideH - 1.16 },
        });
      }
    }
    return;
  }

  if (t === "visual") {
    slide.addText(title, {
      x: 0.7,
      y: 0.45,
      w: slideW - 1.4,
      h: 0.65,
      fontSize: 20,
      fontFace: fonts.heading,
      bold: true,
      color: th,
      align: "center",
    });
    if (subtitle) {
      slide.addText(subtitle, {
        x: 0.9,
        y: 1.05,
        w: slideW - 1.8,
        h: 0.55,
        fontSize: 11,
        fontFace: fonts.body,
        color: bh,
        align: "center",
      });
    }
    if (imgQuery) {
      const p = await getImagePathForQuery(imgQuery).catch(() => null);
      if (p) {
        slide.addImage({
          path: p,
          x: 0.45,
          y: 1.65,
          w: slideW - 0.9,
          h: 5.55,
          sizing: { type: "cover", w: slideW - 0.9, h: 5.55 },
        });
      }
    }
    return;
  }

  // content (default premium)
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
    h: 0.85,
    fontSize: 24,
    fontFace: fonts.heading,
    bold: true,
    color: th,
  });
  if (subtitle) {
    slide.addText(subtitle, {
      x: 0.95,
      y: 1.55,
      w: slideW - 1.9,
      h: 0.55,
      fontSize: 12,
      fontFace: fonts.body,
      color: bh,
    });
  }
  const pts = bullets.slice(0, 4);
  if (pts.length) {
    slide.addText(
      pts.map((line) => ({ text: line, options: { bullet: { indent: 18 } } })),
      {
        x: 1.0,
        y: subtitle ? 2.15 : 1.65,
        w: slideW - 2.0,
        h: 4.5,
        fontSize: 15,
        fontFace: fonts.body,
        color: bh,
      },
    );
  }
  if (imgQuery) {
    const p = await getImagePathForQuery(imgQuery).catch(() => null);
    if (p) {
      slide.addImage({
        path: p,
        x: 0.55,
        y: 5.85,
        w: slideW - 1.1,
        h: 1.35,
        sizing: { type: "cover", w: slideW - 1.1, h: 1.35 },
      });
    }
  }
}
