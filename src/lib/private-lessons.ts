import { fmtDayLong, fmtMoney, fmtTime } from "./format";

export interface ClientView {
  status: "new" | "offered" | "confirmed" | "cancelled";
  client_name: string;
  persons: number;
  price: number;
  duration_minutes: number;
  location: string;
  address: string | null;
  offer_note: string | null;
  starts_at: string | null;
  ends_at: string | null;
  trainer: { name: string; avatar_url: string | null; bio: string | null; title: string | null } | null;
  times: { id: string; starts_at: string; available: boolean }[];
}

/** Ceník soukromých lekcí podle počtu osob (nakluziste.cz/kurzy) */
export const PRIVATE_PRICES: Record<number, number> = { 1: 950, 2: 1450, 3: 1900 };

export const personsLabel = (n: number) => `${n} ${n === 1 ? "osoba" : n < 5 ? "osoby" : "osob"}`;
export const slotLabel = (iso: string) => `${fmtDayLong(iso)} v ${fmtTime(iso)}`;

const facts = (v: ClientView) => [
  `Kde: ${v.location}${v.address ? `, ${v.address}` : ""}`,
  `Délka: ${v.duration_minutes} minut`,
  `Počet osob: ${v.persons}`,
  ...(v.price > 0 ? [`Cena: ${fmtMoney(v.price)}`] : []),
];

export function offerMessage(v: ClientView, link: string) {
  const one = v.times.length === 1;
  return {
    subject: `Lekce bruslení: ${one ? "potvrďte prosím termín" : "vyberte si termín"}`,
    text: [
      "Dobrý den,", "",
      `našli jsme pro vás trenéra bruslení. Bude to ${v.trainer?.name ?? "náš trenér"}.`, "",
      one ? "Navržený termín:" : "Termíny, ze kterých si můžete vybrat:",
      ...v.times.map((t) => `• ${slotLabel(t.starts_at)}`), "",
      ...facts(v), "",
      ...(v.offer_note ? [`Vzkaz od trenéra: ${v.offer_note}`, ""] : []),
      `${one ? "Termín potvrdíte" : "Termín vyberete"} tady:`, link, "",
      "Pokud se vám žádný termín nehodí, napište nám to na stejné stránce. Lekce platí až po potvrzení.", "",
      "Kluziště Praha – trenéři bruslení",
    ].join("\n"),
  };
}

export function confirmedMessage(v: ClientView, link: string) {
  return {
    subject: `Lekce bruslení potvrzena: ${v.starts_at ? slotLabel(v.starts_at) : ""}`,
    text: [
      "Dobrý den,", "", "vaše lekce bruslení je potvrzená.", "",
      `Kdy: ${v.starts_at ? slotLabel(v.starts_at) : ""}`, `Trenér: ${v.trainer?.name ?? ""}`, ...facts(v), "",
      "Vezměte si prosím rukavice a helmu.", "",
      `Všechny informace: ${link}`, "", "Pokud potřebujete termín změnit, odpovězte na tento e-mail.", "",
      "Kluziště Praha – trenéři bruslení",
    ].join("\n"),
  };
}
