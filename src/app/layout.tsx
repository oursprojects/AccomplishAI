import type { Metadata, Viewport } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import localFont from "next/font/local";
import { Providers } from "@/components/Providers";
import { PwaInstallProvider } from "@/components/PwaInstall";
import { FocusMusicProvider } from "@/components/FocusMusic";
import { Toaster } from "@/components/ui/toast";
import "./globals.css";

const bodyFont = localFont({
  src: "./fonts/manrope-latin-wght-normal.woff2",
  weight: "200 800",
  variable: "--font-body",
  display: "swap",
});

const displayFont = localFont({
  src: "./fonts/bricolage-grotesque-latin-wght-normal.woff2",
  weight: "200 800",
  variable: "--font-display",
  display: "swap",
});

const ibmPlexMono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/ibm-plex-mono-latin-500-normal.woff2", weight: "500" },
  ],
  variable: "--font-plex-mono",
  fallback: ["ui-monospace", "monospace"],
  adjustFontFallback: false,
  preload: false,
  display: "swap",
});

export const metadata: Metadata = {
  title: "Accomplish AI — Weekly Accomplishment Report System",
  description:
    "Turn daily notes into a formatted, print-ready 2026 Weekly Accomplishment Report (.docx).",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Accomplish AI",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#F5F7FA",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${bodyFont.variable} ${displayFont.variable} ${ibmPlexMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-canvas text-foreground">
        <ClerkProvider
          signInUrl="/login"
          signUpUrl="/signup"
          signInFallbackRedirectUrl="/"
          signUpFallbackRedirectUrl="/"
          afterSignOutUrl="/login"
        >
          <Providers>
            <PwaInstallProvider>
              <FocusMusicProvider>{children}</FocusMusicProvider>
              <Toaster />
            </PwaInstallProvider>
          </Providers>
        </ClerkProvider>
      </body>
    </html>
  );
}
