import type { Pool } from "pg";
import type { OfficerApplication, OfficerListItem } from "../shared/officer.ts";

/**
 * Everything a club officer reads or writes. Officers are named by email in
 * OFFICER_EMAILS; they sign in with the same emailed code as applicants.
 * Only submitted applications are ever shown: drafts belong to the applicant.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isApplicationId(value: string): boolean {
  return UUID_RE.test(value);
}

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);

export async function listSubmitted(pool: Pool): Promise<OfficerListItem[]> {
  const { rows } = await pool.query(
    `SELECT id, submitted_at, first_name, last_name, membership_type, officer_signed_at
       FROM application
      WHERE status = 'submitted'
      ORDER BY submitted_at DESC
      LIMIT 500`,
  );
  return rows.map((row) => ({
    id: row.id,
    submittedAt: (row.submitted_at as Date).toISOString(),
    firstName: row.first_name,
    lastName: row.last_name,
    membershipType: row.membership_type,
    officerSignedAt: iso(row.officer_signed_at),
  }));
}

export async function getSubmitted(pool: Pool, id: string): Promise<OfficerApplication | null> {
  const { rows } = await pool.query(
    `SELECT *,
            EXTRACT(MONTH FROM membership_start)::int AS start_month,
            EXTRACT(YEAR FROM membership_start)::int AS start_year
       FROM application
      WHERE id = $1 AND status = 'submitted'`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  const text = (value: string | null) => value ?? "";
  return {
    id: row.id,
    email: row.email,
    submittedAt: (row.submitted_at as Date).toISOString(),
    clubNumber: text(row.club_number),
    clubCity: text(row.club_city),
    assistiveTechnology: row.assistive_technology === true,
    gender: row.gender,
    lastName: text(row.last_name),
    firstName: text(row.first_name),
    middleName: text(row.middle_name),
    organization: text(row.organization),
    addressLine1: text(row.address_line1),
    addressLine2: text(row.address_line2),
    city: text(row.city),
    state: text(row.state),
    postalCode: text(row.postal_code),
    homePhone: text(row.home_phone),
    mobilePhone: text(row.mobile_phone),
    membershipType: row.membership_type,
    transferDate: text(row.transfer_date),
    previousClubName: text(row.previous_club_name),
    previousClubNumber: text(row.previous_club_number),
    memberNumber: text(row.member_number),
    sponsorName: text(row.sponsor_name),
    contactMail: row.contact_mail === true,
    contactEmail: row.contact_email === true,
    contactPhone: row.contact_phone === true,
    noNonEssentialContact: row.no_non_essential_contact === true,
    fees: {
      period: { month: row.start_month, year: row.start_year },
      newMemberFeeCents: row.new_member_fee_cents,
      duesCents: row.dues_cents,
      salesTaxCents: row.sales_tax_cents,
      totalInternationalCents: row.total_international_cents,
      totalClubCents: row.total_club_cents,
    },
    memberSignature: { name: row.signature_name, signedAt: iso(row.signed_at) ?? "" },
    officerSignature: row.officer_signed_at
      ? {
          name: row.officer_signature_name,
          email: row.officer_email,
          signedAt: iso(row.officer_signed_at) ?? "",
        }
      : null,
  };
}

/**
 * Record the officer's countersignature once. Returns false when the
 * application does not exist or was already countersigned, so a second
 * officer (or a double-click) cannot overwrite the first signature.
 */
export async function countersign(
  pool: Pool,
  id: string,
  officer: { email: string; signature: string },
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE application
        SET officer_signature_name = $2, officer_email = $3, officer_signed_at = now()
      WHERE id = $1 AND status = 'submitted' AND officer_signed_at IS NULL`,
    [id, officer.signature, officer.email],
  );
  return (rowCount ?? 0) === 1;
}
