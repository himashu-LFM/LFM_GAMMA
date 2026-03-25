import XLSX from "xlsx";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";
import { extractTextFromUploadedFile } from "./file-content-extract.service";

function normalizeRows(rows: unknown[][]): string {
  const out: string[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const label = String(row[0] ?? "").trim();
    const raw = row[1];
    const value = typeof raw === "number" ? raw : Number(String(raw ?? "").replace(/,/g, "").trim());
    if (!label || !Number.isFinite(value)) continue;
    out.push(`${label}: ${value}`);
    if (out.length >= 20) break;
  }
  return out.join("\n");
}

function extractFromExcel(buffer: Buffer): string {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) return "";
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];
  return normalizeRows(rows);
}

function extractFromCsv(buffer: Buffer): string {
  const text = buffer.toString("utf8");
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rows: unknown[][] = [];
  for (const line of lines) {
    const delimiter = line.includes(";") ? ";" : line.includes("\t") ? "\t" : ",";
    const parts = line.split(delimiter).map((p) => p.trim());
    if (parts.length < 2) continue;
    const label = parts[0]?.replace(/^"|"$/g, "") ?? "";
    const numericCell = parts
      .slice(1)
      .map((p) => p.replace(/^"|"$/g, ""))
      .find((p) => /^-?\d[\d,]*(?:\.\d+)?$/.test(p));
    const value = numericCell ?? parts[1]?.replace(/^"|"$/g, "") ?? "";
    rows.push([label, value]);
  }
  return normalizeRows(rows);
}

function looksLikeCsv(buffer: Buffer): boolean {
  const sample = buffer.toString("utf8", 0, Math.min(buffer.length, 4096));
  const lines = sample
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 5);
  if (lines.length === 0) return false;
  const delimitedLines = lines.filter((l) => l.includes(",") || l.includes(";") || l.includes("\t")).length;
  const numericHint = /\d/.test(sample);
  return delimitedLines >= 1 && numericHint;
}

async function extractFromImageViaVision(buffer: Buffer, mimeType: string): Promise<string> {
  if (!env.OPENAI_API_KEY) return "";
  const base64 = buffer.toString("base64");
  const model = createChatModel(0.1);
  const out = await model.invoke([
    new SystemMessage(
      [
        "Extract chartable numeric data from this image.",
        "Return plain text lines only in `Label: Number` format.",
        "No markdown. No explanation.",
        "If nothing is readable, return exactly: NO_DATA",
      ].join("\n"),
    ),
    new HumanMessage({
      content: [
        { type: "text", text: "Read the image and output chart-ready numeric lines." },
        { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}` } },
      ],
    } as any),
  ]);
  const text = String((out as any).content ?? "").trim();
  if (!text || text === "NO_DATA") return "";
  return text;
}

export async function extractChartInputFromFile(args: {
  filename: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ extractedText: string; sourceName: string }> {
  const lower = args.filename.toLowerCase();
  const mime = (args.mimeType || "").toLowerCase();
  const csvLikeMime =
    mime.includes("csv") ||
    mime.includes("text/plain") ||
    mime.includes("ms-excel") ||
    mime.includes("comma-separated-values");

  if (lower.endsWith(".csv") || csvLikeMime || looksLikeCsv(args.buffer)) {
    const text = extractFromCsv(args.buffer);
    return { extractedText: text, sourceName: args.filename };
  }
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls") || args.mimeType.includes("spreadsheet")) {
    const text = extractFromExcel(args.buffer);
    return { extractedText: text, sourceName: args.filename };
  }
  if (
    args.mimeType.startsWith("image/") ||
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".webp")
  ) {
    const text = await extractFromImageViaVision(args.buffer, args.mimeType || "image/png");
    return { extractedText: text, sourceName: args.filename };
  }
  try {
    const out = await extractTextFromUploadedFile({
      filename: args.filename,
      mimeType: args.mimeType,
      buffer: args.buffer,
    });
    return { extractedText: out.extractedText, sourceName: args.filename };
  } catch (e) {
    const fallbackText = extractFromCsv(args.buffer);
    if (fallbackText.trim()) {
      return { extractedText: fallbackText, sourceName: args.filename };
    }
    const msg = e instanceof Error ? e.message : String(e);
    if (/Unsupported file type/i.test(msg)) {
      throw new Error("Unsupported file type. Allowed for charts: csv, xlsx, xls, pdf, txt, docx, md, png, jpg, jpeg, webp.");
    }
    throw e;
  }
}

