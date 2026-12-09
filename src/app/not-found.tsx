import Link from "next/link";
import { Button } from "@/components/ui/button";
import { StatusPanel } from "@/components/ui/status-panel";

export default function NotFound() {
  return (
    <main className="grid min-h-[70dvh] place-items-center px-4 py-12">
      <div className="w-full max-w-lg">
        <StatusPanel
          heading="h1"
          title="Page not found"
          description="This report or page may have been moved, deleted, or restricted."
          actions={<Button asChild><Link href="/">Back to My Reports</Link></Button>}
        />
      </div>
    </main>
  );
}
