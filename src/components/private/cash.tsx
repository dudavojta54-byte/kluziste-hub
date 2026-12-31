"use client";

import { Banknote, Mail, Phone, Trash2, User } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Field, NativeSelect, SectionTitle, Spinner } from "@/components/common";
import { useUser } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PAYMENT_METHOD } from "@/lib/constants";
import { todayPrague } from "@/lib/dates";
import { fmtDate, fmtMoney, fmtMonth, fullName } from "@/lib/format";
import { personsLabel } from "@/lib/private-lessons";
import { isPaidByClient, useCashEntries, useLessonClient, useLessonPayments, useProfilesById, useRpc } from "@/lib/queries";
import type { OccurrenceFull, PaymentMethod, Statement } from "@/lib/types";

export const parseAmount = (s: string) => Number(s.replace(/\s/g, "").replace(",", "."));
export interface PaymentValue { method: PaymentMethod | ""; amount: string }
export const paymentValid = (p: PaymentValue) => p.method === "unpaid" || (p.method !== "" && parseAmount(p.amount) > 0);

export function PaymentFields({ value, onChange }: { value: PaymentValue; onChange: (v: PaymentValue) => void }) {
  return (
    <>
      <Field label="Platba od klienta">
        <NativeSelect value={value.method} onChange={(e) => onChange({ ...value, method: e.target.value as PaymentMethod | "" })} className="sm:w-44">
          <option value="">Vyberte…</option>
          {Object.entries(PAYMENT_METHOD).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </NativeSelect>
      </Field>
      {value.method !== "" && value.method !== "unpaid" && (
        <Field label="Částka (Kč)"><Input inputMode="decimal" value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value })} className="sm:w-28" /></Field>
      )}
    </>
  );
}

/** Kontakt na klienta v detailu lekce – vidí přiřazený instruktor a správci */
export function ClientCard({ o, canSee }: { o: OccurrenceFull; canSee: boolean }) {
  const q = useLessonClient(o.id, canSee && o.lesson_type.code === "individual");
  const c = q.data;
  if (!c) return null;
  return (
    <Card className="gap-2 p-4 sm:p-5">
      <SectionTitle><span className="flex items-center gap-2"><User className="size-5 text-primary" /> Klient</span></SectionTitle>
      <div className="font-medium">{c.name}</div>
      {c.phone && <a href={`tel:${c.phone.replace(/\s/g, "")}`} className="flex items-center gap-2 text-primary hover:underline"><Phone className="size-4" />{c.phone}</a>}
      {c.email && <a href={`mailto:${c.email}`} className="flex items-center gap-2 break-all text-sm text-primary hover:underline"><Mail className="size-4 shrink-0" />{c.email}</a>}
      <p className="text-sm text-muted-foreground">{personsLabel(c.persons)} · cena {fmtMoney(c.price)}</p>
    </Card>
  );
}

/** Správce: platba u individuální lekce, včetně opravy po schválení */
export function AdminPayments({ o }: { o: OccurrenceFull }) {
  const { map } = useProfilesById();
  const paid = isPaidByClient(o.lesson_type.code);
  const payments = useLessonPayments([o.id], paid);
  const client = useLessonClient(o.id, paid);
  const assigned = o.assignments.filter((a) => a.status === "active");
  if (!paid || payments.isLoading || client.isLoading || assigned.length === 0) return null;
  return (
    <Card className="gap-3 p-4 sm:p-6">
      <SectionTitle><span className="flex items-center gap-2"><Banknote className="size-5 text-primary" /> Platba od klienta</span></SectionTitle>
      {assigned.map((a) => {
        const p = payments.data?.find((x) => x.user_id === a.user_id);
        return <AdminPaymentRow key={`${a.id}-${p?.method}-${p?.amount}`} o={o} userId={a.user_id} name={fullName(map.get(a.user_id))}
          initial={{ method: p?.method ?? "", amount: String(p?.amount ? Number(p.amount) : client.data?.price ?? "") }} saved={!!p} />;
      })}
    </Card>
  );
}

function AdminPaymentRow({ o, userId, name, initial, saved }: { o: OccurrenceFull; userId: string; name: string; initial: PaymentValue; saved: boolean }) {
  const [v, setV] = useState(initial);
  const save = useRpc<{ p_occurrence: string; p_method: string; p_amount: number; p_user: string }>("record_lesson_payment", { success: "Platba uložena." });
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
      <div className="min-w-40 flex-1 self-center text-sm font-medium">{name}{!saved && <div className="text-xs font-normal text-warning">Platba zatím není zadaná</div>}</div>
      <PaymentFields value={v} onChange={setV} />
      <Button variant="outline" disabled={!paymentValid(v) || save.isPending}
        onClick={() => save.mutate({ p_occurrence: o.id, p_method: v.method, p_amount: v.method === "unpaid" ? 0 : parseAmount(v.amount), p_user: userId })}>
        {save.isPending && <Spinner />} Uložit
      </Button>
    </div>
  );
}

