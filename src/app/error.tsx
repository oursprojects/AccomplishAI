"use client";

import Link from "next/link";
import { useOnline } from "@/components/ConnectionStatus";
import { Button } from "@/components/ui/button";
import { StatusPanel } from "@/components/ui/status-panel";

export default function ErrorPage({ retry }: { retry: () => void }) {
  const online = useOnline();

  return (
    <main className="grid min-h-[70dvh] place-items-center px-4 py-12">
      <div className="w-full max-w-lg">
        <StatusPanel
          heading="h1"
          tone="error"
          title={online ? "This page couldn’t load" : "You’re offline"}
          description={online ? "Try loading it again. If it still fails, return to My Reports." : "Reconnect to the internet, then try loading this page again."}
          actions={<>
            <Button onClick={retry} disabled={!online}>Try again</Button>
            <Button asChild variant="outline"><Link href="/">My Reports</Link></Button>
          </>}
        />
      </div>
    </main>
  );
}
