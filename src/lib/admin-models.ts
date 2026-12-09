export const ALLOWED_TEXT_MODELS = [
  {
    id: "openai/gpt-oss-120b",
    label: "GPT-OSS 120B (Recommended)",
    notes: "Best accuracy for Tagalog/English translation & tool calling · 30 RPM · 1K RPD · 8K TPM",
  },
  {
    id: "openai/gpt-oss-20b",
    label: "GPT-OSS 20B (Fast & Light)",
    notes: "Lower latency fallback for simple notes · 30 RPM · 1K RPD · 8K TPM",
  },
  {
    id: "qwen/qwen3.8-27b",
    label: "Qwen 3.8 27B",
    notes: "Alternative reasoning/extraction model · 30 RPM · 1K RPD · 8K TPM",
  },
] as const;
