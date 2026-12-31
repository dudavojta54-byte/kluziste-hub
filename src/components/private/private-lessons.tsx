"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, Copy, Hand, Mail, MapPin, Phone, RotateCcw, Send, Snowflake, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { cancelRequest, messageForClient, offerTimes, releaseRequest, resendToClient } from "@/app/(app)/individualni/actions";
import { EmptyState, Field, LoadingList, PageHeader, SectionTitle, Spinner, ToneBadge } from "@/components/common";
import { NewRequestDialog, SlotEditor, type Slot } from "@/components/private/request-form";
import { useUser } from "@/components/providers";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { pragueToIso } from "@/lib/dates";
import { fmtDateShort, fmtDayLong, fmtMoney, fmtTime, fmtTimeRange, relativeTime } from "@/lib/format";
import { personsLabel, slotLabel } from "@/lib/private-lessons";
import { usePrivateRequests } from "@/lib/queries";
import type { PrivateRequest } from "@/lib/types";

type ActionResult = { ok: true; message: string } | { ok: false; error: string };

function useAction() {
  const qc = useQueryClient();
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<ActionResult>, done?: () => void) => start(async () => {
    const r = await fn().catch((): ActionResult => ({ ok: false, error: "Spojení se nezdařilo. Zkuste to znovu." }));
    for (const k of [["private_requests"], ["occurrences"], ["dashboard"]]) qc.invalidateQueries({ queryKey: k });
    if (r.ok) { toast.success(r.message); done?.(); } else toast.error(r.error);
  });
  return { busy, run };
}

export function PrivateLessons({ emailReady }: { emailReady: boolean }) {
  const user = useUser();
  const q = usePrivateRequests();
  const [now] = useState(() => Date.now());
  const all = q.data ?? [];
  const free = all.filter((r) => r.status === "new");
  const waiting = all.filter((r) => r.status === "offered");
  const isPast = (r: PrivateRequest) => r.status === "confirmed" && r.occurrence_status !== "cancelled" && !!r.ends_at && Date.parse(r.ends_at) < now;
  const confirmed = all.filter((r) => r.status === "confirmed" && !isPast(r)).sort((a, b) => (a.starts_at ?? "").localeCompare(b.starts_at ?? ""));
  const past = all.filter((r) => r.status === "cancelled" || isPast(r));

  return (
    <div className="space-y-7">
      <PageHeader title="Individuální lekce"
        description={user.isStaff ? "Vložte poptávku z e-mailu, instruktor nabídne termín a klient ho potvrdí přes odkaz."
          : "Vezmi si poptávku a nabídni časy, které ti vyhovují. Jakmile klient jeden potvrdí, lekce se ti sama zapíše do rozvrhu."}
        actions={user.isStaff && <NewRequestDialog />} />
      {user.isStaff && !emailReady && (
        <Alert><Mail className="size-4" /><AlertDescription>Společný e-mail zatím není nastavený. Klientům posílejte zprávu ručně přes tlačítko „Kopírovat zprávu“.</AlertDescription></Alert>
      )}
      {q.isLoading ? <LoadingList /> : q.error ? <p className="text-sm text-destructive">{q.error.message}</p> : (
        <>
          <Group title="Volné poptávky" list={free} empty="Teď tu žádná volná poptávka není" />
          {waiting.length > 0 && <Group title="Čeká na potvrzení klientem" list={waiting} />}
          {confirmed.length > 0 && <Group title="Potvrzené lekce" list={confirmed} />}
          {past.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-muted-foreground">Proběhlé a zrušené ({past.length})</summary>
              <div className="mt-3"><Group list={past} /></div>
            </details>
          )}
        </>
      )}
    </div>
  );
}

function Group({ title, list, empty }: { title?: string; list: PrivateRequest[]; empty?: string }) {
  return (
    <section>
      {title && <SectionTitle>{title}{list.length > 0 && <span className="text-muted-foreground"> ({list.length})</span>}</SectionTitle>}
      {list.length === 0 ? <EmptyState icon={Snowflake} title={empty ?? ""} /> : (
        <div className="grid gap-3 lg:grid-cols-2">{list.map((r) => <RequestCard key={r.id} r={r} />)}</div>
      )}
    </section>
  );
}

