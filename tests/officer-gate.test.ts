import { beforeEach, describe, expect, test } from "vite-plus/test";
import { createApp, type Deps } from "../src/server/app.ts";
import { loadConfig } from "../src/server/config.ts";

/**
 * Who may read submitted applications. The real app is driven through its
 * routes; only the things behind it (sign-in, database, rate limiter) are
 * stand-ins. Every database query is recorded, so a refused request can be
 * shown to have read nothing.
 */

const ORIGIN = "https://join.example.test";
const OFFICER = "officer@example.test";
const APPLICANT = "applicant@example.test";
const ID = "3f1c2b0e-6d1a-4c5e-9a7b-1d2e3f405162";
const LIST = "/api/officer/applications";
const ONE = `${LIST}/${ID}`;
const SIGN = `${ONE}/countersign`;
const SIGN_BODY = { signature: "Pat Officer", certify: true };

interface Query {
  sql: string;
  params: unknown[];
}

function harness(options: { officerEmails?: string } = {}) {
  const queries: Query[] = [];
  const limited = new Set<string>();
  let signed: { name: string; email: string; at: Date } | null = null;

  const row = () => ({
    id: ID,
    email: APPLICANT,
    status: "submitted",
    submitted_at: new Date("2026-12-14T22:31:27.992Z"),
    club_number: "7942634",
    club_city: "Saint Paul",
    assistive_technology: false,
    gender: "decline",
    last_name: "Applicant",
    first_name: "Alex",
    middle_name: null,
    organization: null,
    address_line1: "123 Main St",
    address_line2: null,
    city: "Saint Paul",
    state: "MN",
    postal_code: "55101",
    home_phone: null,
    mobile_phone: "+16125550147",
    membership_type: "new",
    transfer_date: null,
    previous_club_name: null,
    previous_club_number: null,
    member_number: null,
    sponsor_name: null,
    contact_mail: true,
    contact_email: false,
    contact_phone: false,
    no_non_essential_contact: false,
    start_month: 12,
    start_year: 2026,
    new_member_fee_cents: 2500,
    dues_cents: 4800,
    sales_tax_cents: 0,
    total_international_cents: 7300,
    total_club_cents: 7300,
    signature_name: "Alex Applicant",
    signed_at: new Date("2026-12-14T22:31:27.992Z"),
    officer_signature_name: signed?.name ?? null,
    officer_email: signed?.email ?? null,
    officer_signed_at: signed?.at ?? null,
  });

  const pool = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql, params });
      if (/^\s*UPDATE application/.test(sql)) {
        if (signed || params[0] !== ID) return { rows: [], rowCount: 0 };
        signed = { name: String(params[1]), email: String(params[2]), at: new Date() };
        return { rows: [], rowCount: 1 };
      }
      if (/WHERE id = \$1/.test(sql)) {
        return params[0] === ID ? { rows: [row()], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      return { rows: [row()], rowCount: 1 };
    },
  };

  const auth = {
    api: {
      // The stand-in for a session cookie: whoever "x-test-user" names.
      async getSession({ headers }: { headers: Headers }) {
        const email = headers.get("x-test-user");
        return email ? { user: { id: `user-of-${email}`, email } } : null;
      },
    },
  };

  const allowed = { allowed: true, retryAfter: null };
  const limiter = {
    async consume(scope: string) {
      return limited.has(scope) ? { allowed: false, retryAfter: 30 } : allowed;
    },
    async consumeAll() {
      return allowed;
    },
  };

  const config = loadConfig({
    NODE_ENV: "test",
    APP_URL: ORIGIN,
    DATABASE_URL: "postgres://not-used-by-these-tests",
    BETTER_AUTH_SECRET: "test-only-secret-that-is-long-enough-0000",
    OFFICER_EMAILS: options.officerEmails ?? `someone-else@example.test, ${OFFICER}`,
  });

  const deps = { config, pool, auth, limiter, mailer: {} } as unknown as Deps;
  const app = createApp({ resolve: () => deps });

  async function call(
    path: string,
    opts: { as?: string; post?: unknown; origin?: string | null } = {},
  ) {
    const headers = new Headers();
    if (opts.as) headers.set("x-test-user", opts.as);
    const isPost = opts.post !== undefined;
    if (isPost) {
      headers.set("content-type", "application/json");
      if (opts.origin !== null) headers.set("origin", opts.origin ?? ORIGIN);
    }
    const response = await app.request(path, {
      method: isPost ? "POST" : "GET",
      headers,
      body: isPost ? JSON.stringify(opts.post) : undefined,
    });
    const text = await response.text();
    return { status: response.status, text, json: JSON.parse(text) as Record<string, any> };
  }

  return { call, queries, limited };
}

let h: ReturnType<typeof harness>;
beforeEach(() => {
  h = harness();
});

/** The three things an officer can do, as requests. */
const DOORS: Array<[string, string, { post?: unknown }]> = [
  ["the list", LIST, {}],
  ["one application", ONE, {}],
  ["countersigning", SIGN, { post: SIGN_BODY }],
];

