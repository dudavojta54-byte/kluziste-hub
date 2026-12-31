"use client";

import { useQueryClient } from "@tanstack/react-query";
import { MailPlus, Plus, WandSparkles, X } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createRequest } from "@/app/(app)/individualni/actions";
import { Field, NativeSelect, Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { pragueToIso, todayPrague } from "@/lib/dates";
import { parseInquiry } from "@/lib/parse-inquiry";
import { personsLabel, PRIVATE_PRICES } from "@/lib/private-lessons";
import { useLocations } from "@/lib/queries";

export interface Slot { date: string; time: string }

/** Editor termínů: datum + začátek */
export function SlotEditor({ value, onChange, max = 8 }: { value: Slot[]; onChange: (v: Slot[]) => void; max?: number }) {
  const set = (i: number, patch: Partial<Slot>) => onChange(value.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <div className="space-y-2">
      {value.map((s, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input type="date" min={todayPrague()} value={s.date} onChange={(e) => set(i, { date: e.target.value })} aria-label="Datum" />
          <Input type="time" step={300} value={s.time} onChange={(e) => set(i, { time: e.target.value })} aria-label="Začátek" className="w-32" />
          <Button variant="ghost" size="icon-sm" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label="Odebrat termín"><X /></Button>
        </div>
      ))}
      {value.length < max && (
        <Button variant="outline" size="sm" onClick={() => onChange([...value, { date: value.at(-1)?.date ?? "", time: "" }])}><Plus /> Přidat termín</Button>
      )}
    </div>
  );
}

const EMPTY = { name: "", email: "", phone: "", persons: 1, price: String(PRIVATE_PRICES[1]), duration: "60", location: "", timeNote: "", note: "", times: [] as Slot[] };

export function NewRequestDialog() {
  const qc = useQueryClient();
  const locations = useLocations();
  const active = (locations.data ?? []).filter((l) => l.is_active);
  const [open, setOpen] = useState(false);
  const [mail, setMail] = useState("");
  const [f, setF] = useState(EMPTY);
  const [busy, start] = useTransition();

  const read = (text: string) => {
    const p = parseInquiry(text, { today: todayPrague(), locations: active, ownEmails: ["treneri.brusleni@gmail.com"] });
    setF((x) => ({ ...x, name: p.name, email: p.email, phone: p.phone, persons: p.persons, price: String(PRIVATE_PRICES[p.persons] ?? ""), location: p.locationId, times: p.times }));
  };
  const incomplete = f.times.some((t) => !t.date || !t.time);
  const price = Number(f.price.replace(/\s/g, "").replace(",", "."));
  const valid = f.name.trim().length >= 2 && (f.email.trim() || f.phone.trim()) && f.location && !incomplete && price >= 0;

  const save = () => start(async () => {
    const r = await createRequest({
      client_name: f.name, client_email: f.email, client_phone: f.phone, persons: f.persons, price, duration_minutes: Number(f.duration),
      location_id: f.location, time_note: f.timeNote, note: f.note, original_text: mail, times: f.times.map((t) => pragueToIso(t.date, t.time)),
    });
    if (!r.ok) { toast.error(r.error); return; }
    toast.success(r.message);
    qc.invalidateQueries({ queryKey: ["private_requests"] });
    setOpen(false); setF(EMPTY); setMail("");
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}><MailPlus /> Nová poptávka</Button>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>Nová poptávka z e-mailu</DialogTitle></DialogHeader>
        <Field label="Text e-mailu" hint="Vložte celý e-mail. Údaje se předvyplní, zkontrolujte je. Text vidí jen správci a koordinátoři.">
          <Textarea rows={5} className="max-h-48" value={mail} onChange={(e) => setMail(e.target.value)}
            onPaste={(e) => { if (!mail.trim()) read(e.clipboardData.getData("text")); }} placeholder="Sem vložte zkopírovaný e-mail…" />
        </Field>
        <Button variant="outline" size="sm" className="w-fit" disabled={!mail.trim()} onClick={() => read(mail)}><WandSparkles /> Načíst údaje z textu</Button>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Jméno klienta"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Kluziště">
            <NativeSelect value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })}>
              <option value="">Vyberte…</option>
              {active.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="E-mail" hint={f.email.trim() ? undefined : "Bez e-mailu pošlete klientovi odkaz sami."}><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Telefon"><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Počet osob">
            <NativeSelect value={f.persons} onChange={(e) => { const n = Number(e.target.value); setF({ ...f, persons: n, price: String(PRIVATE_PRICES[n]) }); }}>
              {[1, 2, 3].map((n) => <option key={n} value={n}>{personsLabel(n)}</option>)}
            </NativeSelect>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Cena (Kč)"><Input inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
            <Field label="Délka">
              <NativeSelect value={f.duration} onChange={(e) => setF({ ...f, duration: e.target.value })}>
                {[30, 45, 60, 90, 120].map((n) => <option key={n} value={n}>{n} min</option>)}
              </NativeSelect>
            </Field>
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="text-sm font-medium">Kdy se to klientovi hodí</div>
          <SlotEditor value={f.times} onChange={(times) => setF({ ...f, times })} />
          {incomplete && <p className="text-xs text-destructive">Doplňte u každého termínu datum i čas, nebo ho odeberte.</p>}
        </div>
        <Field label="Čas slovy (nepovinné)"><Input value={f.timeNote} onChange={(e) => setF({ ...f, timeNote: e.target.value })} placeholder="např. všední dny po 16:00" /></Field>
        <Field label="Poznámka pro instruktory (nepovinné)" hint="Uvidí ji všichni instruktoři. Nepište sem kontakt na klienta.">
          <Textarea rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="např. dítě 6 let, úplný začátečník" />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Zrušit</Button>
          <Button disabled={!valid || busy} onClick={save}>{busy ? <Spinner /> : <Plus />} Uložit a dát vědět instruktorům</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