function RequestCard({ r }: { r: PrivateRequest }) {
  const user = useUser();
  const { busy, run } = useAction();
  const occCancelled = r.status === "confirmed" && r.occurrence_status !== "scheduled" && r.occurrence_status !== "completed";
  const noTrainer = r.status === "confirmed" && !occCancelled && !r.instructor_id;
  const [now] = useState(() => Date.now());
  const started = r.status === "confirmed" && !occCancelled && !!r.starts_at && Date.parse(r.starts_at) <= now;
  const canRelease = !started && (user.isStaff ? r.status === "offered" || r.status === "confirmed" : r.status === "offered" && r.is_mine);

  const copy = async () => {
    const m = await messageForClient(r.id);
    if (!m.ok) { toast.error(m.error); return; }
    try { await navigator.clipboard.writeText(m.text); toast.success("Zpráva s odkazem zkopírována. Vložte ji do e-mailu nebo SMS."); }
    catch { prompt("Zkopírujte zprávu:", m.text); }
  };

  return (
    <Card className="gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold">{r.client_name ?? `Lekce pro ${r.persons === 1 ? "1 osobu" : personsLabel(r.persons)}`}</div>
          <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{r.location}</span>
            <span>· {personsLabel(r.persons)} · {r.duration_minutes} min · {fmtMoney(r.price)}</span>
          </div>
        </div>
        {r.status === "new" && <span className="text-xs text-muted-foreground">{relativeTime(r.created_at)}</span>}
        {r.status === "offered" && <ToneBadge tone="warning">Čeká na klienta</ToneBadge>}
        {r.status === "cancelled" && <ToneBadge tone="muted">Zrušeno</ToneBadge>}
        {occCancelled && <ToneBadge tone="destructive">Lekce zrušena</ToneBadge>}
        {noTrainer && <ToneBadge tone="destructive">Bez trenéra</ToneBadge>}
        {r.status === "confirmed" && !occCancelled && !noTrainer && <ToneBadge tone="success">Potvrzeno</ToneBadge>}
      </div>

      {r.status === "confirmed" && r.starts_at && r.ends_at && (
        <div className="text-sm font-medium first-letter:uppercase">{fmtDayLong(r.starts_at)}, {fmtTimeRange(r.starts_at, r.ends_at)}</div>
      )}
      {r.instructor_name && <div className="text-sm text-muted-foreground">Trenér: <span className="text-foreground">{r.instructor_name}</span></div>}
      {(r.client_phone || r.client_email) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {r.client_phone && <a href={`tel:${r.client_phone.replace(/\s/g, "")}`} className="inline-flex items-center gap-1.5 text-primary hover:underline"><Phone className="size-3.5" />{r.client_phone}</a>}
          {r.client_email && <a href={`mailto:${r.client_email}`} className="inline-flex min-w-0 items-center gap-1.5 break-all text-primary hover:underline"><Mail className="size-3.5 shrink-0" />{r.client_email}</a>}
        </div>
      )}
      {r.status === "new" && (r.client_times.length > 0 || r.time_note) && (
        <div className="text-sm">
          <div className="mb-1 text-xs text-muted-foreground">Klientovi se hodí</div>
          <div className="flex flex-wrap gap-1.5">
            {r.client_times.map((t) => <ToneBadge key={t.id} tone={user.isInstructor && t.busy ? "muted" : "info"} className={user.isInstructor && t.busy ? "line-through" : ""}>{fmtDateShort(t.starts_at)} {fmtTime(t.starts_at)}</ToneBadge>)}
          </div>
          {r.time_note && <div className="mt-1">{r.time_note}</div>}
        </div>
      )}
      {r.status === "offered" && (
        <div className="text-sm"><div className="mb-1 text-xs text-muted-foreground">Nabídnuté termíny</div>
          <div className="flex flex-wrap gap-1.5">{r.offered_times.map((t) => <ToneBadge key={t.id} tone="info">{fmtDateShort(t.starts_at)} {fmtTime(t.starts_at)}</ToneBadge>)}</div></div>
      )}
      {r.note && <p className="whitespace-pre-line text-sm text-muted-foreground">{r.note}</p>}
      {r.client_message && <p className="rounded-lg border border-warning/40 bg-warning/8 p-2 text-sm">Předchozí termín se nehodil. Klient napsal: „{r.client_message}“</p>}
      {user.isStaff && r.original_text && (
        <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Původní e-mail</summary><p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-line rounded-lg bg-muted p-3 text-xs">{r.original_text}</p></details>
      )}
      {user.isStaff && r.status === "offered" && (
        <p className="text-xs text-muted-foreground">{r.client_emailed_at ? `E-mail klientovi odeslán ${relativeTime(r.client_emailed_at)}.` : "E-mail klientovi neodešel. Pošlete mu zprávu ručně."}</p>
      )}

      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        {r.status === "new" && user.isInstructor && <OfferDialog r={r} />}
        {r.status === "confirmed" && r.occurrence_id && <Button size="sm" variant="outline" render={<Link href={`/lekce/${r.occurrence_id}`} />}><CalendarCheck /> Detail lekce</Button>}
        {user.isStaff && (r.status === "offered" || (r.status === "confirmed" && !occCancelled && !started)) && (
          <>
            <Button size="sm" variant="outline" onClick={copy}><Copy /> Kopírovat zprávu</Button>
            {r.client_email && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => resendToClient(r.id))}><Send /> Poslat e-mail</Button>}
          </>
        )}
        {canRelease && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm(
            r.status === "confirmed" ? "Zrušit tuto lekci v rozvrhu a hledat nového trenéra? Klientovi dejte vědět sami."
              : user.isStaff ? "Vrátit poptávku mezi volné? Odkaz pro klienta přestane platit, dokud někdo nenabídne nový termín."
              : "Vzít nabídku zpět? Poptávku si pak může vzít někdo jiný.") && run(() => releaseRequest(r.id))}>
            <RotateCcw /> {r.status === "confirmed" ? "Najít nového trenéra" : user.isStaff ? "Vrátit mezi volné" : "Vzít nabídku zpět"}
          </Button>
        )}
        {user.isStaff && r.status !== "cancelled" && !started && (
          <Button size="sm" variant="ghost" className="text-destructive" disabled={busy}
            onClick={() => confirm("Zrušit poptávku? Pokud už je lekce v rozvrhu, zruší se také. Klientovi dejte vědět sami.") && run(() => cancelRequest(r.id))}><X /> Zrušit</Button>
        )}
      </div>
    </Card>
  );
}

