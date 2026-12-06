import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TindioVault — Digital marketplace on Telegram",
  description: "Explore digital products, review prices and delivery options, and track purchases in the TindioVault Telegram store."
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans antialiased">{children}</body>
    </html>
  );
}
