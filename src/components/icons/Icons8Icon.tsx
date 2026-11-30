import { cn } from "@/lib/utils";

export type Icons8IconName =
  | "document"
  | "analytics"
  | "template"
  | "user"
  | "shield"
  | "logout"
  | "bot"
  | "chat"
  | "download"
  | "eye"
  | "add-file"
  | "search"
  | "archive"
  | "calendar"
  | "edit"
  | "trash"
  | "clock"
  | "goal";

interface Icons8IconProps {
  name: Icons8IconName;
  className?: string;
}

/**
 * Renders Icons8 Fluent Systems Regular assets masked via CSS `currentColor`
 * so every icon inherits exact ink, accent, and dark/light contrast tokens.
 */
export function Icons8Icon({ name, className = "size-4" }: Icons8IconProps) {
  const maskUrl = `url("/icons/icons8/${name}.png")`;
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block shrink-0 bg-current align-middle select-none", className)}
      style={{
        WebkitMaskImage: maskUrl,
        maskImage: maskUrl,
        WebkitMaskRepeat: "no-repeat",
        maskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        maskPosition: "center",
        WebkitMaskSize: "contain",
        maskSize: "contain",
      }}
    />
  );
}
