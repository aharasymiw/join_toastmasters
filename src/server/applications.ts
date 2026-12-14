import type { Pool } from "pg";
import type { FeeBreakdown, Period } from "../shared/fees.ts";
import { EMPTY_FORM, type FormValues, type Submission } from "../shared/schema.ts";
import { TAX_TABLE_VERSION } from "../shared/tax.ts";

/** Unsent applications are deleted this long after their last save. */
export const DRAFT_TTL_DAYS = 30;

/**
 * Form field → column. This fixed list is the only source of column names in
 * any query below; values always travel as bound parameters ($1, $2, …), never
 * as SQL text.
 */
const TEXT_COLUMNS = {
  clubNumber: "club_number",
  clubCity: "club_city",
  gender: "gender",
  lastName: "last_name",
  firstName: "first_name",
  middleName: "middle_name",
  organization: "organization",
  addressLine1: "address_line1",
  addressLine2: "address_line2",
  city: "city",
  state: "state",
  postalCode: "postal_code",
  homePhone: "home_phone",
  mobilePhone: "mobile_phone",
  transferDate: "transfer_date",
  previousClubName: "previous_club_name",
  previousClubNumber: "previous_club_number",
  memberNumber: "member_number",
  sponsorName: "sponsor_name",
} as const satisfies Partial<Record<keyof FormValues, string>>;

const FLAG_COLUMNS = {
  assistiveTechnology: "assistive_technology",
  contactMail: "contact_mail",
  contactEmail: "contact_email",
  contactPhone: "contact_phone",
  noNonEssentialContact: "no_non_essential_contact",
} as const satisfies Partial<Record<keyof FormValues, string>>;

type TextField = keyof typeof TEXT_COLUMNS;
type FlagField = keyof typeof FLAG_COLUMNS;

const TEXT_FIELDS = Object.keys(TEXT_COLUMNS) as TextField[];
const FLAG_FIELDS = Object.keys(FLAG_COLUMNS) as FlagField[];

/** Column list and matching parameter values for the form's own fields. */
function formColumns(values: FormValues): { columns: string[]; params: unknown[] } {
  const columns: string[] = ["membership_type"];
  const params: unknown[] = [values.membershipType];
  for (const field of TEXT_FIELDS) {
    columns.push(TEXT_COLUMNS[field]);
    // Empty means "not answered"; store NULL, not an empty string.
    params.push(values[field] === "" ? null : values[field]);
  }
  for (const field of FLAG_FIELDS) {
    columns.push(FLAG_COLUMNS[field]);
    params.push(values[field]);
  }
  return { columns, params };
}

export interface FeeSnapshot extends FeeBreakdown {
  period: Period;
}

export type StoredApplication =
  | { status: "none" }
  | { status: "draft"; values: FormValues; savedAt: string; expiresAt: string }
  | {
      status: "submitted";
      submittedAt: string;
      firstName: string;
      membershipType: FormValues["membershipType"];
      fees: FeeSnapshot;
    };

export async function getApplication(pool: Pool, userId: string): Promise<StoredApplication> {
  const { rows } = await pool.query(
    `SELECT *,
            (status = 'draft' AND expires_at <= now()) AS expired,
            EXTRACT(MONTH FROM membership_start)::int AS start_month,
            EXTRACT(YEAR FROM membership_start)::int AS start_year
       FROM application WHERE user_id = $1`,
    [userId],
  );
  const row = rows[0];
  // An expired draft is gone, even if the nightly purge has not run yet.
  if (!row || row.expired) return { status: "none" };

  if (row.status === "submitted") {
    return {
      status: "submitted",
      submittedAt: (row.submitted_at as Date).toISOString(),
      firstName: row.first_name,
      membershipType: row.membership_type,
      fees: {
        period: { month: row.start_month, year: row.start_year },
        newMemberFeeCents: row.new_member_fee_cents,
        duesCents: row.dues_cents,
        taxRate: row.tax_rate_millipercent,
        taxableCents: 0,
        salesTaxCents: row.sales_tax_cents,
        totalInternationalCents: row.total_international_cents,
        clubNewMemberFeeCents: row.club_new_member_fee_cents,
        clubDuesCents: row.club_dues_cents,
        totalClubCents: row.total_club_cents,
      },
    };
  }

  const values: FormValues = { ...EMPTY_FORM, membershipType: row.membership_type };
  for (const field of TEXT_FIELDS) {
    (values[field] as string) = row[TEXT_COLUMNS[field]] ?? "";
  }
  for (const field of FLAG_FIELDS) {
    values[field] = row[FLAG_COLUMNS[field]] === true;
  }
  return {
    status: "draft",
    values,
    savedAt: (row.updated_at as Date).toISOString(),
    expiresAt: (row.expires_at as Date).toISOString(),
  };
}

/**
 * Create or overwrite the user's draft and push its expiry out 30 days.
 * Returns null if the application was already submitted (nothing is changed).
 */
