import type { Metadata } from "next";
import { Inter, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ClerkProvider } from "@clerk/nextjs";
import ConvexClientProvider from "@/components/convex-client-provider";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { TooltipProvider } from "@/components/ui/tooltip";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Agency Flow", template: "%s · Agency Flow" },
  description: "Tasks, time and billing for agencies",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${geistMono.variable} antialiased`}>
      <body>
        <ClerkProvider appearance={{ cssLayerName: "clerk", variables: { colorPrimary: "var(--primary)" } }}>
          <ConvexClientProvider>
            <NuqsAdapter>
              <TooltipProvider>
                {children}
              </TooltipProvider>
            </NuqsAdapter>
          </ConvexClientProvider>
        </ClerkProvider>
      </body>
    </html>
  );
}
