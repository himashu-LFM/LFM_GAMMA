import { getTemplateSeedByKey } from "./template-seeds";

/**
 * Merge DB template JSON with seed defaults so theme colors resolve even when
 * `templateId` is missing or `Template` row was not linked (export/generation still match UI).
 */
export function mergePresentationTemplateTheme(presentation: {
  template?: { name: string; theme: unknown } | null;
  templateKey?: string | null;
}): { theme: Record<string, unknown>; templateName: string | null } {
  const templateName = presentation.template?.name?.trim() || presentation.templateKey?.trim() || null;
  const seed = templateName ? getTemplateSeedByKey(templateName) : undefined;
  const dbTheme = presentation.template?.theme;

  const fromSeed =
    seed?.theme && typeof seed.theme === "object" && seed.theme !== null ? (seed.theme as Record<string, unknown>) : {};
  const fromDb =
    dbTheme && typeof dbTheme === "object" && dbTheme !== null ? (dbTheme as Record<string, unknown>) : {};

  const theme = { ...fromSeed, ...fromDb };
  return { theme, templateName };
}