/** Hotovost a výplata ve výkazu instruktora */
export function CashSummary({ s }: { s: Statement }) {
  const user = useUser();
  const remove = useRpc<{ p_id: string }>("remove_cash_handover", { success: "Záznam smazán." });
  const entries = s.cash_entries ?? [];
  if (entries.length === 0) return null;
  const payout = Number(s.payout_amount ?? s.total_amount);
  return (
    <Card className="gap-4 p-4 sm:p-5">
      <SectionTitle><span className="flex items-center gap-2"><Banknote className="size-5 text-primary" /> Hotovost a výplata</span></SectionTitle>
      <div className="grid gap-5 md:grid-cols-2">
        <dl className="space-y-1.5 text-sm">
          <Line label="Odměna celkem" value={fmtMoney(s.total_amount)} />
          <Line label="Vybraná hotovost od klientů" value={`− ${fmtMoney(s.cash_collected)}`} />
          {Number(s.cash_handed) > 0 && <Line label="Hotovost předaná správci" value={`+ ${fmtMoney(s.cash_handed)}`} />}
          <div className="flex justify-between border-t pt-2 text-base font-semibold">
            <dt>{payout < 0 ? "Instruktor má předat" : "K výplatě"}</dt><dd className="tabular-nums">{fmtMoney(Math.abs(payout))}</dd>
          </div>
        </dl>
        <ul className="divide-y text-sm">
          {entries.map((e) => (
            <li key={e.id} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                {e.occurrence_id ? <Link href={`/lekce/${e.occurrence_id}`} className="font-medium hover:text-primary">{e.title}</Link> : <span className="font-medium">Předáno správci</span>}
                <div className="text-xs text-muted-foreground">{fmtDate(`${e.entry_date}T12:00:00Z`)}{e.method ? ` · ${PAYMENT_METHOD[e.method]}` : ""}{e.note ? ` · ${e.note}` : ""}</div>
              </div>
              <span className="tabular-nums">{e.method === "unpaid" ? "—" : fmtMoney(e.amount)}</span>
              {user.isAdmin && !s.closed && e.kind === "handover" && (
                <Button variant="ghost" size="icon-sm" aria-label="Smazat záznam" disabled={remove.isPending} onClick={() => confirm("Smazat záznam o předané hotovosti?") && remove.mutate({ p_id: e.id })}><Trash2 /></Button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className="tabular-nums">{value}</dd></div>;
}

export function HandoverDialog({ userId, name, period }: { userId: string; name: string; period: string }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ amount: "", date: todayPrague(), note: "" });
  const add = useRpc<{ p_user: string; p_amount: number; p_date: string; p_period: string; p_note: string | null }>("add_cash_handover", { success: "Předaná hotovost zapsána." });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="outline" onClick={() => setOpen(true)}><Banknote /> Předaná hotovost</Button>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{name} předává hotovost</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">Započítá se do výkazu za {fmtMonth(period).toLowerCase()}. O tuto částku se instruktorovi strhne méně. Zapište ji, než měsíc uzavřete.</p>
        <Field label="Částka (Kč)"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Datum předání"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Poznámka (nepovinné)"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Zrušit</Button>
          <Button disabled={!(parseAmount(f.amount) > 0) || !f.date || add.isPending}
            onClick={() => add.mutateAsync({ p_user: userId, p_amount: parseAmount(f.amount), p_date: f.date, p_period: period, p_note: f.note || null })
              .then(() => { setOpen(false); setF({ ...f, amount: "", note: "" }); }).catch(() => {})}>{add.isPending && <Spinner />} Zapsat</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Správce: kdo kolik vybral za měsíc */
export function CashOverview({ period, onSelect }: { period: string; onSelect: (id: string) => void }) {
  const { map } = useProfilesById();
  const q = useCashEntries(period);
  const rows = new Map<string, { cash: number; handed: number; unpaid: number }>();
  for (const e of q.data ?? []) {
    const r = rows.get(e.user_id) ?? { cash: 0, handed: 0, unpaid: 0 };
    if (e.kind === "handover") r.handed += Number(e.amount);
    else if (e.method === "cash") r.cash += Number(e.amount);
    else if (e.method === "unpaid") r.unpaid++;
    rows.set(e.user_id, r);
  }
  const list = [...rows].filter(([, r]) => r.cash || r.handed || r.unpaid);
  if (list.length === 0) return null;
  return (
    <Card className="gap-3 p-4 sm:p-5">
      <SectionTitle><span className="flex items-center gap-2"><Banknote className="size-5 text-primary" /> Hotovost vybraná instruktory</span></SectionTitle>
      <ul className="divide-y text-sm">
        {list.map(([id, r]) => (
          <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
            <button type="button" className="min-w-40 flex-1 text-left font-medium hover:text-primary" onClick={() => onSelect(id)}>{fullName(map.get(id))}</button>
            <span className="text-muted-foreground">vybráno {fmtMoney(r.cash)}{r.handed > 0 && `, předáno ${fmtMoney(r.handed)}`}{r.unpaid > 0 && `, nezaplacené lekce: ${r.unpaid}`}</span>
            <b className="tabular-nums">strhnout {fmtMoney(r.cash - r.handed)}</b>
          </li>
        ))}
      </ul>
    </Card>
  );
}
