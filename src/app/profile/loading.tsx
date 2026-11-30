import { Skeleton } from "@/components/ui/skeleton";

export default function SubpageLoading() {
  return (
    <div className="min-h-dvh flex flex-col md:flex-row bg-[#F7F4EE]">
      <aside className="hidden md:flex w-64 shrink-0 border-r border-[#E6DFD3] bg-[#EFE9DF] p-4">
        <div className="w-full space-y-4">
          <Skeleton className="h-11 w-full rounded-xl" />
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-9 w-full rounded-lg" />
        </div>
      </aside>
      <div className="flex-1 p-4 sm:p-6 mx-auto w-full max-w-6xl space-y-5">
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-12 w-72 max-w-full rounded-xl" />
          <Skeleton className="h-10 w-40 rounded-lg" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Skeleton className="lg:col-span-5 h-[420px] rounded-2xl bg-white border border-[#E6DFD3]" />
          <Skeleton className="lg:col-span-7 h-[420px] rounded-2xl bg-white border border-[#E6DFD3]" />
        </div>
      </div>
    </div>
  );
}
