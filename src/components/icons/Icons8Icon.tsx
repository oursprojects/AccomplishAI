/* eslint-disable @next/next/no-img-element */
import { cn } from "@/lib/utils";

export type Icons8IconName =
  | "document"
  | "analytics"
  | "chart"
  | "pie-chart"
  | "flowchart"
  | "template"
  | "user"
  | "profile"
  | "shield"
  | "logout"
  | "bot"
  | "ai-sparkles"
  | "clawd"
  | "chat"
  | "download"
  | "eye"
  | "preview"
  | "pdf"
  | "excel"
  | "add-file"
  | "search"
  | "archive"
  | "folder"
  | "calendar"
  | "edit"
  | "pencil"
  | "sign"
  | "trash"
  | "clock"
  | "goal"
  | "copy"
  | "undo"
  | "save"
  | "refresh"
  | "paste"
  | "attach"
  | "settings"
  | "key"
  | "warning"
  | "check"
  | "approval"
  | "history"
  | "users"
  | "database"
  | "send"
  | "facebook"
  | "mail"
  | "lock"
  | "google"
  | "api"
  | "api-settings"
  | "math"
  | "globe"
  | "plus"
  | "cancel"
  | "delete-user";

interface Icons8IconProps {
  name: Icons8IconName;
  className?: string;
}

/** Renders a locally cached Icons8 Claude Hand Drawn PNG icon at crisp 2x resolution. */
export function Icons8Icon({ name, className = "size-4" }: Icons8IconProps) {
  return (
    <img
      src={`/icons/icons8/${name}.png`}
      alt=""
      aria-hidden="true"
      width={50}
      height={50}
      draggable={false}
      className={cn("inline-block shrink-0 object-contain align-middle select-none pointer-events-none", className)}
    />
  );
}
