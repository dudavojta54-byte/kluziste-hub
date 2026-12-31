"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { confirmTime, declineTimes } from "./actions";

export function BookingForm({ token, times }: { token: string; times: { id: string; label: string; available: boolean }[] }) {
  const router = useRouter();
  const free = times.filter((t) => t.available);
  const [picked, setPicked] = useState(free.length === 1 ? free[0].id : "");
  const [other, setOther] = useState(free.length === 0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const send = (fn: () => ReturnType<typeof confirmTime>) => start(async () => {
    setError("");
    const r = await fn().catch(() => ({ ok: false as const, error: "Spojení se nezdařilo. Zkuste to prosím znovu." }));
    if (!r.ok) setError(r.error);
    router.refresh();
  });
  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="mb-2 font-semibold">{times.length > 1 ? "Nabízené termíny" : "Navržený termín"}</legend>
        {times.map((t) => (
          <label key={t.id} className={`flex items-center gap-3 rounded-xl border p-4 ${!t.available ? "opacity-55" : picked === t.id ? "border-primary bg-primary/8" : "cursor-pointer hover:bg-muted"}`}>
            <input type="radio" name="termin" className="size-4 accent-primary" disabled={!t.available || busy} checked={picked === t.id} onChange={() => setPicked(t.id)} />
            <span className="font-medium first-letter:uppercase">{t.label}</span>
            {!t.available && <span className="ml-auto text-sm">už není volný</span>}
          </label>
        ))}
      </fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!other ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button size="lg" disabled={!picked || busy} onClick={() => send(() => confirmTime(token, picked))}>{busy && <Spinner />} Potvrdit termín</Button>
          <Button size="lg" variant="ghost" disabled={busy} onClick={() => setOther(true)}>Žádný se mi nehodí</Button>
        </div>
      ) : (
        <div className="space-y-2">
          <label htmlFor="zprava" className="text-sm font-medium">Kdy se vám to hodí?</label>
          <Textarea id="zprava" rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="např. všední dny po 16:00 nebo v sobotu dopoledne" />
          <div className="flex gap-2">
            <Button disabled={busy || !message.trim()} onClick={() => send(() => declineTimes(token, message))}>{busy && <Spinner />} Odeslat</Button>
            {free.length > 0 && <Button variant="ghost" disabled={busy} onClick={() => setOther(false)}>Zpět k termínům</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
