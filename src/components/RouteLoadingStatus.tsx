"use client";

import { useEffect, useState } from "react";

export function RouteLoadingStatus({ label }: { label: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 4500);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <p role="status" className="text-sm font-semibold text-secondary-ink">
      {slow ? "This is taking longer than usual. You can go back and try again." : label}
    </p>
  );
}
