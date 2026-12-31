import "server-only";
import nodemailer from "nodemailer";
import { createSupabaseAdmin } from "./supabase/admin";

/**
 * E-maily přes společný Gmail (GMAIL_USER + GMAIL_APP_PASSWORD = „heslo aplikace“ Googlu).
 */
export const emailConfigured = () => Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
export const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");

function transport() {
  return nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true, pool: true, maxConnections: 3,
    // Google zobrazuje heslo aplikace po čtveřicích s mezerami
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "") },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
  });
}

export async function sendEmail(m: { to: string; subject: string; text: string; html?: string }): Promise<boolean> {
  if (!emailConfigured()) return false;
  const t = transport();
  try {
    await t.sendMail({ from: { name: "Kluziště Praha – trenéři bruslení", address: process.env.GMAIL_USER! }, ...m });
    return true;
  } catch (e) {
    console.error("E-mail se nepodařilo odeslat:", (e as Error).message);
    return false;
  } finally {
    t.close();
  }
}

/**
 * Hned odešle instruktorům a správcům čerstvá oznámení k individuálním lekcím.
 * Starší nevyřízené e-maily ve frontě záměrně nechává být.
 */
export async function flushPrivateLessonEmails(): Promise<void> {
  if (!emailConfigured()) return;
  const admin = createSupabaseAdmin();
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  const { data, error } = await admin.from("email_outbox")
    .select("id, to_email, subject, body, attempts, notifications!inner(type)")
    .eq("status", "pending").eq("attempts", 0).gte("created_at", since).like("notifications.type", "private_%").limit(100);
  if (error) { console.error("Fronta e-mailů:", error.message); return; }
  const site = siteUrl();
  const t = transport();
  try {
    await Promise.all((data ?? []).map(async (m) => {
      // zabrat řádek, aby ho souběžný požadavek neposlal podruhé
      const { data: claimed } = await admin.from("email_outbox").update({ attempts: 1 }).eq("id", m.id).eq("attempts", 0).eq("status", "pending").select("id");
      if (!claimed?.length) return;
      try {
        await t.sendMail({
          from: { name: "Instructor Hub", address: process.env.GMAIL_USER! }, to: m.to_email, subject: m.subject,
          text: `${String(m.body).replace(/(^|\n)(\/\S*)$/, (_: string, pre: string, path: string) => `${pre}${site}${path}`)}\n\n—\nInstructor Hub · Kluziště Praha\nE-maily vypneš v profilu: ${site}/profil`,
        });
        await admin.from("email_outbox").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", m.id);
      } catch (e) {
        await admin.from("email_outbox").update({ status: "failed", last_error: (e as Error).message.slice(0, 500) }).eq("id", m.id);
      }
    }));
  } finally {
    t.close();
  }
}
