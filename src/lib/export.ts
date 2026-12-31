import { ATTENDANCE_STATUS, BONUS_REASON, PAYMENT_METHOD, REWARD_MODEL } from "./constants";
import { pragueDate } from "./dates";
import type { Statement } from "./types";

export interface StatementWithName extends Statement {
  name: string;
}

/** Hotovost ve výkazu; starší uzavřené výkazy ji neobsahují => k výplatě je celá odměna */
export const cashOf = (s: Statement) => ({
  collected: Number(s.cash_collected ?? 0), handed: Number(s.cash_handed ?? 0), payout: Number(s.payout_amount ?? s.total_amount),
});

/** Hodnota pro CSV (oddělovač ;, české desetinné čárky, escapování uvozovek) */
export function csvCell(v: unknown): string {
  if (v == null) return "";
  let s = typeof v === "number" ? String(Math.round(v * 100) / 100).replace(".", ",") : String(v);
  // ochrana proti CSV/formula injection v Excelu
  if (/^[=+\-@\t\r]/.test(s) && typeof v !== "number") s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: unknown[][]): string {
  // BOM, aby Excel správně načetl UTF-8 (diakritiku)
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n";
}

/** d.m.rrrr bez mezer – český Excel to načte jako datum */
const localDate = (iso: string) => {
  const [y, m, d] = pragueDate(iso).split("-");
  return `${Number(d)}.${Number(m)}.${y}`;
};
const localTime = (iso: string) =>
  new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export const SUMMARY_HEADER = [
  "Instruktor", "Způsob odměny", "Hodiny", "Dokončené lekce", "Za lekce (Kč)", "Bonusy (Kč)", "Celkem (Kč)",
  "Vybraná hotovost (Kč)", "Předaná hotovost (Kč)", "K výplatě (Kč)",
];

export function summaryRow(s: StatementWithName): unknown[] {
  return [
    s.name, REWARD_MODEL[s.model ?? "program"].label, Number(s.hours), Number(s.lessons),
    Number(s.base_amount), Number(s.bonus_amount), Number(s.total_amount),
    cashOf(s).collected, cashOf(s).handed, cashOf(s).payout,
  ];
}

export function teamSummaryCsv(statements: StatementWithName[]): string {
  const rows: unknown[][] = [SUMMARY_HEADER, ...statements.map(summaryRow)];
  const sum = (k: keyof Statement) => statements.reduce((a, s) => a + Number(s[k] ?? 0), 0);
  rows.push(["Celkem", "", sum("hours"), sum("lessons"), sum("base_amount"), sum("bonus_amount"), sum("total_amount"),
    ...(["collected", "handed", "payout"] as const).map((k) => statements.reduce((a, s) => a + cashOf(s)[k], 0))]);
  return toCsv(rows);
}

export function statementDetailCsv(statements: StatementWithName[]): string {
  const rows: unknown[][] = [[
    "Instruktor", "Datum", "Čas", "Lekce", "Typ programu", "Lokalita", "Účast", "Hodiny", "Sazba (Kč/h)", "Částka (Kč)", "Poznámka",
  ]];
  for (const s of statements) {
    for (const i of s.items) {
      rows.push([s.name, localDate(i.starts_at), `${localTime(i.starts_at)}–${localTime(i.ends_at)}`, i.title, i.lesson_type,
        i.location, ATTENDANCE_STATUS[i.status], Number(i.hours), Number(i.hourly_rate), Number(i.amount), ""]);
    }
    for (const b of s.bonuses) {
      rows.push([s.name, localDate(`${b.awarded_on}T12:00:00Z`), "", "Bonus", BONUS_REASON[b.reason], "", "", "", "",
        Number(b.amount), b.reason_text]);
    }
    rows.push([s.name, "", "", "SOUHRN", REWARD_MODEL[s.model ?? "program"].label, "", "", Number(s.hours), "",
      Number(s.total_amount), s.closed ? "uzavřeno" : "průběžné"]);
    if (s.cash_entries?.length) {
      for (const c of s.cash_entries) {
        rows.push([s.name, localDate(`${c.entry_date}T12:00:00Z`), "", c.title ?? "Předaná hotovost", c.method ? `Platba: ${PAYMENT_METHOD[c.method]}` : "Hotovost", "", "", "", "",
          Number(c.amount), c.note ?? ""]);
      }
      rows.push([s.name, "", "", "K VÝPLATĚ", "odměna − vybraná + předaná hotovost", "", "", "", "", cashOf(s).payout, ""]);
    }
  }
  return toCsv(rows);
}
