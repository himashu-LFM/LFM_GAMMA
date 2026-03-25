/**
 * Must stay in sync with `next-frontend/src/components/LfAiApp.tsx` → `gammaEditorTheme`
 * (Deck preview uses these tokens; export should match so PPTX ≈ preview).
 */

export const GAMMA_DECK_PREVIEW = {
  /** Full slide / canvas */
  pageBg: "05070C",
  /** Right column & card surfaces (see GammaSlideRenderer cardBg) */
  cardBg: "0C1118",
  /** Body copy — theme.body in editor */
  bodyText: "CBD5E1",
  /** Default slide title on dark (non-gradient titles use `text-white`) */
  titleText: "FFFFFF",
  /** Key message / secondary line */
  keyMuted: "D4D4D8",
  /** Bullet accent — orange-rose gradient approximation */
  bulletAccent: "FB923C",
  /** Left visual column base (slightly lifted from page) */
  visualColumnBg: "0A0E16",
} as const;

export type GammaExportFonts = { heading: string; body: string };

/** Serif-like heading + clean body (Playfair not guaranteed installed in Office — Georgia is close). */
export const GAMMA_EXPORT_FONTS: GammaExportFonts = {
  heading: "Georgia",
  body: "Calibri",
};

type TemplateTheme = {
  background?: string;
  card?: { fill?: string; radius?: number };
  title?: { color?: string; fontSize?: number };
  body?: { color?: string; fontSize?: number };
};

function stripHash(hex: string): string {
  return hex.replace("#", "").trim().toUpperCase().padStart(6, "0").slice(0, 6);
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const h = stripHash(hex);
  if (h.length !== 6 || Number.isNaN(parseInt(h, 16))) return null;
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `${c(r)}${c(g)}${c(b)}`.toUpperCase();
}

/** Blend two 6-char hex colors (with or without #). */
export function blendHex(a: string, b: string, weightB: number): string {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  if (!ra || !rb) return stripHash(a);
  const w = Math.max(0, Math.min(1, weightB));
  const u = 1 - w;
  return rgbToHex(u * ra.r + w * rb.r, u * ra.g + w * rb.g, u * ra.b + w * rb.b);
}

/** Left column base: page tinted toward accent, slightly darkened (matches preview gradient column). */
export function deriveVisualColumnHex(pageBg: string, cardFill: string, accent: string): string {
  const mixed = blendHex(pageBg, accent, 0.22);
  return blendHex(mixed, "000000", 0.12);
}

/** Key used for the built-in dark deck preview (must match `templates.ts` / `template-seeds.ts`). */
export const GAMMA_DEFAULT_TEMPLATE_KEY = "gammaDefault";

/**
 * Accent for borders / key-message bar — matches editor `accent: editorTitleColor`.
 */
export function accentFromTemplate(theme: TemplateTheme | undefined): string {
  const c = theme?.title?.color;
  if (typeof c === "string" && c.length >= 4) return stripHash(c);
  return "1B6EF3";
}

export type ResolveGammaExportThemeOptions = {
  /** Prisma `Template.name` — when missing or `gammaDefault`, use `GAMMA_DECK_PREVIEW`. */
  templateName?: string | null;
};

/**
 * Resolved palette for PPTX:
 * - **gammaDefault** or no template name → dark Gamma deck preview (same as default UI).
 * - Any other template → slide bg, card, title/body, accent, bullets, and visual column from that theme.
 */
export function resolveGammaExportTheme(
  templateTheme: TemplateTheme | undefined,
  opts?: ResolveGammaExportThemeOptions,
): {
  pageBg: string;
  cardFillHex: string;
  titleHex: string;
  bodyHex: string;
  accentHex: string;
  bulletHex: string;
  visualColHex: string;
  fonts: GammaExportFonts;
} {
  const name = opts?.templateName?.trim();
  const useGammaDeck = !name || name === GAMMA_DEFAULT_TEMPLATE_KEY;

  if (useGammaDeck) {
    return {
      pageBg: GAMMA_DECK_PREVIEW.pageBg,
      cardFillHex: GAMMA_DECK_PREVIEW.cardBg,
      titleHex: GAMMA_DECK_PREVIEW.titleText,
      bodyHex: GAMMA_DECK_PREVIEW.bodyText,
      accentHex: accentFromTemplate(templateTheme),
      bulletHex: GAMMA_DECK_PREVIEW.bulletAccent,
      visualColHex: GAMMA_DECK_PREVIEW.visualColumnBg,
      fonts: GAMMA_EXPORT_FONTS,
    };
  }

  const bg = templateTheme?.background;
  const cardFill = templateTheme?.card?.fill;
  const titleC = templateTheme?.title?.color;
  const bodyC = templateTheme?.body?.color;

  const pageBg = typeof bg === "string" && bg.replace("#", "").trim().length >= 3 ? stripHash(bg) : GAMMA_DECK_PREVIEW.pageBg;
  const cardFillHex =
    typeof cardFill === "string" && cardFill.replace("#", "").trim().length >= 3 ? stripHash(cardFill) : pageBg;
  const titleHex =
    typeof titleC === "string" && titleC.replace("#", "").trim().length >= 3 ? stripHash(titleC) : GAMMA_DECK_PREVIEW.titleText;
  const bodyHex =
    typeof bodyC === "string" && bodyC.replace("#", "").trim().length >= 3 ? stripHash(bodyC) : GAMMA_DECK_PREVIEW.bodyText;
  const accentHex = accentFromTemplate(templateTheme);
  const bulletHex = accentHex;
  const visualColHex = deriveVisualColumnHex(pageBg, cardFillHex, accentHex);

  return {
    pageBg,
    cardFillHex,
    titleHex,
    bodyHex,
    accentHex,
    bulletHex,
    visualColHex,
    fonts: GAMMA_EXPORT_FONTS,
  };
}
