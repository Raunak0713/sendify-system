import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sendify example",
  description: "Send a sample notification and read it in the Sendify feed, using a sandbox on your own computer.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
