import { describe, expect, test } from "vitest";
import { parseInquiry } from "@/lib/parse-inquiry";
import { confirmedMessage, offerMessage, type ClientView } from "@/lib/private-lessons";

const opts = { today: "2026-12-31", ownEmails: ["treneri.brusleni@gmail.com"], locations: [
  { id: "river", name: "River Rink" }, { id: "smichov", name: "Terasa Smíchov" }, { id: "metro", name: "Metropole na ledě" }, { id: "strizkov", name: "Kluziště Střížkov" }, { id: "most", name: "Ice Arena Černý Most" },
  { id: "letna", name: "Kluziště Letná" }, { id: "chodov", name: "Chodov na ledě" }] };

describe("rozpoznání poptávky z e-mailu", () => {
  test("přeposlaný e-mail s hlavičkou", () => {
    const r = parseInquiry(`---------- Forwarded message ---------
Od: Jana Nováková <jana.novakova@seznam.cz>
Datum: st 30. 12. 2026 v 21:14
Komu: <treneri.brusleni@gmail.com>

Dobrý den,
chtěla bych objednat lekci pro dvě děti (6 a 8 let) na Smíchově. Hodilo by se nám 15. 1. v 16:00 nebo v sobotu 16.1. od 10.
Děkuji, tel. +420 777 123 456`, opts);
    expect(r).toEqual({ name: "Jana Nováková", email: "jana.novakova@seznam.cz", phone: "777 123 456", persons: 2, locationId: "smichov",
      times: [{ date: "2027-01-15", time: "16:00" }, { date: "2027-01-16", time: "10:00" }] });
  });
  test("krátká zpráva s podpisem, měsícem slovy a bez času", () => {
    const r = parseInquiry(`Dobrý den, mám zájem o lekci na Střížkově 8. ledna, případně 9. ledna 14-17.\nS pozdravem\nPetr Černý\n602123456`, opts);
    expect(r).toMatchObject({ name: "Petr Černý", phone: "602 123 456", email: "", persons: 1, locationId: "strizkov",
      times: [{ date: "2027-01-08", time: "" }, { date: "2027-01-09", time: "14:00" }] });
  });
  test("kluziště ve skloňovaném tvaru, příjmení se s ním neplete", () => {
    const loc = (t: string) => parseInquiry(t, opts).locationId;
    expect(loc("Chtěli bychom lekci na Letné.")).toBe("letna");
    expect(loc("Lekce na Černém Mostě")).toBe("most");
    expect(loc("Zájem o lekci, děti už chodí bruslit.")).toBe("");
    expect(loc("Zájem o lekci.\nS pozdravem\nPetr Černý")).toBe("");
  });
  test("nic nerozpozná => prázdná pole, žádné domýšlení", () => {
    expect(parseInquiry("Dobrý den, kolik stojí lekce? Dcera má 7 let.", opts)).toEqual({ name: "", email: "", phone: "", persons: 1, locationId: "", times: [] });
  });
});

test("zprávy klientovi obsahují trenéra, termín, cenu i odkaz", () => {
  const v: ClientView = { status: "offered", client_name: "Jan", persons: 1, price: 950, duration_minutes: 60, location: "River Rink", address: null, offer_note: null,
    starts_at: "2027-01-15T15:00:00Z", ends_at: null, trainer: { name: "Adam P.", avatar_url: null, bio: null, title: null }, times: [{ id: "1", starts_at: "2027-01-15T15:00:00Z", available: true }] };
  const o = offerMessage(v, "https://x/rezervace/abc");
  expect(o.text).toMatch(/Adam P\./); expect(o.text).toMatch(/pátek 15\. ledna v 16:00/); expect(o.text).toMatch(/950/); expect(o.text).toContain("https://x/rezervace/abc");
  expect(confirmedMessage(v, "L").subject).toMatch(/potvrzena: pátek 15\. ledna v 16:00/);
});
