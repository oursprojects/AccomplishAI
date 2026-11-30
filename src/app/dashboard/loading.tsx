import { Skeleton } from "@/components/ui/skeleton";

export default function DashboardLoading() {
  return (
    <div className="min-h-dvh flex flex-col md:flex-row bg-[#F7F4EE]">
      <aside className="hidden md:flex w-64 shrink-0 border-r border-[#E6DFD3] bg-[#EFE9DF] p-4">
        <div className="w-full space-y-4">
          <Skeleton className="h-11 w-full rounded-xl" />
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-9 w-full rounded-lg" />
        </div>
      </aside>
      <div className="flex-1 p-4 sm:p-6 mx-auto w-full max-w-6xl space-y-4">
        <Skeleton className="h-16 rounded-2xl bg-white border border-[#E6DFD3]" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <Skeleton key={n} className="h-28 rounded-2xl bg-white border border-[#E6DFD3]" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Skeleton className="lg:col-span-8 h-64 rounded-2xl bg-white border border-[#E6DFD3]" />
          <Skeleton className="lg:col-span-4 h-64 rounded-2xl bg-white border border-[#E6DFD3]" />
        </div>
        <Skeleton className="h-48 rounded-2xl bg-white border border-[#E6DFD3]" />
      </div>
    </div>
  );
}
