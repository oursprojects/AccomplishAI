"use client";

export interface AttachedChatFile {
  id: string;
  name: string;
  sizeBytes: number;
  kind: "text" | "image";
  textContent?: string;
  imageDataUrl?: string;
  mimeType?: string;
}

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 10_000;
const MAX_IMAGE_DIMENSION = 1280;

export const ACCEPTED_CHAT_FILE_EXTENSIONS =
  ".png,.jpg,.jpeg,.webp,.gif,.txt,.md,.csv,.json,.sql,.ts,.tsx,.js,.jsx,.py,.html,.css,.log,.yml,.yaml,.xml,.docx";

function isImageFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  return /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(file.name);
}

/**
 * Compresses/resizes browser image uploads to <=1280px so vision calls stay fast
 * and token-efficient across mobile and desktop connections.
 */
async function compressImageToDataUrl(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode image "${file.name}".`));
      el.src = objectUrl;
    });

    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Browser canvas is unavailable for image processing.");
    }
    ctx.drawImage(img, 0, 0, width, height);

    const webp = canvas.toDataURL("image/webp", 0.84);
    if (webp.startsWith("data:image/webp")) {
      return { dataUrl: webp, mimeType: "image/webp" };
    }
    const jpeg = canvas.toDataURL("image/jpeg", 0.85);
    return { dataUrl: jpeg, mimeType: "image/jpeg" };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractDocxXmlText(xml: string): string {
  const withBreaks = xml
    .replace(/<\/w:p>/gi, "\n")
    .replace(/<\/w:tr>/gi, "\n")
    .replace(/<\/w:tc>/gi, "\t")
    .replace(/<w:br[^>]*\/>/gi, "\n")
    .replace(/<w:tab[^>]*\/>/gi, "\t")
    .replace(/<[^>]+>/g, "");
  return decodeXmlEntities(withBreaks)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Extracts text from `.docx`, `.csv`, `.json`, `.txt`, `.md`, or code files,
 * OR compresses attached images/screenshots (`.png`, `.jpg`, `.webp`) for multimodal AI vision.
 */
export async function readChatAttachment(file: File): Promise<AttachedChatFile> {
  if (isImageFile(file)) {
    if (file.size > MAX_IMAGE_BYTES) {
      throw new Error(`Image "${file.name}" exceeds the 8 MB upload limit.`);
    }
    if (file.size === 0) {
      throw new Error(`"${file.name}" is empty.`);
    }
    const { dataUrl, mimeType } = await compressImageToDataUrl(file);
    return {
      id: `att-${crypto.randomUUID()}`,
      name: file.name || `screenshot-${Date.now()}.webp`,
      sizeBytes: file.size,
      kind: "image",
      imageDataUrl: dataUrl,
      mimeType,
    };
  }

  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`"${file.name}" exceeds the 2 MB attachment limit.`);
  }
  if (file.size === 0) {
    throw new Error(`"${file.name}" is empty.`);
  }

  const lower = file.name.toLowerCase();
  let text = "";

  if (lower.endsWith(".docx")) {
    try {
      const { default: PizZip } = await import("pizzip");
      const buf = await file.arrayBuffer();
      const zip = new PizZip(buf);
      const docXml = zip.file("word/document.xml")?.asText();
      if (!docXml) {
        throw new Error(`Could not find document text inside "${file.name}".`);
      }
      text = extractDocxXmlText(docXml);
    } catch (err) {
      if (err instanceof Error && err.message.includes("document text inside")) throw err;
      throw new Error(`Could not read "${file.name}" — it may be corrupted or password-protected.`);
    }
  } else {
    text = await file.text();
    const replacementCount = (text.match(/\uFFFD/g) ?? []).length;
    if (text.includes("\u0000") || replacementCount > Math.max(12, Math.floor(text.length * 0.05))) {
      throw new Error(`"${file.name}" appears to be binary. Attach images (.png, .jpg, .webp), .docx, .csv, .json, .txt, or code files.`);
    }
  }

  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error(`No readable text found in "${file.name}".`);
  }

  const clipped =
    trimmed.length > MAX_EXTRACTED_CHARS
      ? `${trimmed.slice(0, MAX_EXTRACTED_CHARS)}\n\n[Truncated after ${MAX_EXTRACTED_CHARS} characters]`
      : trimmed;

  return {
    id: `att-${crypto.randomUUID()}`,
    name: file.name,
    sizeBytes: file.size,
    kind: "text",
    textContent: clipped,
  };
}
