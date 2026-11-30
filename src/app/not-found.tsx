import Link from "next/link";
import { ArrowLeft, FileQuestion } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-dvh flex flex-col items-center justify-center bg-[#F7F4EE] px-4 py-12 text-center">
      <div className="w-full max-w-md rounded-2xl border border-[#E6DFD3] bg-white p-8 space-y-5">
        <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-[#EFE9DF] text-[#5E554A] border border-[#E6DFD3]">
          <FileQuestion className="size-6" />
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-mono font-medium text-[#1D4ED8]">404 · Not Found</p>
          <h1 className="text-xl font-medium text-[#1F1B16] text-balance">This page does not exist</h1>
          <p className="text-sm text-[#5E554A] text-pretty">
            The report or route you requested may have been moved, deleted, or is restricted
          </p>
        </div>

        <Link
          href="/"
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1F1B16] px-5 py-2.5 text-sm font-medium text-[#F7F4EE] hover:bg-[#352F27] active:scale-[0.98] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
        >
          <ArrowLeft className="size-4" />
          <span>Back to My Reports</span>
        </Link>
      </div>

      <p className="mt-6 text-xs text-[#7B7266]">Created by Mike Ryno Santiago — DNX Intern</p>
    </div>
  );
}
