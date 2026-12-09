import type { ReactNode } from "react";

export function StatusPanel({
  title,
  description,
  actions,
  tone = "neutral",
  heading: Heading = "h2",
}: {
  title: string;
  description: ReactNode;
  actions?: ReactNode;
  tone?: "neutral" | "error";
  heading?: "h1" | "h2";
}) {
  return (
    <section
      className="workspace-surface px-5 py-8 sm:px-8"
      role={tone === "error" ? "alert" : undefined}
    >
      <Heading className={Heading === "h1" ? "page-title" : "text-xl font-semibold leading-tight"}>{title}</Heading>
      <p className="mt-2 max-w-prose text-sm leading-relaxed text-secondary-ink">{description}</p>
      {actions && <div className="mt-4 flex flex-wrap gap-2">{actions}</div>}
    </section>
  );
}
