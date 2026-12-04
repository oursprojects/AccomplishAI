import type { Metadata, Viewport } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { IBM_Plex_Mono, IBM_Plex_Sans, UnifrakturMaguntia } from "next/font/google";
import { Providers } from "@/components/Providers";
import { PwaInstallBanner } from "@/components/PwaInstallBanner";
import { Toaster } from "@/components/ui/toast";
import "./globals.css";

const ibmPlexSans = IBM_Plex_Sans({
  weight: ["400", "500", "600"],
  variable: "--font-plex-sans",
  subsets: ["latin"],
});

const ibmPlexMono = IBM_Plex_Mono({
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  subsets: ["latin"],
});

const oldEnglish = UnifrakturMaguntia({
  weight: "400",
  variable: "--font-old-english",
  subsets: ["latin"],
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
  icons: {
    icon: "/icons/pwa-192.png",
    apple: "/apple-icon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#F7F4EE",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${ibmPlexSans.variable} ${ibmPlexMono.variable} ${oldEnglish.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-[#F7F4EE] text-[#1F1B16]">
        <ClerkProvider
          signInUrl="/login"
          signUpUrl="/login"
          signInFallbackRedirectUrl="/"
          signUpFallbackRedirectUrl="/"
          afterSignOutUrl="/login"
        >
          <Providers>
            {children}
            <PwaInstallBanner />
            <Toaster />
          </Providers>
        </ClerkProvider>
      </body>
    </html>
  );
}
