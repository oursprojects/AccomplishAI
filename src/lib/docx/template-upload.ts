import { inflateRawSync } from "node:zlib";
import PizZip from "pizzip";

import { MAX_TEMPLATE_BYTES } from "./template-upload-shared";
import { parseXml, serializeXml, W_NS } from "./xml";

const PACKAGE_RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships";
const MAX_EXPANDED_BYTES = 24 * 1024 * 1024;

type CompressedPart = {
  uncompressedSize: number;
  compressionMethod: string;
  getCompressedContent: () => Uint8Array;
};

export function validateTemplateUpload(bytes: Uint8Array): Buffer {
  let zip: PizZip;
  try {
    zip = new PizZip(bytes);
  } catch {
    throw new Error("Choose a valid Word .docx file.");
  }
  if (!zip.file("word/document.xml") || !zip.file("[Content_Types].xml")) {
    throw new Error("The upload is missing its Word document parts.");
  }
  const parts = Object.values(zip.files);
  let expandedBytes = 0;
  if (parts.length > 500) throw new Error("The template contains too many parts.");
  for (const part of parts) {
    if (part.name.split(/[\\/]/).includes("..") || /vbaProject|word\/(?:embeddings|activeX)\/|\.svg$/i.test(part.name)) {
      throw new Error("Remove macros, embedded objects, and SVG files before uploading.");
    }
    if (part.dir) continue;
    const { _data: data } = part as unknown as { _data: CompressedPart };
    if (!Number.isSafeInteger(data?.uncompressedSize) || data.uncompressedSize < 0) {
      throw new Error("The Word document contains a damaged file part.");
    }
    expandedBytes += data.uncompressedSize;
    if (expandedBytes > MAX_EXPANDED_BYTES) throw new Error("The expanded Word document is too large.");
    // Check the actual size with a bounded inflater before any XML or artwork is opened.
    try {
      const compressed = data.getCompressedContent();
      const expanded = data.compressionMethod === "\u0008\u0000"
        ? inflateRawSync(compressed, { maxOutputLength: Math.max(1, data.uncompressedSize) })
        : compressed;
      if (expanded.byteLength !== data.uncompressedSize) throw new Error("Unexpected file size");
    } catch {
      throw new Error("The Word document contains a damaged file part.");
    }
  }
  let removedAttachment = false;
  for (const part of parts) {
    if (part.dir || !part.name.endsWith(".rels")) continue;
    const relationships = parseXml(part.asText());
    for (const item of Array.from(relationships.getElementsByTagNameNS(PACKAGE_RELATIONSHIPS, "Relationship"))) {
      const type = item.getAttribute("Type") ?? "";
      if (type.endsWith("/aFChunk")) throw new Error("Remove embedded HTML from the template before uploading.");
      if (item.getAttribute("TargetMode")?.toLowerCase() !== "external") continue;
      if (part.name === "word/_rels/settings.xml.rels" && type.endsWith("/attachedTemplate")) {
        item.parentNode?.removeChild(item);
        removedAttachment = true;
      } else if (!type.endsWith("/hyperlink") || !/^https?:\/\//i.test(item.getAttribute("Target") ?? "")) {
        throw new Error("Embed external images and files in the Word document before uploading.");
      }
    }
    if (removedAttachment && part.name === "word/_rels/settings.xml.rels") zip.file(part.name, serializeXml(relationships));
  }
  if (/macroEnabled|\bapplication\/vnd\.ms-word\.vbaProject\b/i.test(zip.file("[Content_Types].xml")!.asText())) {
    throw new Error("Save the template as a regular Word .docx file.");
  }
  if (!removedAttachment) return Buffer.from(bytes);

  const settings = zip.file("word/settings.xml");
  if (settings) {
    const document = parseXml(settings.asText());
    for (const item of Array.from(document.getElementsByTagNameNS(W_NS, "attachedTemplate"))) {
      item.parentNode?.removeChild(item);
    }
    zip.file(settings.name, serializeXml(document));
  }
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}

export async function readTemplateUpload(request: Request): Promise<Buffer> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Choose a Word template to upload.");
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_TEMPLATE_BYTES) {
        await reader.cancel();
        throw new Error("Choose a Word template under 3 MB.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return validateTemplateUpload(Buffer.concat(chunks, size));
}
