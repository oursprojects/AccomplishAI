import "server-only";
import { GoogleGenAI } from "@google/genai";
import { resolveConnectedGeminiApiKey } from "./external-providers";

export interface WebSearchSource {
  title: string;
  url: string;
}

export interface WebSearchResult {
  summary: string;
  sources: WebSearchSource[];
  modelUsed: string;
}

/**
 * Runs Google Search Grounding via the user's connected Gemini API key
 * (uses Gemini 2.5 Flash Lite / 2.5 Flash free 1.5K RPD Search Grounding quota).
 */
export async function runGeminiWebSearch(
  query: string,
  signal?: AbortSignal,
): Promise<WebSearchResult | null> {
  const apiKey = await resolveConnectedGeminiApiKey();
  if (!apiKey) return null;

  const cleanQuery = query.trim().slice(0, 600);
  if (!cleanQuery) return null;

  const ai = new GoogleGenAI({ apiKey });
  const candidates = ["gemini-2.5-flash-lite", "gemini-2.5-flash"];

  for (const model of candidates) {
    if (signal?.aborted) break;
    try {
      const response = await ai.models.generateContent({
        model,
        contents: `Search the web and give concise, factual, up-to-date bullet notes answering:\n${cleanQuery}`,
        config: {
          tools: [{ googleSearch: {} }],
          temperature: 0.2,
          maxOutputTokens: 700,
          abortSignal: signal,
        },
      });

      const summary = (response.text ?? "").trim();
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const seenUrls = new Set<string>();
      const sources: WebSearchSource[] = [];

      for (const ch of chunks) {
        const uri = ch.web?.uri?.trim();
        const title = ch.web?.title?.trim() || ch.web?.domain?.trim() || uri;
        if (uri && /^https?:\/\//i.test(uri) && !seenUrls.has(uri)) {
          seenUrls.add(uri);
          sources.push({ title: title || uri, url: uri });
          if (sources.length >= 6) break;
        }
      }

      if (summary || sources.length > 0) {
        return { summary, sources, modelUsed: model };
      }
    } catch (err) {
      if (signal?.aborted) break;
      console.warn(`[web-search] ${model} failed:`, err);
    }
  }

  return null;
}
