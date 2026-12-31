/** Odesílání přes společný Gmail: jen čerstvá oznámení k individuálním lekcím, každé nejvýš jednou. */
import { beforeEach, describe, expect, test, vi } from "vitest";

const sendMail = vi.fn();
const createTransport = vi.fn<(o: Record<string, unknown>) => unknown>(() => ({ sendMail, close: vi.fn() }));
vi.mock("nodemailer", () => ({ default: { createTransport } }));

type Row = { id: string; to_email: string; subject: string; body: string; attempts: number; status: string };
let rows: Row[] = [];
let filters: unknown[][] = [];

/** Minimální náhrada dotazů, které email.ts skutečně volá */
function table() {
  let patch: Partial<Row> | null = null;
  const eq: [string, unknown][] = [];
  const q = {
    select: () => q,
    update: (p: Partial<Row>) => { patch = p; return q; },
    eq: (k: string, v: unknown) => { eq.push([k, v]); return q; },
    gte: (k: string, v: unknown) => { filters.push(["gte", k, v]); return q; },
    like: (k: string, v: unknown) => { filters.push(["like", k, v]); return q; },
    limit: () => q,
    then: (done: (r: { data: Row[]; error: null }) => unknown) => {
      const hit = rows.filter((r) => eq.every(([k, v]) => r[k as keyof Row] === v));
      const data = hit.map((r) => ({ ...r }));
      if (patch) hit.forEach((r) => Object.assign(r, patch));
      return Promise.resolve({ data, error: null }).then(done);
    },
  };
  return q;
}
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdmin: () => ({ from: table }) }));

const { flushPrivateLessonEmails, sendEmail } = await import("@/lib/email");

beforeEach(() => {
  vi.stubEnv("GMAIL_USER", "treneri@example.cz");
  vi.stubEnv("GMAIL_APP_PASSWORD", "abcd efgh ijkl mnop");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://hub.example/");
  vi.spyOn(console, "error").mockImplementation(() => {});
  sendMail.mockReset().mockResolvedValue({});
  createTransport.mockClear();
  filters = [];
  rows = [{ id: "1", to_email: "anna@example.cz", subject: "Klient potvrdil", body: "Jan · tel. 777\n\n/lekce/abc", attempts: 0, status: "pending" }];
});

describe("e-maily", () => {
  test("bez nastaveného Gmailu se nic neposílá a fronta zůstane", async () => {
    vi.stubEnv("GMAIL_APP_PASSWORD", "");
    expect(await sendEmail({ to: "x@example.cz", subject: "a", text: "b" })).toBe(false);
    await flushPrivateLessonEmails();
    expect(sendMail).not.toHaveBeenCalled();
    expect(rows[0]).toMatchObject({ status: "pending", attempts: 0 });
  });

  test("omezí se na individuální lekce z posledních minut, doplní odkaz a nepošle nic dvakrát", async () => {
    await Promise.all([flushPrivateLessonEmails(), flushPrivateLessonEmails()]);
    await flushPrivateLessonEmails();
    expect(filters).toContainEqual(["like", "notifications.type", "private_%"]);
    const since = filters.find((f) => f[0] === "gte" && f[1] === "created_at")![2] as string;
    expect(Date.now() - Date.parse(since)).toBeLessThan(11 * 60_000);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].text).toContain("https://hub.example/lekce/abc");
    expect(rows[0].status).toBe("sent");
    expect(createTransport.mock.calls[0][0]).toMatchObject({ auth: { pass: "abcdefghijklmnop" } });
  });

  test("chyba Gmailu aplikaci neshodí a zapíše se", async () => {
    sendMail.mockRejectedValue(new Error("Invalid login"));
    expect(await sendEmail({ to: "x@example.cz", subject: "a", text: "b" })).toBe(false);
    await flushPrivateLessonEmails();
    expect(rows[0]).toMatchObject({ status: "failed", last_error: "Invalid login" });
  });
});