function OfferDialog({ r }: { r: PrivateRequest }) {
  const { busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [own, setOwn] = useState<Slot[]>([]);
  const [note, setNote] = useState("");
  const times = [...new Set([...picked, ...own.filter((s) => s.date && s.time).map((s) => pragueToIso(s.date, s.time))])];
  const incomplete = own.some((s) => !s.date || !s.time);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" onClick={() => { setPicked([]); setOwn(r.client_times.length ? [] : [{ date: "", time: "" }]); setOpen(true); }}><Hand /> Vzít si lekci</Button>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader><DialogTitle>Kdy můžeš učit?</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">Vyber 1 až 5 termínů. Klient si jeden potvrdí a do té doby si je drž volné. Lekce trvá {r.duration_minutes} minut, {r.location}.</p>
        {r.client_times.length > 0 && (
          <div className="space-y-2">
            <div className="text-sm font-medium">Termíny od klienta</div>
            {r.client_times.map((t) => (
              <label key={t.id} className={`flex items-center gap-3 rounded-lg border p-3 text-sm ${t.busy ? "opacity-55" : "cursor-pointer hover:bg-muted"}`}>
                <input type="checkbox" className="size-4 accent-primary" disabled={t.busy} checked={picked.includes(t.starts_at)}
                  onChange={(e) => setPicked(e.target.checked ? [...picked, t.starts_at] : picked.filter((x) => x !== t.starts_at))} />
                <span className="first-letter:uppercase">{slotLabel(t.starts_at)}</span>
                {t.busy && <span className="ml-auto text-xs">máš jinou lekci</span>}
              </label>
            ))}
          </div>
        )}
        {r.time_note && <p className="text-sm">Klient píše: {r.time_note}</p>}
        <div className="space-y-1.5"><div className="text-sm font-medium">Vlastní termíny</div><SlotEditor value={own} onChange={setOwn} max={5} /></div>
        <Field label="Vzkaz klientovi (nepovinné)"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="např. Sejdeme se u půjčovny bruslí." /></Field>
        <p className="text-xs text-muted-foreground">Klient uvidí tvoje jméno, fotku a text z profilu. Tvůj telefon ne.</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Zrušit</Button>
          <Button disabled={busy || incomplete || times.length < 1 || times.length > 5} onClick={() => run(() => offerTimes(r.id, times, note), () => setOpen(false))}>
            {busy ? <Spinner /> : <Send />} Nabídnout klientovi
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Upozornění na přehledu */
export function PrivateRequestsHint() {
  const user = useUser();
  const q = usePrivateRequests();
  const n = (q.data ?? []).filter((r) => r.status === "new").length;
  if (!n) return null;
  return (
    <Card className="flex-row flex-wrap items-center gap-3 border-primary/40 bg-primary/5 p-4">
      <UserPlus className="size-5 text-primary" />
      <div className="min-w-0 flex-1 text-sm"><b>Volné individuální lekce: {n}</b><div className="text-muted-foreground">{user.isStaff ? "Čekají, až si je vezme některý instruktor." : "Kdo si lekci vezme první, ten ji učí."}</div></div>
      <Button size="sm" render={<Link href="/individualni" />}>Zobrazit</Button>
    </Card>
  );
}
