import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CodePilot Workbench",
  description: "Local-first AI Engineering Team powered by Monaco & Ollama",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased" suppressHydrationWarning>{children}</body>
    </html>
  );
}