"use client";

import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { useOnline } from "@/components/ConnectionStatus";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ retry }: { retry: () => void }) {
  const online = useOnline();

  return (
    <main className="grid min-h-[70dvh] place-items-center px-4 py-12">
      <section className="workspace-surface w-full max-w-md p-7 sm:p-9" role="alert">
        <CircleAlert className="mb-4 size-8 text-[#1D4ED8]" aria-hidden="true" />
        <h1 className="text-2xl font-semibold">{online ? "This page couldn’t load" : "You’re offline"}</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#5E554A]">
          {online ? "Try loading it again. If it still fails, return to My Reports." : "Reconnect to the internet, then try loading this page again."}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={retry} disabled={!online}>Try again</Button>
          <Button asChild variant="outline"><Link href="/">My Reports</Link></Button>
        </div>
      </section>
    </main>
  );
}
