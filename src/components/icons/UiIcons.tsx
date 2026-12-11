import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number | string };
type IconPart = ["path" | "circle" | "rect", Record<string, string | number>];

export function createAppIcon(name: string, parts: IconPart[]) {
  function Icon({ size = 24, strokeWidth = 1.8, ...props }: IconProps) {
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
        strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>
        {parts.map(([Part, { key, ...attributes }], index) => <Part key={key ?? index} {...attributes} />)}
      </svg>
    );
  }
  Icon.displayName = name;
  return Icon;
}

function pathIcon(name: string, d: string) {
  return createAppIcon(name, [["path", { d }]]);
}

export const AlertCircle = pathIcon("AlertCircle", "M12 2.8a9.2 9.2 0 1 0 0 18.4 9.2 9.2 0 0 0 0-18.4Zm0 4.5v5.1m0 3.7v.1");
export const ArrowLeft = pathIcon("ArrowLeft", "M20 12H4.5m0 0 6-6m-6 6 6 6");
export const ArrowRight = pathIcon("ArrowRight", "M4 12h15.5m0 0-6-6m6 6-6 6");
export const AudioLines = pathIcon("AudioLines", "M3.5 10v4m4-7v10m4.5-14v18m4.5-15v12m4-8v4");
export const Cable = pathIcon("Cable", "M3 9h4v6H3m14-6h4m0 6h-4V9m-10 3h10");
export const Calculator = pathIcon("Calculator", "M5 3h14v18H5zm3 4h8m-8 5h2m4 0h2m-8 4h2m4 0h2");
export const Calendar = pathIcon("Calendar", "M3 5h18v16H3zm5-2v4m8-4v4M3 10h18m-12 4h6m-6 3h3");
export const ChartColumn = pathIcon("ChartColumn", "M4 4v15h16M8 15v-4m4 4V7m5 8V5");
export const ChartPie = pathIcon("ChartPie", "M11 3a9 9 0 1 0 10 10H11V3Zm3 .5V10h6.5A8 8 0 0 0 14 3.5Z");
export const Check = pathIcon("Check", "M4.5 12.5 9 17l10.5-10");
export const CheckCircle2 = pathIcon("CheckCircle2", "M20.8 11a9 9 0 1 1-7.3-7.8M8 12l3 3 8-9");
export const ChevronDown = pathIcon("ChevronDown", "m6 9 6 5.5L18 9");
export const ChevronLeft = pathIcon("ChevronLeft", "m15 6-5.5 6 5.5 6");
export const ChevronRight = pathIcon("ChevronRight", "m9 6 5.5 6L9 18");
export const ChevronUp = pathIcon("ChevronUp", "m6 15 6-5.5 6 5.5");
export const ClipboardPaste = pathIcon("ClipboardPaste", "M9 4h6l1 3H8zM7 6H4v15h16V6h-3M8 12h8m-8 4h6");
export const Code2 = pathIcon("Code2", "m7 7-4 5 4 5m10-10 4 5-4 5M14 5l-4 14");
export const Copy = pathIcon("Copy", "M8 8h12v12H8zM16 5V3H3v13h2");
export const CopyPlus = pathIcon("CopyPlus", "M16 5V3H3v13h2m3-8h12v12H8zm6 3v6m-3-3h6");
export const Database = pathIcon("Database", "M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zm0 0c0 4 16 4 16 0M4 12c0 4 16 4 16 0");
export const Download = pathIcon("Download", "M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4");
export const Eraser = pathIcon("Eraser", "m3 14 9-10 8 7-8.5 10H9zm4-4 8 7m-4 4h9");
export const ExternalLink = pathIcon("ExternalLink", "M11 5H4v15h15v-7M14 4h6v6m0-6-9 9");
export const Eye = pathIcon("Eye", "M2.5 12Q6.5 5.5 12 5.5T21.5 12Q17.5 18.5 12 18.5T2.5 12Zm9.5-2.7a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4Z");
export const EyeOff = pathIcon("EyeOff", "M3 3l18 18M3 12a15 15 0 0 1 4-4.1m4.5-2.4Q17 5 21 12a16 16 0 0 1-4 4.3m-4 2.2Q7 19 3 12");
export const FilePenLine = pathIcon("FilePenLine", "M13 3H5v18h7m1-18 5 5v2m-5-7v5h5m-4 8 5-5 2 2-5 5-3 1z");
export const FilePlus2 = pathIcon("FilePlus2", "M5 3h9l5 5v13H5zm9 0v5h5m-7 3v7m-3.5-3.5h7");
export const FileSpreadsheet = pathIcon("FileSpreadsheet", "M5 3h9l5 5v13H5zm9 0v5h5M8 11h8v6H8zm0 3h8m-4-3v6");
export const Folder = pathIcon("Folder", "M3 7V5h7l2 3h9v12H3z");
export const Globe = pathIcon("Globe", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-8 9h16m-8-9q-7 9 0 18 7-9 0-18Z");
export const History = pathIcon("History", "M4 5v5h5m-5 0a8.5 8.5 0 1 1 .7 7m7.3-9v5l3 2");
export const Info = pathIcon("Info", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 5v.1m0 3v5");
export const KeyRound = pathIcon("KeyRound", "M10 13.5a5 5 0 1 1 3.6 3.6L10 21H5v-4l4.4-4.4M17 9h.1");
export const Loader2 = pathIcon("Loader2", "M19.6 7.3A9 9 0 1 1 11 3");
export const Lock = pathIcon("Lock", "M5.5 10h13v11h-13zm2.8 0V6.8a3.7 3.7 0 0 1 7.4 0V10m-3.7 4v3");
export const LogIn = pathIcon("LogIn", "M13 4h7v16h-7m-9-8h12m-4-4 4 4-4 4");
export const LogOut = pathIcon("LogOut", "M11 4H4v16h7m-2-8h12m-4-4 4 4-4 4");
export const Mail = pathIcon("Mail", "M3 6h18v12H3zm0 1 9 7 9-7");
export const Maximize2 = pathIcon("Maximize2", "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6");
export const Menu = pathIcon("Menu", "M4 6h16M4 12h12M4 18h16");
export const Mic = pathIcon("Mic", "M9 5a3 3 0 1 1 6 0v7a3 3 0 1 1-6 0zm-4 6v1a7 7 0 0 0 14 0v-1m-7 8v3");
export const Minimize2 = pathIcon("Minimize2", "M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3");
export const PanelLeftClose = pathIcon("PanelLeftClose", "M3 4h18v16H3zm6 0v16m7-12-3.5 4L16 16");
export const PanelLeftOpen = pathIcon("PanelLeftOpen", "M3 4h18v16H3zm6 0v16m4-12 3.5 4-3.5 4");
export const Paperclip = pathIcon("Paperclip", "M9 14l6.4-6.4a2.3 2.3 0 0 1 3.2 3.3l-8.3 8.3a4 4 0 1 1-5.7-5.7l9.2-9.2");
export const PauseCircle = pathIcon("PauseCircle", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-2 5v8m4-8v8");
export const Pencil = pathIcon("Pencil", "m4 16 11-12 4 4L8 20l-5 1zm9-10 4 4");
export const PlayCircle = pathIcon("PlayCircle", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM10 8l6 4-6 4z");
export const Plus = pathIcon("Plus", "M12 4v16m-8-8h16");
export const RefreshCw = pathIcon("RefreshCw", "M20 9A8.5 8.5 0 0 0 5.5 6.5L4 9m0-5v5h5m-5 6a8.5 8.5 0 0 0 14.5 2.5L20 15m0 5v-5h-5");
export const RotateCcw = pathIcon("RotateCcw", "M4 4v6h6m-6 0a8.5 8.5 0 1 1 1.5 7m6.5-9v5l3 2");
export const Save = pathIcon("Save", "M4 4h13l3 3v13H4zm4 0v6h8V4m-8 16v-6h8v6");
export const Search = pathIcon("Search", "M10.5 3.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM16 16l4.5 4.5");
export const Send = pathIcon("Send", "m3 4 18 8-18 8 4-8zm4 8h9");
export const Settings = pathIcon("Settings", "M4 7h16M4 17h16m-11-13v6m6 4v6");
export const ShieldAlert = pathIcon("ShieldAlert", "m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6zm0 5v5m0 3v.1");
export const ShieldCheck = pathIcon("ShieldCheck", "m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6zm-4 9 3 3 5-6");
export const Slash = pathIcon("Slash", "M5 19 19 5");
export const SlidersHorizontal = pathIcon("SlidersHorizontal", "M4 6h16M4 12h16M4 18h16M9 4v4m6 2v4m-5 2v4");
export const Square = pathIcon("Square", "M5 5h14v14H5Z");
export const Target = pathIcon("Target", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Zm0 4.5h.1");
export const Trash2 = pathIcon("Trash2", "M3.5 7h17M8 7V4h8v3m2 0-1 13H7L6 7m4 4v5m4-5v5");
export const TriangleAlert = pathIcon("TriangleAlert", "m12 4 9 16H3zm0 6v4m0 2.8v.1");
export const Undo2 = pathIcon("Undo2", "M4 11h10a5 5 0 0 1 0 10H9m0-15-5 5 5 5");
export const UserPlus = pathIcon("UserPlus", "M9 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM3 20v-2a6 6 0 0 1 12 0v2m4-12v6m-3-3h6");
export const UserRound = pathIcon("UserRound", "M12 4a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM5 21v-2a7 7 0 0 1 14 0v2");
export const UserRoundMinus = pathIcon("UserRoundMinus", "M9 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM3 20v-2a6 6 0 0 1 12 0v2m1-9h6");
export const UsersRound = pathIcon("UsersRound", "M9 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm-6 16v-2a6 6 0 0 1 12 0v2m1-16a3 3 0 0 1 0 6m1 3q4 1 4 5v2");
export const Volume2 = pathIcon("Volume2", "M3 9h4l5-4v14l-5-4H3zm12 0a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12");
export const WifiOff = pathIcon("WifiOff", "M3 8a14 14 0 0 1 3-2m4-1c4.5-.7 8.2.4 11 3m-3 4a10 10 0 0 0-4.5-2.1M6 12a10 10 0 0 1 3-1.6M9 16a5 5 0 0 1 6 0m-3 4h.1M3 3l18 18");
export const Workflow = pathIcon("Workflow", "M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zm-3-8v4m-6 4v-4h12v4");
export const X = pathIcon("X", "M6 6l12 12M18 6 6 18");
export const ZoomIn = pathIcon("ZoomIn", "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 6 6M7 10h6m-3-3v6");
export const ZoomOut = pathIcon("ZoomOut", "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 6 6M7 10h6");
export const CircleCheck = CheckCircle2;
export const AccountLink = pathIcon("Account link", "M9.5 14.5 14.5 9.5m-6 3-2 2a3.5 3.5 0 0 0 5 5l3-3m1-5 2-2a3.5 3.5 0 0 0-5-5l-3 3");
