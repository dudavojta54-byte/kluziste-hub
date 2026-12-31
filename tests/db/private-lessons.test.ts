/** Individuální lekce na poptávku, potvrzení klientem a hotovost ve výkazu. */
import { beforeAll, describe, expect, test } from "vitest";
import { asUser, createDb, createUser, one, rpc, type Db } from "./harness";

let db: Db;
let admin: string, coord: string, anna: string, petr: string, loc: string;
const inDays = (d: number, h = 14) => { const x = new Date(Date.now() + d * 864e5); x.setUTCHours(h, 0, 0, 0); return x.toISOString(); };

/** Volání jako server aplikace (service role) */
async function service<T>(fn: string, args: unknown[]): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', '', true)");
    await tx.exec("set local role service_role");
    const r = await tx.query<{ r: T }>(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args);
    return r.rows[0].r;
  });
}
const create = (extra: Record<string, unknown> = {}) => rpc<string>(db, admin, "create_private_request", [JSON.stringify({
  client_name: "Jan Klient", client_email: "Jan@Klient.cz", client_phone: "777 123 456", persons: 2, price: 1450, duration_minutes: 60,
  location_id: loc, note: "Úplný začátečník", original_text: "tajný e-mail", times: [inDays(5), inDays(6)], ...extra })]);
const tokenOf = async (id: string) => (await one<{ token: string }>(db, "select token from public.private_requests where id = $1", [id]))!.token;
type Row = { id: string; client_name: string | null; client_phone: string | null; token: string | null; original_text: string | null; status: string; client_times: { busy: boolean }[]; is_mine: boolean };
const list = (u: string) => rpc<Row[]>(db, u, "private_requests_overview");
type View = { status: string; trainer: { name: string } | null; times: { id: string; available: boolean }[]; starts_at: string | null };

beforeAll(async () => {
  db = await createDb();
  admin = await createUser(db, { email: "a@t.cz", first: "Jana", last: "Správcová", roles: ["admin"] });
  coord = await createUser(db, { email: "k@t.cz", roles: ["coordinator"] });
  anna = await createUser(db, { email: "anna@t.cz", first: "Anna", last: "Nová" });
  petr = await createUser(db, { email: "petr@t.cz", first: "Petr", last: "Malý" });
  loc = (await one<{ id: string }>(db, "insert into public.locations (name) values ('River Rink') returning id"))!.id;
});

describe("poptávka", () => {
  test("instruktoři dostanou oznámení bez kontaktu a kontakt nevidí ani v seznamu, ani v tabulce", async () => {
    const id = await create();
    const n = await one<{ title: string; body: string }>(db, "select title, body from public.notifications where user_id = $1 and type = 'private_new'", [anna]);
    expect(n!.title).toContain("River Rink");
    expect(JSON.stringify(n)).not.toMatch(/Klient\b.*777|777|jan@|Jan K/);
    const r = (await list(anna)).find((x) => x.id === id)!;
    expect(r).toMatchObject({ client_name: null, client_phone: null, token: null, original_text: null, status: "new" });
    expect(JSON.stringify(r)).not.toMatch(/777|jan@klient|tajný/i);
    expect(await asUser(db, anna, "select * from public.private_requests")).toHaveLength(0);
    expect((await list(admin)).find((x) => x.id === id)).toMatchObject({ client_phone: "777 123 456", original_text: "tajný e-mail" });
    await rpc(db, admin, "cancel_private_request", [id]);
  });

  test("zakládá jen správce/koordinátor a kontroluje kontakt", async () => {
    await expect(rpc(db, anna, "create_private_request", ["{}"])).rejects.toThrow(/oprávnění/);
    await expect(create({ client_email: "", client_phone: "" })).rejects.toThrow(/e-mail nebo telefon/);
    await expect(create({ client_email: "neplatny" })).rejects.toThrow(/není platný/);
  });

  test("klientské funkce nejde volat přímo z prohlížeče", async () => {
    for (const u of [anna, null]) {
      await expect(rpc(db, u, "client_request_view", ["00000000-0000-0000-0000-000000000000"])).rejects.toThrow(/permission denied/);
      await expect(rpc(db, u, "client_confirm_time", ["00000000-0000-0000-0000-000000000000", "00000000-0000-0000-0000-000000000000"])).rejects.toThrow(/permission denied/);
      await expect(rpc(db, u, "client_decline_times", ["00000000-0000-0000-0000-000000000000", "x"])).rejects.toThrow(/permission denied/);
      await expect(rpc(db, u, "_compute_statement", [petr, "2027-01-01"])).rejects.toThrow(/permission denied/);
    }
    await expect(rpc(db, null, "private_requests_overview")).rejects.toThrow(/permission denied/);
  });
});