describe("the officer page's gate", () => {
  test.each(DOORS)("signed out: %s is refused and nothing is read", async (_name, path, opts) => {
    const result = await h.call(path, opts);
    expect(result.status).toBe(401);
    expect(result.json.error.code).toBe("SIGNED_OUT");
    expect(h.queries).toEqual([]);
  });

  test.each(DOORS)("an applicant: %s is refused and nothing is read", async (_name, path, opts) => {
    const result = await h.call(path, { ...opts, as: APPLICANT });
    expect(result.status).toBe(403);
    expect(result.json.error.code).toBe("NOT_AN_OFFICER");
    expect(result.text).not.toContain("Alex");
    expect(h.queries).toEqual([]);
  });

  test.each([
    `x${OFFICER}`,
    `${OFFICER}.evil.test`,
    "officer+1@example.test",
    "officer@example.tes",
    "someone-else@example.test,officer@example.test",
  ])("a near miss on an officer's address is not an officer: %j", async (email) => {
    const result = await h.call(LIST, { as: email });
    expect(result.status).toBe(403);
    expect(h.queries).toEqual([]);
  });

  test("with no officers configured, nobody gets in", async () => {
    h = harness({ officerEmails: "" });
    for (const email of [OFFICER, APPLICANT, ""]) {
      const result = await h.call(LIST, { as: email });
      expect([401, 403]).toContain(result.status);
    }
    expect(h.queries).toEqual([]);
  });

  test("an officer reads the list and an application", async () => {
    const list = await h.call(LIST, { as: OFFICER });
    expect(list.status).toBe(200);
    expect(list.json.applications).toHaveLength(1);
    expect(list.json.applications[0]).toMatchObject({ id: ID, firstName: "Alex" });

    const one = await h.call(ONE, { as: OFFICER });
    expect(one.status).toBe(200);
    expect(one.json.application).toMatchObject({
      id: ID,
      email: APPLICANT,
      officerSignature: null,
    });
  });

  test("an officer's address matches whatever its capitals", async () => {
    const result = await h.call(LIST, { as: "Officer@Example.TEST" });
    expect(result.status).toBe(200);
  });

  test("the session answer says who is an officer", async () => {
    // Each also reads the signed-in person's own application; that is all.
    expect((await h.call("/api/session", { as: OFFICER })).json.officer).toBe(true);
    expect((await h.call("/api/session", { as: APPLICANT })).json.officer).toBe(false);
    expect((await h.call("/api/session")).json).toEqual({ signedIn: false });
  });

  test("an id that is not a UUID never reaches the database", async () => {
    for (const id of ["1", "abc", `${ID}'--`, `${ID}%20OR%201=1`]) {
      expect((await h.call(`${LIST}/${id}`, { as: OFFICER })).status).toBe(404);
      const sign = await h.call(`${LIST}/${id}/countersign`, { as: OFFICER, post: SIGN_BODY });
      expect(sign.status).toBe(404);
    }
    expect(h.queries).toEqual([]);
  });

  test("an unknown application is a plain 404", async () => {
    const other = "00000000-0000-4000-8000-000000000000";
    expect((await h.call(`${LIST}/${other}`, { as: OFFICER })).status).toBe(404);
    const sign = await h.call(`${LIST}/${other}/countersign`, { as: OFFICER, post: SIGN_BODY });
    expect(sign.status).toBe(404);
  });

  test("an officer who is sending too many requests is slowed down", async () => {
    h.limited.add("officer:user");
    const result = await h.call(LIST, { as: OFFICER });
    expect(result.status).toBe(429);
    expect(h.queries).toEqual([]);
  });
});

describe("countersigning", () => {
  test("records the signed-in officer's own address", async () => {
    const result = await h.call(SIGN, { as: OFFICER, post: SIGN_BODY });
    expect(result.status).toBe(200);
    expect(result.json.application.officerSignature).toMatchObject({
      name: "Pat Officer",
      email: OFFICER,
    });
    const update = h.queries.find((query) => query.sql.includes("UPDATE application"));
    expect(update?.params).toEqual([ID, "Pat Officer", OFFICER]);
  });

  test("the request cannot name a different officer", async () => {
    const result = await h.call(SIGN, {
      as: OFFICER,
      post: { ...SIGN_BODY, email: "someone-else@example.test" },
    });
    expect(result.status).toBe(400);
    expect(h.queries).toEqual([]);
  });

  test("needs the certification and a name", async () => {
    for (const post of [
      { signature: "Pat Officer", certify: false },
      { signature: "", certify: true },
      { signature: "<script>alert(1)</script>", certify: true },
      {},
    ]) {
      const result = await h.call(SIGN, { as: OFFICER, post });
      expect(result.status).toBe(400);
      expect(result.json.error.code).toBe("VALIDATION");
    }
    expect(h.queries).toEqual([]);
  });

  test("happens once: a second signature is refused and the first one stands", async () => {
    await h.call(SIGN, { as: OFFICER, post: SIGN_BODY });
    const second = await h.call(SIGN, {
      as: "someone-else@example.test",
      post: { signature: "Sam Second", certify: true },
    });
    expect(second.status).toBe(409);
    expect(second.json.error.code).toBe("ALREADY_COUNTERSIGNED");
    expect(second.json.error.application.officerSignature).toMatchObject({
      name: "Pat Officer",
      email: OFFICER,
    });
  });

  test.each([
    ["no Origin header", null],
    ["another site's Origin", "https://evil.example"],
  ])("is refused from outside the site: %s", async (_name, origin) => {
    const result = await h.call(SIGN, { as: OFFICER, post: SIGN_BODY, origin });
    expect(result.status).toBe(403);
    expect(result.json.error.code).toBe("BAD_ORIGIN");
    expect(h.queries).toEqual([]);
  });
});
