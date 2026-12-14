import * as z from "zod";
import { MEMBERSHIP_TYPES } from "./fees.ts";
import { STATE_CODES, STATE_TAX, isStateCode, zipMatchesState } from "./tax.ts";

/**
 * One schema file, used twice: in the browser for immediate feedback, and on
 * the server as the actual gate. Client-side validation is a courtesy; nothing
 * is trusted until the server has parsed it with these same schemas.
 */

// Same order as Toastmasters' own Add Membership form, so an officer copying
// an application across sees the options where they expect them.
export const GENDERS = ["female", "male", "decline", "non_binary"] as const;
export type Gender = (typeof GENDERS)[number];

export const GENDER_LABELS: Record<Gender, string> = {
  female: "Female",
  male: "Male",
  decline: "Decline to respond",
  non_binary: "Non-binary",
};

export const OTP_LENGTH = 6;

/**
 * Field length limits. Where Toastmasters' own Add Membership form is stricter
 * than ours used to be (email, organization, city), we match it, so an officer
 * can copy every answer across without trimming. The database CHECKs allow at
 * least these numbers.
 */
export const LIMITS = {
  email: 100,
  name: 50,
  organization: 35,
  addressLine: 35, // "limit 35 characters" on the paper form
  city: 35,
  postalCode: 10,
  phone: 25,
  transferDate: 7,
  clubName: 80,
  clubNumber: 8,
  clubCity: 50,
  memberNumber: 13,
  sponsorName: 100,
  signature: 100,
} as const;

/* ---------- text hygiene ---------- */

/** NFC-normalise, turn every run of whitespace into one space, trim. */
function clean(value: string): string {
  return value.normalize("NFC").replace(/\s+/gu, " ").trim();
}

