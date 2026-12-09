import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ReliefGrid — Emergency Supply Chain & Replanning Coordination",
  description:
    "Decision-support workspace for emergency logistics coordinators: track changed field evidence, affected delivery commitments, and auditable replanning.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <a href="#main-content" className="skip-link">
          Skip to main workspace
        </a>
        {children}
      </body>
    </html>
  );
}
