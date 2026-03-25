/** Serialized rich text (stored on slide.content). */

export type RichTextRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
};

export function runsToPlain(runs: RichTextRun[]): string {
  return runs.map((r) => r.text).join("");
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function richRunsToHtml(runs: RichTextRun[]): string {
  return runs
    .map((r) => {
      let s = escapeHtml(r.text);
      if (r.strike) s = `<s>${s}</s>`;
      if (r.underline) s = `<u>${s}</u>`;
      if (r.italic) s = `<em>${s}</em>`;
      if (r.bold) s = `<strong>${s}</strong>`;
      return s;
    })
    .join("");
}

function mergeAdjacentRuns(runs: RichTextRun[]): RichTextRun[] {
  const out: RichTextRun[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out[out.length - 1];
    const same =
      last &&
      !!last.bold === !!r.bold &&
      !!last.italic === !!r.italic &&
      !!last.underline === !!r.underline &&
      !!last.strike === !!r.strike;
    if (same) last.text += r.text;
    else out.push({ ...r });
  }
  return out;
}

/** Walk contentEditable HTML → runs (bold/italic/u/s). */
export function serializeRunsFromElement(root: HTMLElement): RichTextRun[] {
  const runs: RichTextRun[] = [];

  function walk(node: Node, marks: { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean }) {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent ?? "";
      if (t) runs.push({ text: t, ...marks });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const next = { ...marks };
    if (tag === "strong" || tag === "b") next.bold = true;
    if (tag === "em" || tag === "i") next.italic = true;
    if (tag === "u") next.underline = true;
    if (tag === "s" || tag === "strike" || tag === "del") next.strike = true;
    for (const c of Array.from(el.childNodes)) walk(c, next);
  }

  walk(root, {});
  return mergeAdjacentRuns(runs);
}

export function plainToRuns(text: string): RichTextRun[] {
  return text ? [{ text }] : [];
}
