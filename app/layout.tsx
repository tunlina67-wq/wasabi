import type { Metadata } from "next";
import { Geist, Geist_Mono, Bangers, Permanent_Marker, Patrick_Hand } from "next/font/google";
import "./globals.css";
import AuthGate from "@/components/AuthGate";
import { ThemeSync } from "@/components/ThemePicker";
import { THEME_BOOT } from "@/utils/theme";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// the Manga and Notebook themes' lettering (utils/theme.ts); only downloaded when a page uses them
const manga = Bangers({ variable: "--font-manga", subsets: ["latin"], weight: "400", display: "swap" });
const marker = Permanent_Marker({ variable: "--font-marker", subsets: ["latin"], weight: "400", display: "swap" });
const hand = Patrick_Hand({ variable: "--font-hand", subsets: ["latin"], weight: "400", display: "swap" });

export const metadata: Metadata = {
  title: "WASABI · Secure online exams",
  description: "WASABI: Web Assessment with Secure Anti-cheating Browser Integrity. Create exams, let students sit them securely from anywhere, and review fair, evidence-backed results.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${manga.variable} ${marker.variable} ${hand.variable} h-full antialiased`}
      data-theme="dark"
      suppressHydrationWarning /* the theme is set before the page paints (THEME_BOOT), from this browser's choice */
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <ThemeSync />
        <AuthGate>{children}</AuthGate>
      </body>
    </html>
  );
}
