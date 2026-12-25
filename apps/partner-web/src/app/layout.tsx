import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Providers } from "@/components/providers";
import { brandFor, siteHost } from "@/lib/server-api";
import "./globals.css";

// The tab title names the partner whose domain this is, and nothing else.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await brandFor(siteHost((await headers()).get("host")));
  const name = brand.displayName ? `${brand.displayName} Dashboard` : "School Dashboard";
  return { title: { default: name, template: `%s · ${name}` }, robots: { index: false, follow: false } };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body className="min-h-screen font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
