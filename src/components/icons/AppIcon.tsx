/* eslint-disable @next/next/no-img-element */
import {
  Archive, Bot, Cable, Calculator, ChartColumn, ChartNoAxesCombined,
  ChartPie, Check, CircleCheck, ClipboardPaste, Clock, ContactRound, Copy, Database,
  Download, Eye, EyeOff, FilePenLine, FilePlus2, FileSpreadsheet, Folder, Globe,
  History, KeyRound, Lock, LogIn, LogOut, Mail, MessageCircle, Paperclip, Pencil,
  Plus, RefreshCw, Save, Search, Send, Settings, ShieldCheck, SlidersHorizontal,
  Target, Trash2, TriangleAlert, Undo2, UserRound, UserRoundMinus, UsersRound,
  Workflow, X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PdfReportIcon, TemplateFieldsIcon, WeeklyLedgerIcon, WordReportIcon, WorkdayIcon } from "./AccomplishIcons";

const icons = {
  document: WeeklyLedgerIcon,
  analytics: ChartNoAxesCombined,
  chart: ChartColumn,
  "pie-chart": ChartPie,
  flowchart: Workflow,
  template: TemplateFieldsIcon,
  user: UserRound,
  profile: ContactRound,
  shield: ShieldCheck,
  logout: LogOut,
  bot: Bot,
  assistant: MessageCircle,
  chat: MessageCircle,
  download: Download,
  eye: Eye,
  "eye-off": EyeOff,
  preview: Eye,
  pdf: PdfReportIcon,
  word: WordReportIcon,
  excel: FileSpreadsheet,
  "add-file": FilePlus2,
  search: Search,
  archive: Archive,
  folder: Folder,
  calendar: WorkdayIcon,
  edit: FilePenLine,
  pencil: Pencil,
  sign: LogIn,
  trash: Trash2,
  clock: Clock,
  goal: Target,
  copy: Copy,
  undo: Undo2,
  save: Save,
  refresh: RefreshCw,
  paste: ClipboardPaste,
  attach: Paperclip,
  settings: Settings,
  key: KeyRound,
  warning: TriangleAlert,
  check: Check,
  approval: CircleCheck,
  history: History,
  users: UsersRound,
  database: Database,
  send: Send,
  mail: Mail,
  lock: Lock,
  api: Cable,
  "api-settings": SlidersHorizontal,
  math: Calculator,
  globe: Globe,
  plus: Plus,
  cancel: X,
  "delete-user": UserRoundMinus,
} as const;

export type AppIconName = keyof typeof icons | "google" | "facebook";

export function AppIcon({ name, className }: { name: AppIconName; className?: string }) {
  const iconClass = cn("inline-block size-4.5 shrink-0 align-middle", className);

  if (name === "google" || name === "facebook") {
    return (
      <img
        src={name === "google" ? "/icons/google-g.png" : "/icons/icons8/facebook.png"}
        alt=""
        width={18}
        height={18}
        className={iconClass}
      />
    );
  }

  const Icon = icons[name];
  return <Icon aria-hidden="true" focusable="false" className={iconClass} strokeWidth={1.8} />;
}
