import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import type { Pool } from "pg";
import type * as z from "zod";
import { computeFees, currentPeriod, todayLabel } from "../shared/fees.ts";
import {
  draftSchema,
  fieldErrors,
  sendCodeSchema,
  submissionSchema,
  verifyCodeSchema,
} from "../shared/schema.ts";
import {
  DRAFT_TTL_DAYS,
  clearDraft,
  getApplication,
  markConfirmationSent,
  saveDraft,
  submitApplication,
} from "./applications.ts";
import { countersignSchema } from "../shared/officer.ts";
import { CODE_TTL_SECONDS, INTERNAL_IP_HEADER, type Auth } from "./auth.ts";
import type { Config } from "./config.ts";
import { confirmationEmail, officerEmail, type Mailer } from "./email.ts";
import { countersign, getSubmitted, isApplicationId, listSubmitted } from "./officer.ts";
import { RULES, normalizeIp, type RateLimiter, type Verdict } from "./rate-limit.ts";

export interface Deps {
  config: Config;
  pool: Pool;
  auth: Auth;
  mailer: Mailer;
  limiter: RateLimiter;
}

export interface AppOptions {
  /** Called once per request. Node returns a singleton; Workers build per request. */
  resolve(c: Context): Deps | Promise<Deps>;
  /** Called after the response is produced, for per-request cleanup. */
  release?(c: Context, deps: Deps): void;
  /** Peer address when no trusted proxy header is configured. */
  socketAddress?(c: Context): string | undefined;
  /**
   * TLS version of the visitor's connection, where the host can tell (on
   * Cloudflare, request.cf.tlsVersion, which the visitor cannot forge).
   * When it reports anything older than TLS 1.3, /api refuses the request.
   */
  tlsVersion?(c: Context): string | undefined;
  /**
   * Called with every unexpected error before the generic 500 goes out.
   * The Worker passes Sentry.captureException; this file stays runtime-agnostic.
   */
  reportError?(error: unknown, c: Context): void;
}

type Env = {
  Variables: {
    deps: Deps;
    ip: string;
    user: { id: string; email: string };
  };
};

const MAX_BODY_BYTES = 16 * 1024;

/**
 * Protocol versions /api refuses. A list of the old ones, not "anything but
 * 1.3": a host that reports nothing, or a future version, must not lock
 * everyone out.
 */
const OLD_TLS = /^(SSLv\d(\.\d)?|TLSv1(\.[0-2])?)$/;

function fail(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500 | 502,
  code: string,
  message: string,
  extra?: Record<string, unknown>,
) {
  return c.json({ error: { code, message, ...extra } }, status);
}

function tooMany(c: Context, verdict: Verdict, message: string, extra?: Record<string, unknown>) {
  const retryAfter = verdict.retryAfter ?? 60;
  c.header("Retry-After", String(retryAfter));
  return fail(c, 429, "RATE_LIMITED", message, { retryAfter, ...extra });
}

function wait(seconds: number): string {
  if (seconds < 90) return `${seconds} seconds`;
  if (seconds < 5400) return `${Math.ceil(seconds / 60)} minutes`;
  return `${Math.ceil(seconds / 3600)} hours`;
}

/** Parse a JSON body against a schema. Returns the data or a 400 response. */
async function readJson<T extends z.ZodType>(
  c: Context,
  schema: T,
): Promise<{ data: z.output<T> } | { response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { response: fail(c, 400, "BAD_JSON", "The request body is not valid JSON.") };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      response: fail(c, 400, "VALIDATION", "Some answers need fixing.", {
        fields: fieldErrors(parsed.error),
      }),
    };
  }
  return { data: parsed.data };
}

