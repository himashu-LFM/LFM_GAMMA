/**
 * Resolves which deck layout to use in PPTX export — mirrors next-frontend `getMergedGammaStyle` / `inferPresetFromLegacyLayout`.
 * Export uses this instead of raw visualPlan coordinates so slides match the web preview.
 */

export type GammaExportPreset =
  | "hero_split"
  | "two_column"
  | "three_cards"
  | "stats_split"
  | "title_bullets"
  | "section_only";

type ContentLike = {
  gammaStyle?: { layoutPreset?: string };
  layoutType?: string;
  bullets?: unknown;
  /** From Design Intelligence / premium JSON — drives layout when preset missing */
  slideType?: string;
};

export function resolveGammaPresetForExport(content: ContentLike): GammaExportPreset {
  const preset = content.gammaStyle?.layoutPreset;
  if (
    preset === "hero_split" ||
    preset === "two_column" ||
    preset === "three_cards" ||
    preset === "stats_split" ||
    preset === "title_bullets"
  ) {
    return preset;
  }

  const bullets = Array.isArray(content.bullets) ? content.bullets : [];
  const st = typeof content.slideType === "string" ? content.slideType : "";

  if (st === "hero" || st === "visual") return "hero_split";
  if (st === "stat") return "stats_split";
  if (st === "split") return "two_column";
  if (st === "section") return bullets.length === 0 ? "section_only" : "title_bullets";
  if (st === "content") return "title_bullets";

  const lt = content.layoutType ?? "title_bullets";

  if (lt === "two_column") return "hero_split";
  if (lt === "summary") return "stats_split";
  if (lt === "section_break" && bullets.length === 0) return "section_only";

  return "title_bullets";
}
