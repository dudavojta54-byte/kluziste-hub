"use server";

import { after } from "next/server";
import { assertRole, isStaff } from "@/lib/auth";
import { emailConfigured, flushPrivateLessonEmails, sendEmail, siteUrl } from "@/lib/email";
import { confirmedMessage, offerMessage, type ClientView } from "@/lib/private-lessons";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { createSupabaseServer } from "@/lib/supabase/server";

type Result = { ok: true; message: string } | { ok: false; error: string };

/** Oprávnění vynucuje databázová funkce volaná v kontextu přihlášeného uživatele. */
async function call(fn: string, args: Record<string, unknown>): Promise<void> {
  await assertRole("admin", "coordinator", "instructor");
  const { error } = await (await createSupabaseServer()).rpc(fn, args);
  if (error) throw new Error(error.message);
  after(flushPrivateLessonEmails);
}

const fail = (e: unknown): Result => ({ ok: false, error: e instanceof Error ? e.message : "Akce se nezdařila." });

async function clientMessage(id: string) {
  const admin = createSupabaseAdmin();
  const { data: r } = await admin.from("private_requests").select("token, client_email, status").eq("id", id).single();
  if (!r) throw new Error("Poptávka neexistuje.");
  const { data: view, error } = await admin.rpc("client_request_view", { p_token: r.token });
  if (error) throw new Error(error.message);
  const v = view as ClientView;
  if (v.status !== "offered" && v.status !== "confirmed") throw new Error("Klientovi zatím není co poslat.");
  const link = `${siteUrl()}/rezervace/${r.token}`;
  return { email: r.client_email as string | null, message: v.status === "offered" ? offerMessage(v, link) : confirmedMessage(v, link) };
}

async function emailClient(id: string): Promise<"sent" | "no_email" | "failed"> {
  const { email, message } = await clientMessage(id);
  if (!email) return "no_email";
  if (!(await sendEmail({ to: email, ...message }))) return "failed";
  await createSupabaseAdmin().from("private_requests").update({ client_emailed_at: new Date().toISOString() }).eq("id", id);
  return "sent";
}

export async function createRequest(input: Record<string, unknown>): Promise<Result> {
  try {
    await call("create_private_request", { p: input });
    return { ok: true, message: "Poptávka uložena. Instruktoři dostali oznámení." };
  } catch (e) { return fail(e); }
}

export async function offerTimes(id: string, times: string[], note: string): Promise<Result> {
  try {
    await call("offer_private_times", { p_request: id, p_times: times, p_note: note || null });
  } catch (e) { return fail(e); }
  // nabídka už je uložená – případná chyba e-mailu ji nesmí zneplatnit
  const sent = await emailClient(id).catch((e) => { console.error("E-mail klientovi:", (e as Error).message); return "failed" as const; });
  return { ok: true, message: sent === "sent"
    ? "Nabídka odeslána klientovi. Jakmile termín potvrdí, dáme ti vědět."
    : "Nabídka uložena. Odkaz klientovi pošle správce." };
}

export async function releaseRequest(id: string): Promise<Result> {
  try { await call("release_private_request", { p_request: id }); return { ok: true, message: "Poptávka je znovu volná." }; }
  catch (e) { return fail(e); }
}

export async function cancelRequest(id: string): Promise<Result> {
  try { await call("cancel_private_request", { p_request: id }); return { ok: true, message: "Poptávka zrušena." }; }
  catch (e) { return fail(e); }
}

/** Znovu poslat e-mail klientovi (správce, koordinátor) */
export async function resendToClient(id: string): Promise<Result> {
  try {
    await assertRole("admin", "coordinator");
    if (!emailConfigured()) return { ok: false, error: "Společný e-mail zatím není nastavený. Zkopírujte zprávu a pošlete ji ručně." };
    const r = await emailClient(id);
    if (r === "no_email") return { ok: false, error: "Klient nemá vyplněný e-mail." };
    return r === "sent" ? { ok: true, message: "E-mail klientovi odeslán." } : { ok: false, error: "E-mail se nepodařilo odeslat. Zkopírujte zprávu a pošlete ji ručně." };
  } catch (e) { return fail(e); }
}

/** Text zprávy s odkazem ke zkopírování (správce, koordinátor) */
export async function messageForClient(id: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  try {
    const me = await assertRole("admin", "coordinator");
    if (!isStaff(me)) throw new Error("K této akci nemáte oprávnění.");
    return { ok: true, text: (await clientMessage(id)).message.text };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Akce se nezdařila." }; }
}