export function createApp(options: AppOptions) {
  const app = new Hono<Env>();

  /* ---------- every response ---------- */

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        fontSrc: ["'self'"],
        // Sentry's ingest host: the browser SDK posts error reports there.
        connectSrc: ["'self'", "https://o4512579525083136.ingest.us.sentry.io"],
        manifestSrc: ["'self'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
      },
      strictTransportSecurity: "max-age=63072000; includeSubDomains",
      xFrameOptions: "DENY",
      referrerPolicy: "no-referrer",
      crossOriginOpenerPolicy: "same-origin",
      crossOriginResourcePolicy: "same-origin",
      permissionsPolicy: {
        camera: [],
        microphone: [],
        geolocation: [],
        payment: [],
        usb: [],
      },
    }),
  );

  /* ---------- /api: dependencies, hygiene, CSRF, ceiling ---------- */

  const api = new Hono<Env>();

  // The page itself is public and is served to older connections too, so an
  // old browser can at least read why it won't work. Sign-in codes and
  // applications only ever travel over TLS 1.3. This runs first: a refused
  // request opens no database connection.
  api.use(async (c, next) => {
    const version = options.tlsVersion?.(c);
    if (version !== undefined && OLD_TLS.test(version)) {
      c.header("Cache-Control", "no-store");
      return fail(
        c,
        403,
        "TLS_TOO_OLD",
        "Your connection uses an older security standard than this site accepts. Try a newer browser or a different network, or email join@evaluation.forum and we’ll help you apply.",
      );
    }
    return next();
  });

  api.use(async (c, next) => {
    const deps = await options.resolve(c);
    c.set("deps", deps);
    const header = deps.config.clientIpHeader;
    c.set("ip", normalizeIp(header ? c.req.header(header) : options.socketAddress?.(c)));
    // Personal data must never sit in a shared or browser cache.
    c.header("Cache-Control", "no-store");
    try {
      await next();
    } finally {
      options.release?.(c, deps);
    }
  });

  // CSRF. Session cookies are SameSite=Strict, and on top of that every
  // state-changing request must (1) say it comes from our own origin and
  // (2) be JSON, which a cross-site HTML form cannot send.
  api.use(async (c, next) => {
    const method = c.req.method;
    if (method === "GET" || method === "HEAD") return next();
    const { config } = c.var.deps;
    if (c.req.header("origin") !== config.appOrigin) {
      return fail(c, 403, "BAD_ORIGIN", "This request did not come from the membership site.");
    }
    const site = c.req.header("sec-fetch-site");
    if (site !== undefined && site !== "same-origin") {
      return fail(c, 403, "BAD_ORIGIN", "This request did not come from the membership site.");
    }
    const hasBody = method !== "DELETE" || c.req.header("content-length") !== undefined;
    const type = c.req.header("content-type") ?? "";
    if (hasBody && !/^application\/json\s*(;|$)/i.test(type)) {
      return fail(c, 415, "BAD_CONTENT_TYPE", "Send JSON.");
    }
    return next();
  });

  api.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => fail(c, 413, "TOO_LARGE", "That request is too large."),
    }),
  );

  api.use(async (c, next) => {
    const verdict = await c.var.deps.limiter.consume("api:ip", c.var.ip, RULES.apiPerIp);
    if (!verdict.allowed) {
      return tooMany(c, verdict, "Too many requests. Wait a minute and try again.");
    }
    return next();
  });

  api.get("/health", (c) => c.json({ ok: true }));

  /* ---------- sign-in: email a code, check a code, sign out ---------- */

  /**
   * Hand a request to better-auth. The URL comes from our own config (not the
   * Host header), the body is the validated one, and the client-IP header is
   * ours: anything the browser sent under that name is dropped.
   */
  function forwardToAuth(c: Context<Env>, path: string, body?: unknown): Promise<Response> {
    const { auth, config } = c.var.deps;
    const headers = new Headers(c.req.raw.headers);
    headers.delete("content-length");
    headers.delete(INTERNAL_IP_HEADER);
    if (c.var.ip !== "unknown") headers.set(INTERNAL_IP_HEADER, c.var.ip);
    if (body !== undefined) headers.set("content-type", "application/json");
    return auth.handler(
      new Request(new URL(`/api/auth${path}`, config.appUrl), {
        method: "POST",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  }

  async function authErrorCode(response: Response): Promise<string> {
    try {
      const body = (await response.clone().json()) as { code?: unknown };
      return typeof body.code === "string" ? body.code : "";
    } catch {
      return "";
    }
  }

  api.post("/auth/send-code", async (c) => {
    const parsed = await readJson(c, sendCodeSchema);
    if ("response" in parsed) return parsed.response;
    const { email } = parsed.data;
    const { limiter } = c.var.deps;

    // Per-IP first: a blocked machine must not burn other people's
    // per-address allowance.
    const byIp = await limiter.consumeAll([
      ["send:ip", c.var.ip, RULES.sendPerIp],
      ["send:ip:day", c.var.ip, RULES.sendPerIpDaily],
    ]);
    if (!byIp.allowed) {
      return tooMany(
        c,
        byIp,
        `Too many codes requested from this network. Try again in ${wait(byIp.retryAfter ?? 60)}.`,
      );
    }
    const cooldown = await limiter.consume("send:cooldown", email, RULES.sendCooldownPerEmail);
    if (!cooldown.allowed) {
      // Not an error from the applicant's side: a code is very likely already
      // in their inbox (they reloaded the page, or asked from another tab).
      // The reason lets the sign-in screen say so and offer the code box, and
      // expiresInSeconds is when that earlier code runs out, counted from
      // when it was requested.
      const window = RULES.sendCooldownPerEmail.window;
      const retryAfter = Math.min(cooldown.retryAfter ?? window, window);
      return tooMany(
        c,
        cooldown,
        `We just sent a code to that address. You can ask for another in ${wait(retryAfter)}.`,
        {
          reason: "CODE_RECENTLY_SENT",
          expiresInSeconds: CODE_TTL_SECONDS - (window - retryAfter),
        },
      );
    }
    const byEmail = await limiter.consume("send:email", email, RULES.sendPerEmail);
    if (!byEmail.allowed) {
      return tooMany(
        c,
        byEmail,
        `Too many codes requested for that address. Try again in ${wait(byEmail.retryAfter ?? 60)}.`,
      );
    }

    const response = await forwardToAuth(c, "/email-otp/send-verification-otp", {
      email,
      type: "sign-in",
    });
    if (response.status === 429) {
      return tooMany(
        c,
        { allowed: false, retryAfter: Number(response.headers.get("x-retry-after")) || 60 },
        "Too many requests. Wait a minute and try again.",
      );
    }
    if (!response.ok) {
      console.error(`send-code: auth returned ${response.status} ${await authErrorCode(response)}`);
      return fail(
        c,
        502,
        "SEND_FAILED",
        "We couldn’t send the email. Check the address and try again in a minute.",
      );
    }
    // The same answer for every address: this endpoint does not reveal whether
    // someone has applied before.
    return c.json({
      ok: true,
      expiresInSeconds: CODE_TTL_SECONDS,
      resendAfterSeconds: RULES.sendCooldownPerEmail.window,
    });
  });

  api.post("/auth/verify-code", async (c) => {
    const parsed = await readJson(c, verifyCodeSchema);
    if ("response" in parsed) return parsed.response;
    const { email, otp } = parsed.data;

    const verdict = await c.var.deps.limiter.consumeAll([
      ["verify:ip", c.var.ip, RULES.verifyPerIp],
      ["verify:email", email, RULES.verifyPerEmail],
    ]);
    if (!verdict.allowed) {
      return tooMany(
        c,
        verdict,
        `Too many attempts. Try again in ${wait(verdict.retryAfter ?? 60)}.`,
      );
    }

    const response = await forwardToAuth(c, "/sign-in/email-otp", { email, otp });
    if (!response.ok) {
      const code = await authErrorCode(response);
      if (response.status === 429) {
        return tooMany(
          c,
          { allowed: false, retryAfter: Number(response.headers.get("x-retry-after")) || 60 },
          "Too many attempts. Wait a minute and try again.",
        );
      }
      if (code === "TOO_MANY_ATTEMPTS") {
        return fail(
          c,
          400,
          "CODE_DEAD",
          "That code was entered incorrectly too many times and no longer works. Ask for a new code.",
        );
      }
      if (code === "INVALID_OTP" || code === "OTP_EXPIRED") {
        // One message for wrong, expired, and never-issued.
        return fail(
          c,
          400,
          "CODE_INVALID",
          "That code isn’t right, or it has expired. Check the email, or ask for a new code.",
        );
      }
      console.error(`verify-code: auth returned ${response.status} ${code}`);
      return fail(c, 500, "SIGN_IN_FAILED", "We couldn’t sign you in. Try again in a minute.");
    }

    // Pass on only the session cookie. better-auth's JSON body contains the
    // session token; it stays in the HttpOnly cookie, out of reach of scripts.
    for (const cookie of response.headers.getSetCookie()) {
      c.header("Set-Cookie", cookie, { append: true });
    }
    return c.json({ ok: true });
  });

  api.post("/auth/sign-out", async (c) => {
    const response = await forwardToAuth(c, "/sign-out", {});
    for (const cookie of response.headers.getSetCookie()) {
      c.header("Set-Cookie", cookie, { append: true });
    }
    return c.json({ ok: true });
  });

  /**
   * "Am I signed in, and what have I got?" Always 200, so an ordinary first
   * visit does not put a 401 in the browser console.
   */
  api.get("/session", async (c) => {
    const { auth, pool, config } = c.var.deps;
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ signedIn: false as const });
    return c.json({
      signedIn: true as const,
      email: session.user.email,
      officer: isOfficer(config, session.user.email),
      application: await getApplication(pool, session.user.id),
      context: formContext(config),
    });
  });

  /* ---------- the application (signed-in only) ---------- */

  const application = new Hono<Env>();

  application.use(async (c, next) => {
    const session = await c.var.deps.auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) {
      return fail(c, 401, "SIGNED_OUT", "Your session has ended. Sign in again to continue.");
    }
    c.set("user", { id: session.user.id, email: session.user.email });
    return next();
  });

  function isOfficer(config: Config, email: string): boolean {
    return config.officerEmails.includes(email.toLowerCase());
  }

  function formContext(config: Config) {
    const now = new Date();
    return {
      period: currentPeriod(now, config.timeZone),
      today: todayLabel(now, config.timeZone),
      club: config.club,
      draftTtlDays: DRAFT_TTL_DAYS,
    };
  }

  application.put("/", async (c) => {
    const { pool, limiter } = c.var.deps;
    const verdict = await limiter.consume("save:user", c.var.user.id, RULES.savePerUser);
    if (!verdict.allowed) return tooMany(c, verdict, "Saving too often. Wait a moment.");

    const parsed = await readJson(c, draftSchema);
    if ("response" in parsed) return parsed.response;

    const saved = await saveDraft(pool, c.var.user, parsed.data);
    if (!saved) {
      return fail(c, 409, "ALREADY_SUBMITTED", "This application has already been submitted.");
    }
    return c.json({ ok: true, ...saved });
  });

  application.delete("/", async (c) => {
    await clearDraft(c.var.deps.pool, c.var.user.id);
    return c.json({ ok: true });
  });

  application.post("/submit", async (c) => {
    const { pool, limiter, config, mailer } = c.var.deps;
    const verdict = await limiter.consume("submit:user", c.var.user.id, RULES.submitPerUser);
    if (!verdict.allowed) {
      return tooMany(
        c,
        verdict,
        `Too many attempts. Try again in ${wait(verdict.retryAfter ?? 60)}.`,
      );
    }

    const parsed = await readJson(c, submissionSchema);
    if ("response" in parsed) return parsed.response;
    const submission = parsed.data;

    // The server decides the month and the money. Nothing the browser
    // calculated is read.
    const period = currentPeriod(new Date(), config.timeZone);
    const fees = {
      period,
      ...computeFees({
        membershipType: submission.membershipType,
        state: submission.state,
        month: period.month,
        clubNewMemberFeeCents: config.club.newMemberFeeCents,
        clubDuesCents: config.club.duesCents,
      }),
    };

    const stored = await submitApplication(pool, c.var.user, submission, fees, {
      ip: c.var.ip,
      userAgent: c.req.header("user-agent") ?? "",
    });
    if (!stored) {
      return fail(c, 409, "ALREADY_SUBMITTED", "This application has already been submitted.");
    }

    // The application is safely stored. A failed email must not undo that or
    // tell the applicant it failed; it is logged for follow-up instead.
    let confirmationSent = false;
    try {
      await mailer.send({
        to: c.var.user.email,
        idempotencyKey: `application-confirmation/${stored.id}`,
        ...confirmationEmail({
          firstName: submission.firstName,
          membershipType: submission.membershipType,
          period,
          fees,
          clubName: config.club.name,
        }),
      });
      await markConfirmationSent(pool, stored.id);
      confirmationSent = true;
    } catch (error) {
      console.error(`confirmation email failed for application ${stored.id}:`, error);
    }
    if (config.officerNotifyEmail) {
      try {
        await mailer.send({
          to: config.officerNotifyEmail,
          idempotencyKey: `application-officer/${stored.id}`,
          ...officerEmail({
            membershipType: submission.membershipType,
            clubName: config.club.name,
            appUrl: config.appUrl,
          }),
        });
      } catch (error) {
        console.error(`officer email failed for application ${stored.id}:`, error);
      }
    }

    return c.json({
      ok: true,
      confirmationSent,
      application: {
        status: "submitted" as const,
        submittedAt: stored.submittedAt,
        firstName: submission.firstName,
        membershipType: submission.membershipType,
        fees,
      },
    });
  });

  /* ---------- club officers (signed in and named in OFFICER_EMAILS) ---------- */

  const officer = new Hono<Env>();

  officer.use(async (c, next) => {
    const { auth, config, limiter } = c.var.deps;
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) {
      return fail(c, 401, "SIGNED_OUT", "Your session has ended. Sign in again to continue.");
    }
    if (!isOfficer(config, session.user.email)) {
      return fail(c, 403, "NOT_AN_OFFICER", "This page is for club officers.");
    }
    const verdict = await limiter.consume("officer:user", session.user.id, RULES.officerPerUser);
    if (!verdict.allowed) return tooMany(c, verdict, "Too many requests. Wait a minute.");
    c.set("user", { id: session.user.id, email: session.user.email });
    return next();
  });

  // TEMPORARY: proves Worker errors reach Sentry
  officer.get("/sentry-test", () => {
    throw new Error("Sentry Worker test");
  });

  officer.get("/applications", async (c) => {
    return c.json({ applications: await listSubmitted(c.var.deps.pool) });
  });

  officer.get("/applications/:id", async (c) => {
    const id = c.req.param("id");
    const found = isApplicationId(id) ? await getSubmitted(c.var.deps.pool, id) : null;
    if (!found) return fail(c, 404, "NOT_FOUND", "That application doesn’t exist.");
    return c.json({ application: found });
  });

  officer.post("/applications/:id/countersign", async (c) => {
    const id = c.req.param("id");
    if (!isApplicationId(id)) return fail(c, 404, "NOT_FOUND", "That application doesn’t exist.");
    const parsed = await readJson(c, countersignSchema);
    if ("response" in parsed) return parsed.response;

    const { pool } = c.var.deps;
    const signed = await countersign(pool, id, {
      email: c.var.user.email,
      signature: parsed.data.signature,
    });
    const found = await getSubmitted(pool, id);
    if (!found) return fail(c, 404, "NOT_FOUND", "That application doesn’t exist.");
    if (!signed) {
      return fail(c, 409, "ALREADY_COUNTERSIGNED", "This application is already countersigned.", {
        application: found,
      });
    }
    return c.json({ application: found });
  });

  api.route("/application", application);
  api.route("/officer", officer);
  api.all("*", (c) => fail(c, 404, "NOT_FOUND", "Not found."));
  api.onError((error, c) => {
    // Full detail to the log, nothing to the client.
    console.error(`${c.req.method} ${c.req.path} failed:`, error);
    options.reportError?.(error, c);
    return fail(c, 500, "SERVER_ERROR", "Something went wrong on our side. Try again in a minute.");
  });

  app.route("/api", api);
  return app;
}