// Allow-lists. Letters and marks from any script, never Latin-only.
const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;
const OPTIONAL_NAME_RE = /^([\p{L}\p{M}][\p{L}\p{M} .'’-]*)?$/u;
const PLACE_RE = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;
const ADDRESS_RE = /^[\p{L}\p{M}\p{N} .,'’#/&-]*$/u;
const ORG_RE = /^[\p{L}\p{M}\p{N} .,'’#/&()-]*$/u;
const ZIP_RE = /^\d{5}(-\d{4})?$/;
const PHONE_CHARS_RE = /^[\d ().+-]*$/;
const TRANSFER_DATE_RE = /^(0[1-9]|1[0-2])\/(\d{4})$/;
const CLUB_NUMBER_RE = /^(\d{1,8})?$/;
const MEMBER_NUMBER_RE = /^((PN-)?\d{1,10})?$/;
// Control and invisible formatting characters have no business in any field.
const UNSAFE_CHARS_RE = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/u;

/** Toastmasters was founded in 1924; no transfer predates it. */
const FIRST_YEAR = 1924;

const NAME_CHARS = "Use letters, spaces, hyphens, apostrophes, and periods only.";

function text(opts: { required?: string; max: number; pattern: RegExp; patternMessage: string }) {
  let inner = z.string().max(opts.max, `Keep this to ${opts.max} characters or fewer.`);
  if (opts.required) inner = inner.min(1, opts.required);
  return z
    .string()
    .max(opts.max * 4 + 16, `Keep this to ${opts.max} characters or fewer.`)
    .transform(clean)
    .pipe(inner.regex(opts.pattern, opts.patternMessage));
}

/** US (NANP) phone → "+1XXXXXXXXXX", or "" when left blank. */
const phone = z
  .string()
  .max(LIMITS.phone, "That phone number is too long.")
  .transform(clean)
  .pipe(
    z
      .string()
      .regex(PHONE_CHARS_RE, "Use digits only, for example 555-234-5678.")
      .transform((value, ctx) => {
        if (value === "") return "";
        let digits = value.replace(/\D/g, "");
        if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
        if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) {
          ctx.addIssue({
            code: "custom",
            message: "Enter a 10-digit US phone number, for example 555-234-5678.",
          });
          return z.NEVER;
        }
        return `+1${digits}`;
      }),
  );

/* ---------- sign-in ---------- */

export const emailSchema = z
  .string("Enter your email address.")
  .max(LIMITS.email, "That email address is too long.")
  .transform((value) => value.trim().toLowerCase())
  .pipe(z.email("Enter a valid email address, like name@example.com."));

export const otpSchema = z
  .string("Enter the code from your email.")
  .transform((value) => value.replace(/\s/g, ""))
  .pipe(z.string().regex(/^\d{6}$/, `Enter the ${OTP_LENGTH}-digit code from your email.`));

export const sendCodeSchema = z.strictObject({ email: emailSchema });
export const verifyCodeSchema = z.strictObject({ email: emailSchema, otp: otpSchema });

/* ---------- the application ---------- */

/** What the form holds while it is being filled in: strings and booleans. */
export interface FormValues {
  clubNumber: string;
  clubCity: string;
  assistiveTechnology: boolean;
  gender: Gender | "";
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
  membershipType: (typeof MEMBERSHIP_TYPES)[number];
  transferDate: string;
  previousClubName: string;
  previousClubNumber: string;
  memberNumber: string;
  sponsorName: string;
  contactMail: boolean;
  contactEmail: boolean;
  contactPhone: boolean;
  noNonEssentialContact: boolean;
}

/** Agreement fields are asked fresh at submission and never stored in a draft. */
export interface SignatureValues {
  agreeToTerms: boolean;
  certifyAdult: boolean;
  signature: string;
}

export type SubmissionValues = FormValues & SignatureValues;

export const EMPTY_FORM: FormValues = {
  clubNumber: "",
  clubCity: "",
  assistiveTechnology: false,
  // Toastmasters requires an answer; this one is the least presumptuous default.
  gender: "decline",
  lastName: "",
  firstName: "",
  middleName: "",
  organization: "",
  addressLine1: "",
  addressLine2: "",
  city: "",
  state: "",
  postalCode: "",
  homePhone: "",
  mobilePhone: "",
  membershipType: "new",
  transferDate: "",
  previousClubName: "",
  previousClubNumber: "",
  memberNumber: "",
  sponsorName: "",
  contactMail: false,
  contactEmail: false,
  contactPhone: false,
  noNonEssentialContact: false,
};

export const EMPTY_SIGNATURE: SignatureValues = {
  agreeToTerms: false,
  certifyAdult: false,
  signature: "",
};

/**
 * Drafts are allowed to be incomplete, so this checks type, length and
 * character safety but not completeness or format.
 */
function draftText(max: number) {
  return z
    .string()
    .max(max * 4 + 16)
    .transform(clean)
    .pipe(
      z
        .string()
        .max(max, `Keep this to ${max} characters or fewer.`)
        .refine((value) => !UNSAFE_CHARS_RE.test(value), "Remove the unsupported characters."),
    );
}

export const draftSchema = z.strictObject({
  clubNumber: draftText(LIMITS.clubNumber),
  clubCity: draftText(LIMITS.clubCity),
  assistiveTechnology: z.boolean(),
  gender: z.enum(["", ...GENDERS]),
  lastName: draftText(LIMITS.name),
  firstName: draftText(LIMITS.name),
  middleName: draftText(LIMITS.name),
  organization: draftText(LIMITS.organization),
  addressLine1: draftText(LIMITS.addressLine),
  addressLine2: draftText(LIMITS.addressLine),
  city: draftText(LIMITS.city),
  state: z.enum(["", ...STATE_CODES]),
  postalCode: draftText(LIMITS.postalCode),
  homePhone: draftText(LIMITS.phone),
  mobilePhone: draftText(LIMITS.phone),
  membershipType: z.enum(MEMBERSHIP_TYPES),
  transferDate: draftText(LIMITS.transferDate),
  previousClubName: draftText(LIMITS.clubName),
  previousClubNumber: draftText(LIMITS.clubNumber),
  memberNumber: draftText(LIMITS.memberNumber),
  sponsorName: draftText(LIMITS.sponsorName),
  contactMail: z.boolean(),
  contactEmail: z.boolean(),
  contactPhone: z.boolean(),
  noNonEssentialContact: z.boolean(),
}) satisfies z.ZodType<FormValues, unknown>;

/** Digits only, without a leading US country code, for comparing two numbers. */
function phoneDigits(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

/**
 * Rules that involve more than one answer. Kept as a plain function because
 * Zod skips object-level refinements while any single field is still invalid,
 * and the browser should not have to wait for a perfect form to say "that ZIP
 * code isn't in Texas". Never assumes its input is well-formed.
 */
function crossFieldIssues(raw: Record<string, unknown>): Array<[keyof SubmissionValues, string]> {
  const str = (key: keyof SubmissionValues) => {
    const value = raw[key];
    return typeof value === "string" ? clean(value) : "";
  };
  const issues: Array<[keyof SubmissionValues, string]> = [];

  const state = str("state");
  const zip = str("postalCode");
  if (isStateCode(state) && ZIP_RE.test(zip) && !zipMatchesState(zip, state)) {
    issues.push([
      "postalCode",
      `That ZIP code isn’t in ${STATE_TAX[state].name}. Check the ZIP code and state.`,
    ]);
  }

  if (str("homePhone") === "" && str("mobilePhone") === "") {
    issues.push(["mobilePhone", "Enter at least one phone number."]);
  }

  // Toastmasters' form refuses the same number in both boxes.
  const home = phoneDigits(str("homePhone"));
  if (home !== "" && home === phoneDigits(str("mobilePhone"))) {
    issues.push([
      "homePhone",
      "Your home number is the same as your mobile number. Leave home blank, or enter a different number.",
    ]);
  }

  if (
    raw.noNonEssentialContact === true &&
    (raw.contactMail === true || raw.contactEmail === true || raw.contactPhone === true)
  ) {
    issues.push([
      "noNonEssentialContact",
      "Choose contact methods, or choose no non-essential contact, but not both.",
    ]);
  }

  // The four membership-history fields are all required for a transfer and
  // optional for dual, reinstated and renewing members.
  if (raw.membershipType === "transfer") {
    if (str("transferDate") === "") {
      issues.push(["transferDate", "Enter the transfer date as MM/YYYY."]);
    }
    if (str("previousClubName") === "") {
      issues.push(["previousClubName", "Enter the name of the club you’re transferring from."]);
    }
    if (str("previousClubNumber") === "") {
      issues.push(["previousClubNumber", "Enter the previous club’s number."]);
    }
    if (str("memberNumber") === "") {
      issues.push(["memberNumber", "Enter your member number."]);
    }
  }
  return issues;
}

const MUST_AGREE = "Check this box to continue.";

/** The complete, strict application. Everything the server stores passes this. */
export const submissionSchema = z
  .strictObject({
    // On the paper form a club officer fills these in; here the applicant does.
    clubNumber: z
      .string()
      .max(LIMITS.clubNumber * 2)
      .transform(clean)
      .pipe(
        z
          .string()
          .min(1, "Enter the club number.")
          .regex(CLUB_NUMBER_RE, "Club numbers are 1 to 8 digits."),
      ),
    clubCity: text({
      required: "Enter the club’s city.",
      max: LIMITS.clubCity,
      pattern: NAME_RE,
      patternMessage: NAME_CHARS,
    }),
    assistiveTechnology: z.boolean(),
    gender: z.enum(GENDERS, "Choose an option, or choose “Decline to respond”."),
    lastName: text({
      required: "Enter your last name.",
      max: LIMITS.name,
      pattern: NAME_RE,
      patternMessage: NAME_CHARS,
    }),
    firstName: text({
      required: "Enter your first name.",
      max: LIMITS.name,
      pattern: NAME_RE,
      patternMessage: NAME_CHARS,
    }),
    middleName: text({ max: LIMITS.name, pattern: OPTIONAL_NAME_RE, patternMessage: NAME_CHARS }),
    organization: text({
      max: LIMITS.organization,
      pattern: ORG_RE,
      patternMessage: "Use letters, numbers, and basic punctuation only.",
    }),
    addressLine1: text({
      required: "Enter your street address.",
      max: LIMITS.addressLine,
      pattern: ADDRESS_RE,
      patternMessage: "Use letters, numbers, and . , # / & - only.",
    }),
    addressLine2: text({
      max: LIMITS.addressLine,
      pattern: ADDRESS_RE,
      patternMessage: "Use letters, numbers, and . , # / & - only.",
    }),
    city: text({
      required: "Enter your city.",
      max: LIMITS.city,
      pattern: PLACE_RE,
      patternMessage: NAME_CHARS,
    }),
    state: z.enum(STATE_CODES, "Choose your state."),
    postalCode: z
      .string()
      .max(LIMITS.postalCode * 2)
      .transform(clean)
      .pipe(
        z
          .string()
          .min(1, "Enter your ZIP code.")
          .regex(ZIP_RE, "Enter a 5-digit ZIP code, or ZIP+4 like 80112-1234."),
      ),
    homePhone: phone,
    mobilePhone: phone,
    membershipType: z.enum(MEMBERSHIP_TYPES, "Choose a membership type."),
    transferDate: z
      .string()
      .max(LIMITS.transferDate * 2)
      .transform(clean)
      .pipe(
        z.string().refine((value) => {
          if (value === "") return true;
          const match = TRANSFER_DATE_RE.exec(value);
          if (!match) return false;
          const year = Number(match[2]);
          return year >= FIRST_YEAR && year <= new Date().getUTCFullYear() + 1;
        }, "Enter a real month and year as MM/YYYY, for example 12/2026."),
      ),
    previousClubName: text({
      max: LIMITS.clubName,
      pattern: ORG_RE,
      patternMessage: "Use letters, numbers, and basic punctuation only.",
    }),
    previousClubNumber: z
      .string()
      .max(LIMITS.clubNumber * 2)
      .transform(clean)
      .pipe(z.string().regex(CLUB_NUMBER_RE, "Club numbers are 1 to 8 digits.")),
    memberNumber: z
      .string()
      .max(LIMITS.memberNumber * 2)
      .transform((value) => clean(value).toUpperCase())
      .pipe(
        z
          .string()
          .regex(MEMBER_NUMBER_RE, "Member numbers are digits, optionally starting with PN-."),
      ),
    sponsorName: text({
      max: LIMITS.sponsorName,
      pattern: ORG_RE,
      patternMessage: "Use letters, numbers, and basic punctuation only.",
    }),
    contactMail: z.boolean(),
    contactEmail: z.boolean(),
    contactPhone: z.boolean(),
    noNonEssentialContact: z.boolean(),
    agreeToTerms: z.literal(true, MUST_AGREE),
    certifyAdult: z.literal(true, MUST_AGREE),
    signature: text({
      required: "Type your full name to sign.",
      max: LIMITS.signature,
      pattern: NAME_RE,
      patternMessage: NAME_CHARS,
    }),
  })
  .superRefine((value, ctx) => {
    for (const [field, message] of crossFieldIssues(value)) {
      ctx.addIssue({ code: "custom", path: [field], message });
    }
  })
  .transform((value) =>
    // A new member has no membership history, whatever the client sent.
    value.membershipType === "new"
      ? {
          ...value,
          transferDate: "",
          previousClubName: "",
          previousClubNumber: "",
          memberNumber: "",
        }
      : value,
  );

export type Submission = z.output<typeof submissionSchema>;

export type FieldErrors = Partial<Record<keyof SubmissionValues, string>>;

/** First message per field, in schema order. */
export function fieldErrors(error: z.ZodError): FieldErrors {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === "string" && !(key in out)) out[key] = issue.message;
  }
  return out as FieldErrors;
}

export function validateSubmission(values: SubmissionValues): FieldErrors {
  const result = submissionSchema.safeParse(values);
  const errors = result.success ? {} : fieldErrors(result.error);
  // Add the cross-field rules Zod may have skipped; a field's own error wins.
  for (const [field, message] of crossFieldIssues({ ...values })) {
    errors[field] ??= message;
  }
  return errors;
}
