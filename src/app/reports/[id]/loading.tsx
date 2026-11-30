import { Skeleton } from "@/components/ui/skeleton";

export default function ReportWorkspaceLoading() {
  return (
    <div className="min-h-dvh flex flex-col md:flex-row bg-[#F7F4EE]">
      <aside className="hidden md:flex w-64 shrink-0 flex-col justify-between border-r border-[#E6DFD3] bg-[#EFE9DF] p-4">
        <div className="space-y-5">
          <div className="flex items-center gap-2.5 px-1">
            <Skeleton className="h-11 w-11 rounded-xl" />
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-2.5 w-16" />
            </div>
          </div>
          <Skeleton className="h-9 w-full rounded-lg" />
          <div className="space-y-1.5">
            {[1, 2, 3].map((n) => (
              <Skeleton key={n} className="h-9 w-full rounded-lg" />
            ))}
          </div>
        </div>
        <Skeleton className="h-16 w-full rounded-xl" />
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <div className="hidden md:flex items-center justify-between border-b border-[#E6DFD3] px-6 py-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-6 w-36 rounded-md" />
        </div>
        <div className="p-4 sm:p-6 space-y-4">
          <Skeleton className="h-14 w-full rounded-2xl bg-white border border-[#E6DFD3]" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <Skeleton className="lg:col-span-5 h-[540px] rounded-2xl bg-white border border-[#E6DFD3]" />
            <Skeleton className="lg:col-span-7 h-[540px] rounded-2xl bg-[#EFE9DF]" />
          </div>
        </div>
      </div>
    </div>
  );
}
