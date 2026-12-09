import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import Groq from "groq-sdk";
import type { Database } from "@/lib/supabase/database.types";

type Db = SupabaseClient<Database>;
type PromptKind = Database["public"]["Tables"]["personal_groq_usage"]["Row"]["kind"];

export class PersonalGroqError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function encryptionKey() {
  const value = process.env.PERSONAL_GROQ_ENCRYPTION_KEY?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const key = Buffer.from(value, "base64url");
  return key.length === 32 ? key : null;
}

function aad(userId: string) {
  return Buffer.from(`accomplishai:personal-groq:v1:${userId}`, "utf8");
}

function encrypt(userId: string, apiKey: string, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(userId));
  const ciphertext = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

function decrypt(userId: string, value: string, key: Buffer) {
  const [version, iv, tag, ciphertext] = value.split(".");
  if (version !== "v1" || !iv || !tag || !ciphertext) throw new Error("Invalid key record.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
  decipher.setAAD(aad(userId));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

function personalClient(apiKey: string) {
  return new Groq({ apiKey, baseURL: "https://api.groq.com", maxRetries: 0, timeout: 45_000 });
}

function missingSchema(code?: string) {
  return code === "42P01" || code === "PGRST205";
}

export function personalGroqFailure(error: unknown) {
  if (error instanceof Groq.APIError) {
    if (error.status === 401 || error.status === 403) {
      return new PersonalGroqError("Groq rejected your personal key. Check or replace it in Profile.", 403);
    }
    if (error.status === 429) {
      return new PersonalGroqError("Your Groq organization reached a usage limit. Check your limits in the Groq Console.", 429);
    }
    if (error.status === 404) {
      return new PersonalGroqError("The selected model is unavailable for your Groq key. Check your Groq model access.", 422);
    }
    if (error.status === 400 || error.status === 413) {
      return new PersonalGroqError("Groq could not process this request. Try fewer attachments or a shorter message.", 422);
    }
  }
  if (error instanceof PersonalGroqError) return error;
  return new PersonalGroqError("Your personal Groq request did not complete. Try again in a moment.", 502);
}

export async function hasPersonalGroq(supabase: Db, userId: string) {
  if (!encryptionKey()) return false;
  const { data } = await supabase.from("personal_groq_connections").select("user_id").eq("user_id", userId).maybeSingle();
  return Boolean(data);
}

export async function getPersonalGroqClient(supabase: Db, userId: string) {
  const key = encryptionKey();
  if (!key) return null;
  const { data, error } = await supabase.from("personal_groq_connections").select("encrypted_key").eq("user_id", userId).maybeSingle();
  if (error && !missingSchema(error.code)) {
    throw new PersonalGroqError("Could not check your Groq connection. Try again.", 503);
  }
  if (!data) return null;
  try {
    return personalClient(decrypt(userId, data.encrypted_key, key));
  } catch {
    throw new PersonalGroqError("Your saved Groq key could not be read. Replace it in Profile.", 409);
  }
}

export async function savePersonalGroq(supabase: Db, userId: string, apiKey: string, signal: AbortSignal) {
  const key = encryptionKey();
  if (!key) throw new PersonalGroqError("Personal Groq connections aren't configured on this server yet.", 503);

  const status = await supabase.from("personal_groq_connections").select("key_suffix").eq("user_id", userId).maybeSingle();
  if (status.error) throw new PersonalGroqError("Personal Groq storage is unavailable. Ask your workspace admin to check the setup.", 503);
  try {
    await personalClient(apiKey).models.list({ signal, timeout: 10_000 });
  } catch (error) {
    throw personalGroqFailure(error);
  }

  const suffix = apiKey.slice(-4);
  const { error } = await supabase.from("personal_groq_connections").upsert({
    user_id: userId,
    encrypted_key: encrypt(userId, apiKey, key),
    key_suffix: suffix,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) throw new PersonalGroqError("Could not save your Groq connection. Try again.", 503);
  return suffix;
}

export async function getPersonalGroqUsage(supabase: Db, userId: string, since: string) {
  if (!encryptionKey()) return { available: false, keySuffix: null, today: 0, total: 0 };
  const [connection, today, total] = await Promise.all([
    supabase.from("personal_groq_connections").select("key_suffix").eq("user_id", userId).maybeSingle(),
    supabase.from("personal_groq_usage").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", since),
    supabase.from("personal_groq_usage").select("id", { count: "exact", head: true }).eq("user_id", userId),
  ]);
  if ([connection.error, today.error, total.error].some((error) => missingSchema(error?.code))) {
    return { available: false, keySuffix: null, today: 0, total: 0 };
  }
  if (connection.error || today.error || total.error) throw new PersonalGroqError("Could not load your Groq usage. Try again.", 503);
  return {
    available: true, keySuffix: connection.data?.key_suffix ?? null,
    today: today.count ?? 0, total: total.count ?? 0,
  };
}

export async function recordTextPrompt(
  supabase: Db, userId: string, kind: PromptKind, model: string, personal: boolean,
) {
  const row = { user_id: userId, kind, model };
  const { error } = personal
    ? await supabase.from("personal_groq_usage").insert(row)
    : await supabase.from("prompt_usage_logs").insert(row);
  if (error) console.warn("Could not record text prompt usage.", { kind, personal, code: error.code });
}
