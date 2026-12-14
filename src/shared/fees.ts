import { STATE_TAX, isStateCode } from "./tax.ts";

/** All money is integer US cents. */
export const NEW_MEMBER_FEE_CENTS = 2500;

/**
 * Pro-rated membership dues by start month (1 = January), from the
 * "DISTRICTED" column of the Toastmasters membership application.
 * Dues periods begin in October and April.
 */
export const DUES_TIERS = [
  { months: [10, 4], cents: 7200 },
  { months: [11, 5], cents: 6000 },
  { months: [12, 6], cents: 4800 },
  { months: [1, 7], cents: 3600 },
  { months: [2, 8], cents: 2400 },
  { months: [3, 9], cents: 1200 },
] as const;

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export const MEMBERSHIP_TYPES = ["new", "dual", "transfer", "reinstated", "renewing"] as const;
export type MembershipType = (typeof MEMBERSHIP_TYPES)[number];

export const MEMBERSHIP_TYPE_LABELS: Record<MembershipType, string> = {
  new: "New",
  dual: "Dual",
  transfer: "Transfer",
  reinstated: "Reinstated (break in membership)",
  renewing: "Renewing (no break in membership)",
};

export interface Period {
  /** 1–12 */
  month: number;
  year: number;
}

/** The calendar month "now" falls in, in the club's time zone. */
export function currentPeriod(now: Date, timeZone: string): Period {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  return { month, year };
}

/** Today's date as MM/DD/YYYY in the club's time zone. */
export function todayLabel(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function duesForMonth(month: number): number {
  const tier = DUES_TIERS.find((t) => t.months.some((m) => m === month));
  if (!tier) throw new RangeError(`Invalid month: ${month}`);
  return tier.cents;
}

export interface FeeInput {
  membershipType: MembershipType;
  /** Two-letter state of residence; anything unknown is treated as "no tax yet". */
  state: string;
  month: number;
  clubNewMemberFeeCents: number;
  clubDuesCents: number;
}

export interface FeeBreakdown {
  newMemberFeeCents: number;
  duesCents: number;
  /** Thousandths of a percent: 6.25% = 6250. */
  taxRate: number;
  taxableCents: number;
  salesTaxCents: number;
  totalInternationalCents: number;
  clubNewMemberFeeCents: number;
  clubDuesCents: number;
  totalClubCents: number;
}

/**
 * The single source of truth for money. Runs in the browser for the live
 * preview and again on the server at submission; only the server's result is
 * stored.
 */
export function computeFees(input: FeeInput): FeeBreakdown {
  // Line 1: "Paid only by new members".
  const newMemberFeeCents = input.membershipType === "new" ? NEW_MEMBER_FEE_CENTS : 0;
  // Line 2: pro-rated from the start month.
  const duesCents = duesForMonth(input.month);

  // Line 3: sales tax, by state of residence.
  const tax = isStateCode(input.state) ? STATE_TAX[input.state] : undefined;
  const taxRate = tax?.rate ?? 0;
  const taxableCents = (tax?.newMemberFee ? newMemberFeeCents : 0) + (tax?.dues ? duesCents : 0);
  // Round half up to the cent. Integer math: cents × (rate / 100,000).
  const salesTaxCents = Math.floor((taxableCents * taxRate + 50_000) / 100_000);

  // Line 4: total of 1, 2, and 3.
  const totalInternationalCents = newMemberFeeCents + duesCents + salesTaxCents;

  // Club worksheet. The club new member fee is also only for new members.
  const clubNewMemberFeeCents = input.membershipType === "new" ? input.clubNewMemberFeeCents : 0;
  const clubDuesCents = input.clubDuesCents;

  return {
    newMemberFeeCents,
    duesCents,
    taxRate,
    taxableCents,
    salesTaxCents,
    totalInternationalCents,
    clubNewMemberFeeCents,
    clubDuesCents,
    totalClubCents: totalInternationalCents + clubNewMemberFeeCents + clubDuesCents,
  };
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function formatRate(rate: number): string {
  // 6250 -> "6.25", 4000 -> "4", 6875 -> "6.875"
  return String(rate / 1000);
}
