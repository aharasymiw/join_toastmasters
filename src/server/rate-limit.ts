import type { Pool } from "pg";

export interface Rule {
  /** Window length in seconds. */
  window: number;
  /** Requests allowed per window. */
  max: number;
}

export interface Verdict {
  allowed: boolean;
  /** Seconds until the window resets; null when allowed. */
  retryAfter: number | null;
}

/**
 * Every limit in the app, in one place. A request is refused as soon as any
 * rule that applies to it is exhausted.
 */
export const RULES = {
  /** Anything under /api, per IP. A ceiling for misbehaving clients. */
  apiPerIp: { window: 60, max: 120 },
  /** "Email me a code": one per minute per address… */
  sendCooldownPerEmail: { window: 60, max: 1 },
  /** …five per hour per address… */
  sendPerEmail: { window: 3600, max: 5 },
  /**
   * …and per IP, so one machine cannot mail-bomb many addresses. Looser than
   * the per-address limits on purpose: guests signing up together at a club
   * meeting share the venue's IP address.
   */
  sendPerIp: { window: 600, max: 15 },
  sendPerIpDaily: { window: 86_400, max: 60 },
  /** Code guesses. Each code also dies after 5 wrong tries (see auth.ts). */
  verifyPerEmail: { window: 900, max: 10 },
  verifyPerIp: { window: 600, max: 40 },
  /** Draft saves (autosave is debounced; this is generous). */
  savePerUser: { window: 60, max: 40 },
  submitPerUser: { window: 600, max: 5 },
  /** Officer page reads and countersignatures, per signed-in officer. */
  officerPerUser: { window: 60, max: 60 },
} as const satisfies Record<string, Rule>;

/**
 * Fixed-window limiter backed by Postgres, so limits hold across processes,
 * isolates and restarts. One atomic upsert per check: concurrent requests
 * cannot all read a stale count and slip through.
 *
 * Subjects (emails, IPs) are HMAC'd before they are used as keys, so the table
 * never holds a readable email address or IP.
 */
export class RateLimiter {
  readonly #pool: Pool;
  readonly #key: Promise<CryptoKey>;

  constructor(pool: Pool, secret: string) {
    this.#pool = pool;
    this.#key = crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(`rate-limit:${secret}`),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
  }

  async consume(scope: string, subject: string, rule: Rule): Promise<Verdict> {
    const digest = await crypto.subtle.sign(
      "HMAC",
      await this.#key,
      new TextEncoder().encode(`${scope}\n${subject}`),
    );
    const key = `${scope}:${Buffer.from(digest).toString("base64url")}`;

    const { rows } = await this.#pool.query<{ count: number; retry_after: number }>(
      `INSERT INTO rate_limit AS r (key, count, expires_at)
       VALUES ($1, 1, now() + make_interval(secs => $2))
       ON CONFLICT (key) DO UPDATE SET
         count      = CASE WHEN r.expires_at <= now() THEN 1 ELSE r.count + 1 END,
         expires_at = CASE WHEN r.expires_at <= now()
                           THEN now() + make_interval(secs => $2)
                           ELSE r.expires_at END
       RETURNING count, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (expires_at - now()))))::int AS retry_after`,
      [key, rule.window],
    );
    const row = rows[0];
    if (!row) throw new Error("rate limiter returned no row");
    const allowed = row.count <= rule.max;
    return { allowed, retryAfter: allowed ? null : row.retry_after };
  }

  /** Check several rules; the first exhausted one wins. All are counted. */
  async consumeAll(checks: Array<[scope: string, subject: string, rule: Rule]>): Promise<Verdict> {
    const verdicts = await Promise.all(
      checks.map(([scope, subject, rule]) => this.consume(scope, subject, rule)),
    );
    const blocked = verdicts.filter((v) => !v.allowed);
    if (blocked.length === 0) return { allowed: true, retryAfter: null };
    return { allowed: false, retryAfter: Math.max(...blocked.map((v) => v.retryAfter ?? 1)) };
  }
}

/**
 * Canonical form of a client IP for rate limiting. IPv6 addresses are cut to
 * their /64, since one subscriber typically controls the whole /64.
 */
export function normalizeIp(raw: string | undefined | null): string {
  if (!raw) return "unknown";
  let ip = raw.trim().toLowerCase();
  if (ip.length > 64 || !/^[0-9a-f:.]+$/.test(ip)) return "unknown";
  if (ip.startsWith("::ffff:") && ip.includes(".")) ip = ip.slice(7);
  if (!ip.includes(":")) return ip;

  // Expand "::" then keep the first four groups.
  const [head = "", tail] = ip.split("::");
  const headGroups = head === "" ? [] : head.split(":");
  const tailGroups = tail === undefined || tail === "" ? [] : tail.split(":");
  const groups =
    tail === undefined
      ? headGroups
      : [
          ...headGroups,
          ...Array<string>(Math.max(0, 8 - headGroups.length - tailGroups.length)).fill("0"),
          ...tailGroups,
        ];
  return `${groups.slice(0, 4).join(":")}::/64`;
}
