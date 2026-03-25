import JSZip from "jszip";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function cleanText(input: string): string {
  return input.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

async function extractFromPptx(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const slideXmlPaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? "0");
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? "0");
      return na - nb;
    });

  const chunks: string[] = [];
  for (const p of slideXmlPaths) {
    const xml = await zip.files[p]!.async("string");
    const texts = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXmlEntities(m[1] ?? ""));
    const line = texts.join(" ").replace(/\s+/g, " ").trim();
    if (line) chunks.push(line);
  }
  return cleanText(chunks.join("\n\n"));
}

export async function extractTextFromUploadedFile(args: {
  filename: string;
  mimeType?: string;
  buffer: Buffer;
}): Promise<{ extractedText: string; fileType: string }> {
  const file = args.filename.toLowerCase();
  const mime = (args.mimeType ?? "").toLowerCase();

  if (file.endsWith(".txt") || file.endsWith(".md") || file.endsWith(".markdown")) {
    return {
      extractedText: cleanText(args.buffer.toString("utf8")),
      fileType: file.endsWith(".md") || file.endsWith(".markdown") ? "markdown" : "text",
    };
  }

  if (file.endsWith(".pdf") || mime.includes("pdf")) {
    const parser = new PDFParse({ data: args.buffer });
    const out = await parser.getText();
    await parser.destroy().catch(() => {});
    return { extractedText: cleanText(out.text ?? ""), fileType: "pdf" };
  }

  if (file.endsWith(".docx") || mime.includes("wordprocessingml")) {
    const out = await mammoth.extractRawText({ buffer: args.buffer });
    return { extractedText: cleanText(out.value ?? ""), fileType: "docx" };
  }

  if (file.endsWith(".pptx") || mime.includes("presentationml")) {
    return { extractedText: await extractFromPptx(args.buffer), fileType: "pptx" };
  }

  if (file.endsWith(".doc") || file.endsWith(".ppt")) {
    throw new Error("Legacy .doc/.ppt files are not supported. Please upload .docx/.pptx.");
  }

  throw new Error("Unsupported file type. Allowed: pptx, pdf, txt, docx, md.");
}

