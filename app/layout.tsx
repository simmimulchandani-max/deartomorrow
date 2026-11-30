import type { Metadata, Viewport } from "next";
import { Dancing_Script, Inter } from "next/font/google";
import { Suspense } from "react";
import Analytics from "@/components/Analytics";
import "./globals.css";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";

const bodyFont = Inter({
  variable: "--font-body",
  subsets: ["latin"],
});

const handwrittenFont = Dancing_Script({
  variable: "--font-handwritten",
  subsets: ["latin"],
  weight: ["500", "700"],
  preload: false,
});

export const metadata: Metadata = {
  title: "Until Tomorrow", // new branding text
  description: "Leave something for your future self.",
  applicationName: "Until Tomorrow", // new branding text
  openGraph: {
    title: "Until Tomorrow", // new branding text
    description: "Leave something for your future self.",
  },
  twitter: {
    title: "Until Tomorrow", // new branding text
    description: "Leave something for your future self.",
  },
  icons: {
    icon: "/favicon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${bodyFont.variable} ${handwrittenFont.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[var(--background)] text-[var(--foreground)]">
        <Suspense fallback={null}>
          <Analytics />
        </Suspense>
        {/* Shared navigation for consistent branding across pages */}
        <SiteHeader />
        <div className="min-w-0 flex-1">{children}</div>
        {/* Shared footer for consistent branding across pages */}
        <SiteFooter />
      </body>
    </html>
  );
}