export async function saveDraft(
  pool: Pool,
  user: { id: string; email: string },
  values: FormValues,
): Promise<{ savedAt: string; expiresAt: string } | null> {
  const form = formColumns(values);
  const columns = ["user_id", "email", "status", "expires_at", ...form.columns];
  const params = [user.id, user.email, ...form.params];
  // $1 user_id, $2 email, then literal status and expiry, then $3… form values.
  const placeholders = [
    "$1",
    "$2",
    "'draft'",
    `now() + make_interval(days => ${DRAFT_TTL_DAYS})`,
    ...form.columns.map((_, index) => `$${index + 3}`),
  ];
  const updates = columns
    .filter((column) => column !== "user_id")
    .map((column) => `${column} = EXCLUDED.${column}`);

  const { rows } = await pool.query<{ updated_at: Date; expires_at: Date }>(
    `INSERT INTO application AS a (${columns.join(", ")})
     VALUES (${placeholders.join(", ")})
     ON CONFLICT (user_id) DO UPDATE SET ${updates.join(", ")}
       WHERE a.status = 'draft'
     RETURNING updated_at, expires_at`,
    params,
  );
  const row = rows[0];
  if (!row) return null;
  return { savedAt: row.updated_at.toISOString(), expiresAt: row.expires_at.toISOString() };
}

/** Delete the user's draft. Submitted applications are never deleted here. */
export async function clearDraft(pool: Pool, userId: string): Promise<void> {
  await pool.query(`DELETE FROM application WHERE user_id = $1 AND status = 'draft'`, [userId]);
}

/**
 * Store the final application. Returns null if one was already submitted, so a
 * double-click or a replayed request cannot submit twice.
 */
export async function submitApplication(
  pool: Pool,
  user: { id: string; email: string },
  submission: Submission,
  fees: FeeSnapshot,
  signature: { ip: string; userAgent: string },
): Promise<{ id: string; submittedAt: string } | null> {
  const form = formColumns(submission);
  const extra: Array<[column: string, value: unknown]> = [
    ["user_id", user.id],
    ["email", user.email],
    ["membership_start", `${fees.period.year}-${String(fees.period.month).padStart(2, "0")}-01`],
    ["new_member_fee_cents", fees.newMemberFeeCents],
    ["dues_cents", fees.duesCents],
    ["tax_rate_millipercent", fees.taxRate],
    ["sales_tax_cents", fees.salesTaxCents],
    ["total_international_cents", fees.totalInternationalCents],
    ["club_new_member_fee_cents", fees.clubNewMemberFeeCents],
    ["club_dues_cents", fees.clubDuesCents],
    ["total_club_cents", fees.totalClubCents],
    ["tax_table_version", TAX_TABLE_VERSION],
    ["signature_name", submission.signature],
    ["signature_ip", signature.ip.slice(0, 64)],
    ["signature_user_agent", signature.userAgent.slice(0, 512)],
  ];
  const bound = [...extra.map(([column]) => column), ...form.columns];
  const params = [...extra.map(([, value]) => value), ...form.params];
  const literal: Array<[column: string, sql: string]> = [
    ["status", "'submitted'"],
    ["expires_at", "NULL"],
    ["signed_at", "now()"],
    ["submitted_at", "now()"],
  ];
  const columns = [...bound, ...literal.map(([column]) => column)];
  const placeholders = [
    ...bound.map((_, index) => `$${index + 1}`),
    ...literal.map(([, sql]) => sql),
  ];
  const updates = columns
    .filter((column) => column !== "user_id")
    .map((column) => `${column} = EXCLUDED.${column}`);

  const { rows } = await pool.query<{ id: string; submitted_at: Date }>(
    `INSERT INTO application AS a (${columns.join(", ")})
     VALUES (${placeholders.join(", ")})
     ON CONFLICT (user_id) DO UPDATE SET ${updates.join(", ")}
       WHERE a.status = 'draft'
     RETURNING id, submitted_at`,
    params,
  );
  const row = rows[0];
  if (!row) return null;
  return { id: row.id, submittedAt: row.submitted_at.toISOString() };
}

export async function markConfirmationSent(pool: Pool, applicationId: string): Promise<void> {
  await pool.query(`UPDATE application SET confirmation_sent_at = now() WHERE id = $1`, [
    applicationId,
  ]);
}

/**
 * Housekeeping, run daily: expired drafts, dead sessions and codes, stale
 * rate-limit rows, and people who verified an email but have had no
 * application on file for 30 days.
 */
export async function purgeExpired(pool: Pool): Promise<Record<string, number>> {
  const run = async (sql: string) => (await pool.query(sql)).rowCount ?? 0;
  const drafts = await run(
    `DELETE FROM application WHERE status = 'draft' AND expires_at <= now()`,
  );
  const sessions = await run(`DELETE FROM "session" WHERE "expiresAt" <= now()`);
  const codes = await run(`DELETE FROM "verification" WHERE "expiresAt" <= now()`);
  const limits = await run(`DELETE FROM rate_limit WHERE expires_at <= now()`);
  const users = await run(
    `DELETE FROM "user" u
      WHERE u."createdAt" <= now() - make_interval(days => ${DRAFT_TTL_DAYS})
        AND NOT EXISTS (SELECT 1 FROM application a WHERE a.user_id = u."id")
        AND NOT EXISTS (SELECT 1 FROM "session" s WHERE s."userId" = u."id")`,
  );
  return { drafts, sessions, codes, limits, users };
}
