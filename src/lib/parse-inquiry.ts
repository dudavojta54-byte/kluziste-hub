/** Vytáhne z vloženého e-mailu kontakt, počet osob, kluziště a termíny. Výsledek vždy kontroluje člověk. */
export interface ParsedInquiry {
  name: string;
  email: string;
  phone: string;
  persons: number;
  locationId: string;
  times: { date: string; time: string }[];
}

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["ledna", "unora", "brezna", "dubna", "kvetna", "cervna", "cervence", "srpna", "zari", "rijna", "listopadu", "prosince"];
const COMMON = new Set(["kluziste", "rink", "praha", "lede", "arena", "ice", "park"]);

export function parseInquiry(text: string, opts: { today: string; locations: { id: string; name: string }[]; ownEmails?: string[] }): ParsedInquiry {
  const own = new Set((opts.ownEmails ?? []).map((e) => e.toLowerCase()));
  const email = (text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []).map((e) => e.toLowerCase()).find((e) => !own.has(e)) ?? "";
  const phoneRaw = text.match(/(?<![\d.])(?:(?:\+|00)420[\s-]?)?[67]\d{2}[\s-]?\d{3}[\s-]?\d{3}(?!\d)/)?.[0] ?? "";
  const digits = phoneRaw.replace(/\D/g, "").slice(-9);
  const phone = digits ? digits.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3") : "";

  // jméno: hlavička „Jan Novák <jan@…>“, jinak podpis za rozloučením
  const NAME = "\\p{Lu}[\\p{L}'-]+(?:[ \\t]+\\p{Lu}[\\p{L}.'-]+){1,2}";
  let name = email
    ? text.match(new RegExp(`(${NAME})["”]?\\s*[<(\\[]?\\s*(?:mailto:)?${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u"))?.[1] ?? "" : "";
  name ||= text.match(new RegExp(`(?:pozdravem|pozdravuj[ie]|[Dd]ěkuj[iu]|[Dd]íky|zdraví|[Hh]ezký den|[Pp]ěkný den)[^\\n]{0,40}?[,.!]?\\s*\\n\\s*(${NAME})`, "u"))?.[1] ?? "";
  name = name.replace(/^(Od|From)\s+/, "").trim();

  const p = plain(text);
  const persons = /\b(3|tri|tremi|troj\w*)\s*(osob|lid|det|dosp|clen)/.test(p) ? 3
    : /\b(2|dva|dve|dvema|dvou|oba|obe)\s*(osob|lid|det|dosp|clen|dcer|syn|kluk|hol)/.test(p) ? 2 : 1;

  // jméno a adresa klienta nesmí ukázat na kluziště (Petr Černý ≠ Černý Most)
  const where = [name, email].filter(Boolean).reduce((t, x) => t.split(plain(x)).join(" "), p);
  const loc = opts.locations.map((l) => {
    const words = plain(l.name).split(/[^a-z]+/).filter((w) => w.length > 3 && !COMMON.has(w));
    // začátek slova stačí kvůli skloňování (Letná → na Letné)
    return { id: l.id, score: words.filter((w) => new RegExp(`\\b${w.slice(0, Math.max(4, w.length - 1))}`).test(where)).length + (where.includes(plain(l.name)) ? 5 : 0) };
  }).sort((a, b) => b.score - a.score)[0];

  return { name, email, phone, persons, locationId: loc?.score ? loc.id : "", times: parseTimes(text, opts.today) };
}

function parseTimes(text: string, today: string): { date: string; time: string }[] {
  // hlavičky přeposlaných zpráv nesou datum odeslání, ne termín lekce
  const body = plain(text.split("\n").filter((l) => !/^\s*(>?\s*)(datum|date|sent|odesl[aá]no|od|from|komu|to|předmět|subject)\s*:|napsala?\(?a?\)?\s*:?\s*$|odes[ií]latel|wrote:/i.test(l)).join("\n"));
  const [ty, tm] = today.split("-").map(Number);
  const re = new RegExp(`(?<![\\d.])(\\d{1,2})\\.\\s*(?:(\\d{1,2})\\.(?!\\d{3}\\b)|(${MONTHS.join("|")}))(?:\\s*(20\\d{2}))?`, "g");
  const hits = [...body.matchAll(re)];
  const out: { date: string; time: string }[] = [];
  hits.forEach((m, i) => {
    const d = Number(m[1]);
    const mo = m[2] ? Number(m[2]) : MONTHS.indexOf(m[3]) + 1;
    let y = m[4] ? Number(m[4]) : ty;
    if (!m[4] && mo < tm - 6) y++;   // v prosinci znamená „15. 1.“ příští rok
    else if (!m[4] && `${y}-${pad(mo)}-${pad(d)}` < today) y++;
    const date = `${y}-${pad(mo)}-${pad(d)}`;
    const check = new Date(`${date}T12:00:00Z`);
    if (Number.isNaN(+check) || check.getUTCDate() !== d || date < today || +check - +new Date(`${today}T12:00:00Z`) > 200 * 864e5) return;
    const rest = body.slice(m.index + m[0].length, hits[i + 1]?.index ?? body.length).split(/\n\s*\n/)[0].slice(0, 60);
    const t = rest.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/) ?? rest.match(/\b(?:v|ve|od|po|kolem|cca|na)\s+([01]?\d|2[0-3])\b(?!\s*\.\s*\d|\s*(?:osob|let|lid|det))/) ?? rest.match(/\b([01]?\d|2[0-3])\s*(?:h\b|hod)/) ?? rest.match(/\b([01]?\d|2[0-3])\s*[-–]\s*(?:[01]?\d|2[0-3])\b/);
    const time = t ? `${pad(Number(t[1]))}:${t[2] && /^\d\d$/.test(t[2]) ? t[2] : "00"}` : "";
    if (!out.some((x) => x.date === date && x.time === time)) out.push({ date, time });
  });
  return out.slice(0, 8);
}
