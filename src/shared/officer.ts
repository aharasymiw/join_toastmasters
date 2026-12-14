import * as z from "zod";
import { toAscii } from "./ascii.ts";
import { MEMBERSHIP_TYPE_LABELS, type MembershipType, type Period } from "./fees.ts";
import { GENDER_LABELS, LIMITS, type Gender } from "./schema.ts";
import { STATE_TAX, isStateCode } from "./tax.ts";

/** One row of the officer's list. */
export interface OfficerListItem {
  id: string;
  submittedAt: string;
  firstName: string;
  lastName: string;
  membershipType: MembershipType;
  officerSignedAt: string | null;
}

/** A submitted application, as a club officer sees it. */
export interface OfficerApplication {
  id: string;
  email: string;
  submittedAt: string;
  clubNumber: string;
  clubCity: string;
  assistiveTechnology: boolean;
  gender: Gender;
  lastName: string;
  firstName: string;
  middleName: string;
  organization: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
  homePhone: string;
  mobilePhone: string;
  membershipType: MembershipType;
  transferDate: string;
  previousClubName: string;
  previousClubNumber: string;
  memberNumber: string;
  sponsorName: string;
  contactMail: boolean;
  contactEmail: boolean;
  contactPhone: boolean;
  noNonEssentialContact: boolean;
  fees: {
    period: Period;
    newMemberFeeCents: number;
    duesCents: number;
    salesTaxCents: number;
    totalInternationalCents: number;
    totalClubCents: number;
  };
  memberSignature: { name: string; signedAt: string };
  officerSignature: { name: string; email: string; signedAt: string } | null;
}

const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;

export const countersignSchema = z.strictObject({
  signature: z
    .string("Type your full name to sign.")
    .max(LIMITS.signature * 4)
    .transform((value) => value.normalize("NFC").replace(/\s+/gu, " ").trim())
    .pipe(
      z
        .string()
        .min(1, "Type your full name to sign.")
        .max(LIMITS.signature, `Keep this to ${LIMITS.signature} characters or fewer.`)
        .regex(NAME_RE, "Use letters, spaces, hyphens, apostrophes, and periods only."),
    ),
  certify: z.literal(true, "Check this box to countersign."),
});

/** "+16125550147" → "(612) 555-0147", the format Toastmasters' form shows. */
export function formatPhone(value: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(value);
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : value;
}

export interface ClubCentralRow {
  /** The label on Toastmasters' Add Membership form. */
  label: string;
  /** What the applicant gave, exactly. Empty when they left it blank. */
  value: string;
  /**
   * Plain-ASCII text to paste, for free-text fields. Absent for choices, which
   * the officer clicks rather than pastes.
   */
  copy?: string;
  /** Part of the answer has no plain-letter spelling; ask the applicant. */
  lossy?: boolean;
}

const yesNo = (value: boolean) => (value ? "Yes" : "No");

/**
 * The application in the order of Toastmasters' Add Membership form, so an
 * officer can work down both screens together.
 */
export function clubCentralRows(app: OfficerApplication): ClubCentralRow[] {
  const text = (label: string, value: string): ClubCentralRow => {
    const ascii = toAscii(value);
    return { label, value, copy: ascii.text, lossy: ascii.lossy };
  };
  const choice = (label: string, value: string): ClubCentralRow => ({ label, value });
  const stateName = isStateCode(app.state) ? STATE_TAX[app.state].name : app.state;
  const optedOut = app.noNonEssentialContact;

  return [
    choice(
      "Is the applicant new to Toastmasters International?",
      app.membershipType === "new"
        ? "Yes, New Member"
        : `No, Dual/Reinstated Member (${MEMBERSHIP_TYPE_LABELS[app.membershipType]})`,
    ),
    text("Last Name (Surname)", app.lastName),
    text("First Name", app.firstName),
    text("Middle Name", app.middleName),
    choice("Gender", GENDER_LABELS[app.gender] ?? ""),
    text("Mobile Phone", formatPhone(app.mobilePhone)),
    text("Home Phone", formatPhone(app.homePhone)),
    text("Primary Email", app.email),
    choice("Country/Region", "United States"),
    text("Attention / In Care Of", app.organization),
    text("Address Line 1", app.addressLine1),
    text("Address Line 2", app.addressLine2),
    text("City", app.city),
    choice("State/Province/Region", stateName),
    text("ZIP/Postal Code", app.postalCode),
    text("Sponsor Information", app.sponsorName),
    choice("Contact by Email", yesNo(!optedOut && app.contactEmail)),
    choice("Contact by Mail", yesNo(!optedOut && app.contactMail)),
    choice("Contact by Phone", yesNo(!optedOut && app.contactPhone)),
    choice("Relies on assistive technology", yesNo(app.assistiveTechnology)),
  ];
}