describe("nabídka a potvrzení", () => {
  test("první instruktor bere, klient potvrdí a lekce se zapíše; telefon vidí jen on a správce", async () => {
    const id = await create();
    const token = await tokenOf(id);
    await expect(rpc(db, anna, "offer_private_times", [id, [inDays(-1)], null])).rejects.toThrow(/budoucnosti/);
    await expect(rpc(db, anna, "offer_private_times", [id, [], null])).rejects.toThrow(/1 až 5/);
    await rpc(db, anna, "offer_private_times", [id, [inDays(5), inDays(7)], "Těším se"]);
    await expect(rpc(db, petr, "offer_private_times", [id, [inDays(5)], null])).rejects.toThrow(/jiný instruktor/);
    expect((await list(anna)).find((x) => x.id === id)).toMatchObject({ is_mine: true, client_phone: "777 123 456", token: null });
    expect((await list(petr)).find((x) => x.id === id)).toBeUndefined();

    const v = await service<View>("client_request_view", [token]);
    expect(v).toMatchObject({ status: "offered", trainer: { name: "Anna Nová" } });
    expect(v.times).toHaveLength(2);
    const occ = await service<string>("client_confirm_time", [token, v.times[0].id]);
    expect(await service("client_confirm_time", [token, v.times[0].id])).toBe(occ);  // dvojklik nezaloží druhou
    expect((await one<{ n: number }>(db, "select count(*)::int n from public.instructor_assignments where user_id = $1 and status = 'active'", [anna]))!.n).toBe(1);
    expect(await rpc(db, anna, "lesson_client", [occ])).toMatchObject({ phone: "777 123 456", price: 1450 });
    expect(await rpc(db, petr, "lesson_client", [occ])).toBeNull();
    const o = await one(db, "select title, description from public.lesson_occurrences where id = $1", [occ]);
    expect(JSON.stringify(o)).not.toMatch(/Jan|777/);

    // stejný čas už nejde nabídnout znovu; v seznamu je označený jako obsazený
    const id2 = await create();
    await expect(rpc(db, anna, "offer_private_times", [id2, [inDays(5)], null])).rejects.toThrow(/jinou lekci/);
    expect((await list(anna)).find((x) => x.id === id2)!.client_times.map((t) => t.busy)).toEqual([true, false]);
    await rpc(db, admin, "cancel_private_request", [id2]);

    // nový trenér: lekce se zruší a poptávka je zase volná
    await expect(rpc(db, anna, "release_private_request", [id])).rejects.toThrow(/oprávnění/);
    await rpc(db, admin, "release_private_request", [id]);
    expect((await one<{ status: string }>(db, "select status from public.lesson_occurrences where id = $1", [occ]))!.status).toBe("cancelled");
    expect((await service<View>("client_request_view", [token])).status).toBe("new");
    await rpc(db, admin, "cancel_private_request", [id]);
  });

  test("dvě nabídky na stejný čas: druhý klient dostane hlášku a nic se nezaloží", async () => {
    const a = await create(), b = await create();
    await rpc(db, petr, "offer_private_times", [a, [inDays(10)], null]);
    await rpc(db, petr, "offer_private_times", [b, [inDays(10), inDays(11)], null]);
    const ta = await tokenOf(a), tb = await tokenOf(b);
    await service("client_confirm_time", [ta, (await service<View>("client_request_view", [ta])).times[0].id]);
    const vb = await service<View>("client_request_view", [tb]);
    expect(vb.times.map((t) => t.available)).toEqual([false, true]);
    await expect(service("client_confirm_time", [tb, vb.times[0].id])).rejects.toThrow(/obsazený/);
    // termín z cizí poptávky nejde potvrdit
    await expect(service("client_confirm_time", [tb, "00000000-0000-0000-0000-000000000000"])).rejects.toThrow(/není v nabídce/);
    await expect(service("client_decline_times", [tb, "  "])).rejects.toThrow(/kdy se vám/);
    await service("client_decline_times", [tb, "Jen v neděli"]);
    expect((await list(anna)).find((x) => x.id === b)).toMatchObject({ status: "new", client_message: "Jen v neděli", client_times: [] });
    await expect(service("client_confirm_time", [tb, vb.times[1].id])).rejects.toThrow(/neplatí/);
  });
});

