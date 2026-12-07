import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { Toaster } from "sonner";
import { headers } from "next/headers";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "QR-Ashram — Institutional Governance",
  description: "The Digital Spine of Institutional Governance",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Read the per-request CSP nonce injected by middleware (x-nonce header).
  // This is passed to an empty bootstrap <script> so Next.js can propagate
  // the nonce to all its generated hydration scripts via strict-dynamic.
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <html lang="en" className={inter.variable}>
      <head>
        {nonce && (
          <script
            nonce={nonce}
            suppressHydrationWarning
            dangerouslySetInnerHTML={{ __html: "" }}
          />
        )}
      </head>
      <body className="font-sans">
        {children}
        <Toaster closeButton position="top-right" richColors />
      </body>
    </html>
  );
}
