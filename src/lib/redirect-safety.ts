/** Validates internal redirect targets against open-redirect / protocol-relative tricks. */
export function sanitizeRedirectPath(raw?: string | null, fallback = "/"): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return fallback;
  }
  return trimmed;
}