describe("hotovost", () => {
  test("hotovost se odečte z výplaty, převod ne, předaná hotovost se přičte zpět", async () => {
    const mk = async (d: number) => {
      const id = await create(); const tk = await tokenOf(id);
      await rpc(db, anna, "offer_private_times", [id, [inDays(d)], null]);
      return service<string>("client_confirm_time", [tk, (await service<View>("client_request_view", [tk])).times[0].id]);
    };
    const o1 = await mk(20), o2 = await mk(21);
    await expect(rpc(db, anna, "record_lesson_payment", [o1, "cash", 1450, null])).rejects.toThrow(/po začátku/);
    for (const [o, h] of [[o1, 3], [o2, 6]] as const) await db.query(
      "update public.lesson_occurrences set starts_at = now() - make_interval(hours => $2::int), ends_at = now() - make_interval(hours => $2::int) + interval '1 hour' where id = $1", [o, h]);
    const per = (await one<{ p: string }>(db, "select public.period_of(starts_at)::text p from public.lesson_occurrences where id = $1", [o1]))!.p;
    const per2 = (await one<{ p: string }>(db, "select public.period_of(starts_at)::text p from public.lesson_occurrences where id = $1", [o2]))!.p;
    await expect(rpc(db, petr, "record_lesson_payment", [o1, "cash", 1450, null])).rejects.toThrow(/není přiřazen/);
    await expect(rpc(db, petr, "record_lesson_payment", [o1, "cash", 1, anna])).rejects.toThrow(/oprávnění/);
    await rpc(db, anna, "record_lesson_payment", [o1, "transfer", 1450, null]);
    await rpc(db, anna, "record_lesson_payment", [o1, "cash", 1450, null]);        // oprava přepíše, nesčítá
    await rpc(db, anna, "record_lesson_payment", [o2, "transfer", 1450, null]);
    const asg = await one<{ id: string }>(db, "select id from public.instructor_assignments where occurrence_id = $1 and status = 'active'", [o1]);
    await rpc(db, admin, "confirm_attendance", [o1, JSON.stringify([{ assignment_id: asg!.id }])]);
    await expect(rpc(db, anna, "record_lesson_payment", [o1, "unpaid", 0, null])).rejects.toThrow(/schválená/);

    type S = { total_amount: number; cash_collected: number; cash_handed: number; payout_amount: number; cash_entries: unknown[] };
    let s = await rpc<S>(db, anna, "monthly_statement", [anna, per]);
    expect(s).toMatchObject({ total_amount: 500, cash_collected: 1450, payout_amount: -950 });
    expect(s.cash_entries).toHaveLength(per === per2 ? 2 : 1);
    await expect(rpc(db, coord, "add_cash_handover", [anna, 950, per, per, null])).rejects.toThrow();
    const h = await rpc<string>(db, admin, "add_cash_handover", [anna, 950, "2030-02-03", per, "Předáno"]);
    s = await rpc<S>(db, admin, "monthly_statement", [anna, per]);
    expect(s).toMatchObject({ total_amount: 500, cash_handed: 950, payout_amount: 0 });
    await rpc(db, admin, "remove_cash_handover", [h]);
    expect(await asUser(db, petr, "select * from public.cash_entries")).toHaveLength(0);
    await expect(asUser(db, anna, "update public.cash_entries set amount = 0")).rejects.toThrow(/permission denied/);
    // uzavřený měsíc nejde měnit
    await db.query("insert into public.report_periods (period, status) values ($1, 'closed') on conflict (period) do update set status = 'closed'", [per]);
    await expect(rpc(db, admin, "record_lesson_payment", [o1, "unpaid", 0, anna])).rejects.toThrow(/uzavřen/);
    await expect(rpc(db, admin, "add_cash_handover", [anna, 1, per, per, null])).rejects.toThrow(/uzavřen/);
  });
});
