import {
  Cable, Calculator, ChartColumn, ExternalLink,
  ChartPie, Check, CircleCheck, ClipboardPaste, Copy, Database,
  Download, Eye, EyeOff, FilePenLine, FilePlus2, FileSpreadsheet, Folder, Globe,
  History, KeyRound, Lock, LogIn, LogOut, Mail, Paperclip, Pencil,
  Plus, RefreshCw, Save, Search, Send, Settings, ShieldCheck, SlidersHorizontal,
  Target, Trash2, TriangleAlert, Undo2, UserRound, UserRoundMinus, UsersRound,
  Workflow, X,
} from "@/components/icons/UiIcons";
import { GoogleMark } from "./GoogleMark";
import { cn } from "@/lib/utils";
import {
  ToolsIcon, SummitIcon, PaceIcon, WorklistIcon,
  DraftAssistantIcon, InternshipHoursIcon, InternProfileIcon, PdfReportIcon, ReportArchiveIcon,
  TemplateFieldsIcon, WeeklyLedgerIcon, WordReportIcon, WorkdayIcon, WorkSummaryIcon,
} from "./AccomplishIcons";

const icons = {
  tools: ToolsIcon,
  summit: SummitIcon,
  pace: PaceIcon,
  checklist: WorklistIcon,
  document: WeeklyLedgerIcon,
  analytics: WorkSummaryIcon,
  chart: ChartColumn,
  "pie-chart": ChartPie,
  flowchart: Workflow,
  template: TemplateFieldsIcon,
  user: UserRound,
  profile: InternProfileIcon,
  shield: ShieldCheck,
  logout: LogOut,
  bot: DraftAssistantIcon,
  assistant: DraftAssistantIcon,
  chat: DraftAssistantIcon,
  download: Download,
  eye: Eye,
  "eye-off": EyeOff,
  preview: Eye,
  pdf: PdfReportIcon,
  word: WordReportIcon,
  excel: FileSpreadsheet,
  "add-file": FilePlus2,
  search: Search,
  archive: ReportArchiveIcon,
  folder: Folder,
  calendar: WorkdayIcon,
  edit: FilePenLine,
  pencil: Pencil,
  sign: LogIn,
  trash: Trash2,
  clock: InternshipHoursIcon,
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
  google: GoogleMark,
  "external-link": ExternalLink,
  "delete-user": UserRoundMinus,
} as const;

export type AppIconName = keyof typeof icons;

export function AppIcon({ name, className }: { name: AppIconName; className?: string }) {
  const iconClass = cn("inline-block size-4.5 shrink-0 align-middle", className);

  const Icon = icons[name];
  return <Icon aria-hidden="true" focusable="false" className={iconClass} strokeWidth={1.8} />;
}
