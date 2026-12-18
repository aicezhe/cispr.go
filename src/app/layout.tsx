import type { Metadata, Viewport } from "next";
import { Inter, Playfair_Display } from "next/font/google";
import Script from "next/script";
import { StoreProvider } from "@/lib/store";
import { PhoneShell } from "@/components/PhoneShell";
import { motionCssVars } from "@/lib/motion";
import "./globals.css";

// next/font downloads the fonts at build time and self-hosts them: no layout shift, no request to Google at runtime.
// The "cyrillic" subset is required, otherwise Russian letters fall back to a system font.
const playfair = Playfair_Display({ subsets: ["latin", "cyrillic"], variable: "--font-playfair", style: ["normal", "italic"] });
const inter = Inter({ subsets: ["latin", "cyrillic"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "cispr.go",
  description: "Находите компанию для встреч в своём городе",
};

// Mobile viewport: no pinch-zoom (feels native) and respect the notch.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#F4F1EA",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" suppressHydrationWarning style={motionCssVars} className={`${playfair.variable} ${inter.variable}`}>
      <body>
        {/* Telegram's Mini App SDK. beforeInteractive = loaded before the app starts, so initData is available at first render. */}
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
        <StoreProvider>
          <PhoneShell>{children}</PhoneShell>
        </StoreProvider>
      </body>
    </html>
  );
}
