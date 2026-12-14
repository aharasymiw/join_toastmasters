import * as z from "zod";

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const cents = z.coerce.number().int().min(0).max(1_000_000);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  /** Public origin of the site, e.g. https://join.evaluation.forum */
  APP_URL: z.url(),
  DATABASE_URL: z.string().min(1),
  /** Signs session cookies and keys the rate limiter. 32+ random characters. */
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  RESEND_API_KEY: optional(z.string().min(1)),
  EMAIL_FROM: z.string().min(3).default("Evaluation Forum <join@evaluation.forum>"),
  EMAIL_REPLY_TO: optional(z.email()),
  /** If set, this address is told when an application is submitted. */
  OFFICER_NOTIFY_EMAIL: optional(z.email()),
  /**
   * Club officers who may read submitted applications and countersign them,
   * comma-separated. Set it as a secret: this repository is public.
   */
  OFFICER_EMAILS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((email) => email.trim().toLowerCase())
        .filter((email) => email !== ""),
    )
    .pipe(z.array(z.email("OFFICER_EMAILS must be email addresses separated by commas"))),
  CLUB_NAME: z.string().min(1).max(80).default("Evaluation Forum"),
  CLUB_DUES_CENTS: cents.default(0),
  CLUB_NEW_MEMBER_FEE_CENTS: cents.default(0),
  /** Decides which month "now" is for pro-rated dues. */
  APP_TIME_ZONE: z.string().default("America/Denver"),
  /**
   * Header the reverse proxy sets to the real client IP (for example
   * "cf-connecting-ip"). Leave unset when clients connect directly; any header
   * a client can set itself must never be named here.
   */
  CLIENT_IP_HEADER: optional(z.string().regex(/^[a-z0-9-]+$/i)),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
});

export interface Config {
  env: "development" | "test" | "production";
  isProduction: boolean;
  appUrl: string;
  appOrigin: string;
  databaseUrl: string;
  secret: string;
  resendApiKey: string | undefined;
  emailFrom: string;
  emailReplyTo: string | undefined;
  officerNotifyEmail: string | undefined;
  /** Lower-case. Empty means nobody can open the officer page. */
  officerEmails: string[];
  club: {
    name: string;
    duesCents: number;
    newMemberFeeCents: number;
  };
  timeZone: string;
  clientIpHeader: string | undefined;
  port: number;
}

export function loadConfig(source: Record<string, unknown>): Config {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    // Names only; never echo values, they may be secrets.
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const env = parsed.data;
  const isProduction = env.NODE_ENV === "production";
  const url = new URL(env.APP_URL);

  if (isProduction && url.protocol !== "https:") {
    throw new Error("Invalid configuration: APP_URL must be https in production");
  }
  if (isProduction && !env.RESEND_API_KEY) {
    throw new Error("Invalid configuration: RESEND_API_KEY is required in production");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: env.APP_TIME_ZONE });
  } catch {
    throw new Error("Invalid configuration: APP_TIME_ZONE is not a valid IANA time zone");
  }

  return {
    env: env.NODE_ENV,
    isProduction,
    appUrl: url.origin,
    appOrigin: url.origin,
    databaseUrl: env.DATABASE_URL,
    secret: env.BETTER_AUTH_SECRET,
    resendApiKey: env.RESEND_API_KEY,
    emailFrom: env.EMAIL_FROM,
    emailReplyTo: env.EMAIL_REPLY_TO,
    officerNotifyEmail: env.OFFICER_NOTIFY_EMAIL,
    officerEmails: env.OFFICER_EMAILS,
    club: {
      name: env.CLUB_NAME,
      duesCents: env.CLUB_DUES_CENTS,
      newMemberFeeCents: env.CLUB_NEW_MEMBER_FEE_CENTS,
    },
    timeZone: env.APP_TIME_ZONE,
    clientIpHeader: env.CLIENT_IP_HEADER?.toLowerCase(),
    port: env.PORT,
  };
}
