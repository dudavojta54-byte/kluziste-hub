import type { Metadata } from "next";
import { PrivateLessons } from "@/components/private/private-lessons";
import { emailConfigured } from "@/lib/email";

export const metadata: Metadata = { title: "Individuální lekce" };

export default function PrivateLessonsPage() {
  return <PrivateLessons emailReady={emailConfigured()} />;
}
