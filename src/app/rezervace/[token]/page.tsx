import type { Metadata } from "next";
import { CalendarCheck, Clock, MapPin, Snowflake, Users, Wallet } from "lucide-react";
import { fmtMoney } from "@/lib/format";
import { personsLabel, slotLabel, type ClientView } from "@/lib/private-lessons";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { BookingForm } from "./booking-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "Lekce bruslení · Kluziště Praha" }, description: "Potvrzení termínu lekce bruslení", robots: { index: false, follow: false }, referrer: "no-referrer" };

async function load(token: string): Promise<ClientView | null> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)) return null;
  const { data, error } = await createSupabaseAdmin().rpc("client_request_view", { p_token: token });
  if (error) throw new Error(error.message);
  return data as ClientView | null;
}

export default async function BookingPage({ params }: PageProps<"/rezervace/[token]">) {
  const { token } = await params;
  const v = await load(token);
  return (
    <main className="mx-auto min-h-dvh max-w-lg px-4 py-8 sm:py-12">
      <div className="mb-6 flex items-center gap-2 text-sm font-semibold"><Snowflake className="size-5 text-primary" /> Kluziště Praha</div>
      {!v ? <Message title="Odkaz není platný" text="Zkontrolujte, že jste otevřeli celý odkaz z e-mailu. Kdyby to nepomohlo, odpovězte nám na e-mail." />
        : v.status === "cancelled" ? <Message title="Tato lekce je zrušená" text="Pokud máte o lekci dál zájem, odpovězte na náš e-mail a najdeme nový termín." />
        : v.status === "new" ? <Message title="Hledáme pro vás termín" text="Jakmile trenér nabídne nový termín, pošleme vám e-mail. Potvrdit ho půjde na této stránce." />
        : <Offer v={v} token={token} />}
    </main>
  );
}

function Message({ title, text }: { title: string; text: string }) {
  return <><h1 className="text-2xl font-bold">{title}</h1><p className="mt-2 text-muted-foreground">{text}</p></>;
}

function Offer({ v, token }: { v: ClientView; token: string }) {
  const done = v.status === "confirmed";
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">{done ? "Lekce je potvrzená" : v.times.length > 1 ? "Vyberte si termín lekce" : "Potvrďte termín lekce"}</h1>
        {!done && <p className="mt-1 text-muted-foreground">Lekce platí až po potvrzení.</p>}
      </div>
      {done && v.starts_at && (
        <div className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-4 font-semibold"><CalendarCheck className="size-5 shrink-0 text-success" /><span className="first-letter:uppercase">{slotLabel(v.starts_at)}</span></div>
      )}
      {v.trainer?.name && (
        <section className="flex gap-4 rounded-xl border bg-card p-4">
          {v.trainer.avatar_url
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={v.trainer.avatar_url} alt="" className="size-16 shrink-0 rounded-full object-cover" />
            : <div className="flex size-16 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xl font-semibold text-primary">{v.trainer.name.charAt(0)}</div>}
          <div className="min-w-0">
            <div className="text-xs text-muted-foreground">Váš trenér</div>
            <div className="text-lg font-semibold">{v.trainer.name}</div>
            {v.trainer.bio && <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{v.trainer.bio}</p>}
            {v.offer_note && <p className="mt-2 text-sm">„{v.offer_note}“</p>}
          </div>
        </section>
      )}
      <ul className="space-y-2 text-sm">
        <li className="flex gap-2.5"><MapPin className="size-4 shrink-0 text-primary" /><span>{v.location}{v.address ? `, ${v.address}` : ""}</span></li>
        <li className="flex gap-2.5"><Clock className="size-4 shrink-0 text-primary" />{v.duration_minutes} minut</li>
        <li className="flex gap-2.5"><Users className="size-4 shrink-0 text-primary" />{personsLabel(v.persons)}</li>
        {v.price > 0 && <li className="flex gap-2.5"><Wallet className="size-4 shrink-0 text-primary" />{fmtMoney(v.price)}</li>}
      </ul>
      {done ? (
        <p className="text-sm text-muted-foreground">Vezměte si rukavice a helmu. Pokud potřebujete termín změnit, odpovězte na náš e-mail.</p>
      ) : <BookingForm token={token} times={v.times.map((t) => ({ id: t.id, label: slotLabel(t.starts_at), available: t.available }))} />}
    </div>
  );
}
