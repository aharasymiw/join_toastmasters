import { describe, expect, test } from "vite-plus/test";
import {
  clearPending,
  readPending,
  writePending,
  type PendingSignIn,
  type PendingStore,
} from "../src/client/pending-sign-in.ts";

/** A stand-in for one tab's sessionStorage. */
function store(initial?: string): PendingStore & { raw: () => string | null } {
  let value: string | null = initial ?? null;
  return {
    getItem: () => value,
    setItem: (_key, next) => {
      value = next;
    },
    removeItem: () => {
      value = null;
    },
    raw: () => value,
  };
}

const NOW = Date.UTC(2026, 11, 15, 17, 0, 0);
const MIN = 60_000;
const sent: PendingSignIn = {
  email: "alex@example.test",
  source: "sent",
  sentAt: NOW - 2 * MIN,
  expiresAt: NOW + 8 * MIN,
  resendAt: NOW - MIN,
};

describe("what the sign-in screen remembers across a reload", () => {
  test("a code that was sent is still known after a reload, with its real times", () => {
    const tab = store();
    writePending(tab, sent);
    expect(readPending(tab, NOW)).toEqual(sent);
  });

  test("the record holds the address and times, and nothing else", () => {
    const tab = store();
    writePending(tab, sent);
    expect(Object.keys(JSON.parse(tab.raw() ?? "{}") as object).sort()).toEqual([
      "email",
      "expiresAt",
      "resendAt",
      "sentAt",
      "source",
    ]);
  });

  test("it is forgotten once the code has expired", () => {
    const tab = store();
    writePending(tab, sent);
    expect(readPending(tab, sent.expiresAt)).toBeNull();
    expect(tab.raw()).toBeNull();
  });

  test("'I already have a code' is remembered without any times", () => {
    const tab = store();
    const manual: PendingSignIn = {
      email: "alex@example.test",
      source: "manual",
      expiresAt: NOW + 10 * MIN,
    };
    writePending(tab, manual);
    expect(readPending(tab, NOW)).toEqual(manual);
  });

  test("clearing removes it", () => {
    const tab = store();
    writePending(tab, sent);
    clearPending(tab);
    expect(readPending(tab, NOW)).toBeNull();
  });

  test.each([
    ["not JSON", "{oops"],
    ["null", "null"],
    ["a list", "[]"],
    ["no address", JSON.stringify({ ...sent, email: undefined })],
    ["not an address", JSON.stringify({ ...sent, email: "<script>alert(1)</script>" })],
    ["an address that was not normalised", JSON.stringify({ ...sent, email: "Alex@Example.test" })],
    ["an unknown source", JSON.stringify({ ...sent, source: "trusted" })],
    ["an expiry far in the future", JSON.stringify({ ...sent, expiresAt: NOW + 24 * 60 * MIN })],
    ["an expiry that is not a number", JSON.stringify({ ...sent, expiresAt: "soon" })],
    ["a resend time that is not a number", JSON.stringify({ ...sent, resendAt: "now" })],
  ])("anything unexpected in storage is ignored and removed: %s", (_name, raw) => {
    const tab = store(raw);
    expect(readPending(tab, NOW)).toBeNull();
    if (raw !== "{oops") expect(tab.raw()).toBeNull();
  });

  test("a browser that refuses storage does not break the screen", () => {
    const refuses: PendingStore = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readPending(refuses, NOW)).toBeNull();
    expect(() => writePending(refuses, sent)).not.toThrow();
    expect(() => clearPending(refuses)).not.toThrow();
    expect(readPending(null, NOW)).toBeNull();
    expect(() => writePending(null, sent)).not.toThrow();
  });
});
