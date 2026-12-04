import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { PaywallProvider } from "@/lib/paywall/client";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Study App",
  description:
    "A study app for high schoolers: assignments in one place, nudges before tests, and an AI study helper. Free plan, or Premium for $9.99/month.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <PaywallProvider>{children}</PaywallProvider>
      </body>
    </html>
  );
}
