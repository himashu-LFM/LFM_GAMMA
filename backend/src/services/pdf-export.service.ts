import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { prisma } from "../lib/prisma";

const PAGE_W = 792;
const PAGE_H = 612;
const MARGIN = 40;

function wrapWords(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, fontSize) <= maxWidth) {
      line = next;
    } else {
      if (line) lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Text-only PDF export (Gamma layout is approximated; matches slide title + bullets + key message).
 */
export async function buildPresentationPdfBuffer(presentationId: string): Promise<Uint8Array> {
  const presentation = await prisma.presentation.findUnique({
    where: { id: presentationId },
    include: { slides: { orderBy: { order: "asc" } } },
  });

  if (!presentation) {
    throw new Error(`Presentation not found: ${presentationId}`);
  }

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const maxW = PAGE_W - MARGIN * 2;

  if (presentation.slides.length === 0) {
    const page = pdf.addPage([PAGE_W, PAGE_H]);
    page.drawText("No slides in this deck.", {
      x: MARGIN,
      y: PAGE_H - MARGIN,
      size: 14,
      font,
      color: rgb(0.2, 0.2, 0.2),
    });
    return pdf.save();
  }

  for (const slideData of presentation.slides) {
    const page = pdf.addPage([PAGE_W, PAGE_H]);
    const content = slideData.content as {
      bullets?: string[];
      keyMessage?: string;
      speakerNotes?: string;
    };
    const bullets = Array.isArray(content.bullets) ? content.bullets : [];

    let y = PAGE_H - MARGIN;

    const titleLines = wrapWords(slideData.title || "Untitled", fontBold, 20, maxW);
    for (const tl of titleLines) {
      page.drawText(tl, {
        x: MARGIN,
        y,
        size: 20,
        font: fontBold,
        color: rgb(0.08, 0.08, 0.1),
      });
      y -= 24;
    }
    y -= 8;

    for (const b of bullets) {
      const blines = wrapWords(`• ${b}`, font, 12, maxW - 12);
      for (const line of blines) {
        page.drawText(line, {
          x: MARGIN + 8,
          y,
          size: 12,
          font,
          color: rgb(0.15, 0.15, 0.18),
        });
        y -= 15;
      }
      y -= 4;
    }

    if (content.keyMessage && String(content.keyMessage).trim()) {
      y -= 6;
      const km = wrapWords(String(content.keyMessage), fontBold, 11, maxW);
      for (const line of km) {
        page.drawText(line, {
          x: MARGIN,
          y,
          size: 11,
          font: fontBold,
          color: rgb(0.2, 0.25, 0.45),
        });
        y -= 13;
      }
    }

    if (content.speakerNotes && String(content.speakerNotes).trim()) {
      y -= 10;
      page.drawText("Speaker notes", {
        x: MARGIN,
        y,
        size: 9,
        font: fontBold,
        color: rgb(0.45, 0.45, 0.5),
      });
      y -= 12;
      const notes = wrapWords(String(content.speakerNotes), font, 9, maxW);
      for (const line of notes.slice(0, 12)) {
        page.drawText(line, {
          x: MARGIN,
          y,
          size: 9,
          font,
          color: rgb(0.35, 0.35, 0.4),
        });
        y -= 11;
      }
    }
  }

  return pdf.save();
}
