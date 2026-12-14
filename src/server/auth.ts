import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins";
import type { Pool } from "pg";
import { OTP_LENGTH } from "../shared/schema.ts";
import type { Config } from "./config.ts";
import { codeEmail, type Mailer } from "./email.ts";
import type { RateLimiter } from "./rate-limit.ts";

/** A code is good for ten minutes… */
export const CODE_TTL_SECONDS = 10 * 60;
/** …or five wrong guesses, whichever comes first. Then it is dead. */
export const CODE_MAX_ATTEMPTS = 5;
/** Sessions end after an hour without activity. */
export const SESSION_IDLE_SECONDS = 60 * 60;

/**
 * The app sets this header itself, from the connection or the trusted proxy
 * header, after deleting whatever the client sent. See app.ts.
 */
export const INTERNAL_IP_HEADER = "x-ef-client-ip";

export function createAuth(deps: {
  config: Config;
  pool: Pool;
  mailer: Mailer;
  limiter: RateLimiter;
}) {
  const { config, pool, mailer, limiter } = deps;

  return betterAuth({
    appName: config.club.name,
    baseURL: config.appUrl,
    basePath: "/api/auth",
    secret: config.secret,
    database: pool,
    trustedOrigins: [config.appOrigin],
    telemetry: { enabled: false },

    // Email codes are the only way in. No passwords exist to leak or reuse.
    emailAndPassword: { enabled: false },

    session: {
      expiresIn: SESSION_IDLE_SECONDS,
      // Slide the expiry forward at most every five minutes of activity.
      updateAge: 5 * 60,
    },

    // Second layer behind the limits in app.ts, using the same shared store.
    rateLimit: {
      enabled: true,
      window: 60,
      max: 60,
      customStorage: {
        consume: (key, rule) => limiter.consume("auth", key, rule),
      },
    },

    advanced: {
      cookiePrefix: "ef",
      useSecureCookies: config.isProduction,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "strict",
        secure: config.isProduction,
        path: "/",
      },
      ipAddress: { ipAddressHeaders: [INTERNAL_IP_HEADER] },
    },

    plugins: [
      emailOTP({
        otpLength: OTP_LENGTH,
        expiresIn: CODE_TTL_SECONDS,
        allowedAttempts: CODE_MAX_ATTEMPTS,
        // Only a hash is stored; a database leak does not leak live codes.
        storeOTP: "hashed",
        // Asking again always replaces the previous code.
        resendStrategy: "rotate",
        // better-auth's own per-IP limit on the code endpoints (default 3 a
        // minute). Raised so a shared venue network is not locked out; the
        // per-address limits in rate-limit.ts are the strict ones.
        rateLimit: { window: 60, max: 10 },
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== "sign-in") throw new Error(`Unsupported code type: ${type}`);
          const message = codeEmail({
            code: otp,
            minutes: CODE_TTL_SECONDS / 60,
            clubName: config.club.name,
          });
          await mailer.send({ to: email, ...message });
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
