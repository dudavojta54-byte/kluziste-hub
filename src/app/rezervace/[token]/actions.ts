"use server";

import { after } from "next/server";
import { flushPrivateLessonEmails, sendEmail, siteUrl } from "@/lib/email";
import { confirmedMessage, type ClientView } from "@/lib/private-lessons";
import { createSupabaseAdmin } from "@/lib/supabase/admin";

type Result = { ok: true } | { ok: false; error: string };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Hlášky z databáze určené klientovi pustíme ven, technické chyby ne. */
function publicError(e: { message: string; code?: string }): Result {
  if (e.code === "P0001") return { ok: false, error: e.message };
  console.error("Rezervace:", e.message);
  return { ok: false, error: "Něco se nepovedlo. Zkuste to prosím znovu, nebo odpovězte na náš e-mail." };
}

export async function confirmTime(token: string, timeId: string): Promise<Result> {
  if (!UUID.test(token) || !UUID.test(timeId)) return { ok: false, error: "Odkaz není platný." };
  const admin = createSupabaseAdmin();
  const { data: before } = await admin.from("private_requests").select("status, client_email").eq("token", token).maybeSingle();
  const { error } = await admin.rpc("client_confirm_time", { p_token: token, p_time: timeId });
  if (error) return publicError(error);
  if (before?.status === "offered") after(async () => {
    await flushPrivateLessonEmails();
    if (!before.client_email) return;
    const { data } = await admin.rpc("client_request_view", { p_token: token });
    if (data) await sendEmail({ to: before.client_email, ...confirmedMessage(data as ClientView, `${siteUrl()}/rezervace/${token}`) });
  });
  return { ok: true };
}

export async function declineTimes(token: string, message: string): Promise<Result> {
  if (!UUID.test(token) || typeof message !== "string") return { ok: false, error: "Odkaz není platný." };
  const { error } = await createSupabaseAdmin().rpc("client_decline_times", { p_token: token, p_message: message.slice(0, 1000) });
  if (error) return publicError(error);
  after(flushPrivateLessonEmails);
  return { ok: true };
}
