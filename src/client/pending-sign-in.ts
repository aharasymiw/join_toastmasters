import { emailSchema } from "../shared/schema.ts";

/**
 * What the sign-in screen must remember across a page reload: which address is
 * waiting for a code and when that code was sent. Never the code itself.
 *
 * It lives in sessionStorage, so it belongs to one tab and goes when the tab
 * closes, and it is dropped as soon as the code it describes has expired.
 */
export interface PendingSignIn {
  /** Lower-case, as the server normalises it. */
  email: string;
  /**
   * How we know a code is out there:
   * - "sent": this tab asked for it and the server said it went out.
   * - "recent": the server said one was requested under a minute ago (asked
   *   for in another tab, or before this tab forgot). Times are estimates.
   * - "manual": the person said they already have a code. No times known.
   */
  source: "sent" | "recent" | "manual";
  /** When the code went out, in ms since 1970. Only for "sent". */
  sentAt?: number;
  /** When the code stops working (for "manual": when to forget this record). */
  expiresAt: number;
  /** The earliest moment another code may be requested. */
  resendAt?: number;
}

/** The part of Storage this needs, so tests can pass a stand-in. */
export type PendingStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "ef:pending-sign-in";
/** Codes live 10 minutes; nothing legitimate is further out than this. */
const MAX_LIFETIME_MS = 15 * 60 * 1000;
export const MANUAL_LIFETIME_MS = 10 * 60 * 1000;

/** This tab's storage, or null where the browser refuses access to it. */
export function tabStore(): PendingStore | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

export function readPending(store: PendingStore | null, now: number): PendingSignIn | null {
  if (!store) return null;
  try {
    const raw = store.getItem(KEY);
    if (raw === null) return null;
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    const email = emailSchema.safeParse(value?.email);
    const source = value?.source;
    const expiresAt = value?.expiresAt;
    const valid =
      value !== null &&
      email.success &&
      email.data === value.email &&
      (source === "sent" || source === "recent" || source === "manual") &&
      isTime(expiresAt) &&
      expiresAt > now &&
      expiresAt <= now + MAX_LIFETIME_MS &&
      (value.sentAt === undefined || isTime(value.sentAt)) &&
      (value.resendAt === undefined || isTime(value.resendAt));
    if (!valid) {
      store.removeItem(KEY);
      return null;
    }
    return {
      email: email.data,
      source,
      expiresAt,
      ...(isTime(value.sentAt) ? { sentAt: value.sentAt } : {}),
      ...(isTime(value.resendAt) ? { resendAt: value.resendAt } : {}),
    };
  } catch {
    return null;
  }
}

export function writePending(store: PendingStore | null, pending: PendingSignIn): void {
  try {
    store?.setItem(KEY, JSON.stringify(pending));
  } catch {
    // Storage full or blocked: the screen still works, it just won't survive a reload.
  }
}

export function clearPending(store: PendingStore | null): void {
  try {
    store?.removeItem(KEY);
  } catch {
    // Nothing to do.
  }
}
