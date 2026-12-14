/**
 * Sales tax ESTIMATE table, keyed by the applicant's state of residence.
 *
 * ⚠️  VERIFY BEFORE LAUNCH, AND RE-VERIFY AT LEAST QUARTERLY.
 *
 * What this is:
 *   - `rate` is the STATE-LEVEL base sales tax rate only, in thousandths of a
 *     percent (7.25% = 7250). City / county / special-district rates are NOT
 *     included. The US has 10,000+ tax jurisdictions and they do not follow ZIP
 *     code boundaries, so an exact local rate needs a street-address lookup from
 *     a tax service (Avalara, TaxJar, Stripe Tax). `computeFees` in
 *     src/shared/fees.ts is the single place a looked-up rate would replace
 *     this table.
 *   - `newMemberFee` says whether the US$25 new member fee is treated as taxable
 *     in that state. Toastmasters International says the fee is taxable "in some
 *     states" because it unlocks digital content, and that it only collects where
 *     it is registered. Its per-state list is an interactive map we could not
 *     read programmatically, so the flags below are a best-knowledge seed:
 *     states that both tax digital products broadly AND appear on TI's list of
 *     states where it collects sales tax.
 *   - `dues` says whether the semi-annual membership dues are taxable. TI says
 *     "some states" tax dues but does not name them; seeded as false everywhere.
 *
 * Source of truth: https://www.toastmasters.org/membership/leadership/tax-and-legal-resources/tax-rates
 * Questions: taxquestions@toastmasters.org
 *
 * The amount this app shows is an estimate. Toastmasters International computes
 * the final tax when a club officer submits the application through Club Central.
 */

export const TAX_TABLE_VERSION = "2026-12-seed-unverified";

export interface StateTax {
  name: string;
  /** State base rate in thousandths of a percent: 6.25% = 6250. */
  rate: number;
  /** Is the new member fee taxable for residents of this state? */
  newMemberFee: boolean;
  /** Are membership dues taxable for residents of this state? */
  dues: boolean;
}

const none = { newMemberFee: false, dues: false } as const;
const feeOnly = { newMemberFee: true, dues: false } as const;

export const STATE_TAX = {
  AL: { name: "Alabama", rate: 4000, ...none },
  AK: { name: "Alaska", rate: 0, ...none },
  AZ: { name: "Arizona", rate: 5600, ...none },
  AR: { name: "Arkansas", rate: 6500, ...none },
  CA: { name: "California", rate: 7250, ...none },
  CO: { name: "Colorado", rate: 2900, ...feeOnly },
  CT: { name: "Connecticut", rate: 6350, ...none },
  DE: { name: "Delaware", rate: 0, ...none },
  DC: { name: "District of Columbia", rate: 6000, ...none },
  FL: { name: "Florida", rate: 6000, ...none },
  GA: { name: "Georgia", rate: 4000, ...none },
  HI: { name: "Hawaii", rate: 4000, ...feeOnly },
  ID: { name: "Idaho", rate: 6000, ...none },
  IL: { name: "Illinois", rate: 6250, ...none },
  IN: { name: "Indiana", rate: 7000, ...none },
  IA: { name: "Iowa", rate: 6000, ...none },
  KS: { name: "Kansas", rate: 6500, ...none },
  KY: { name: "Kentucky", rate: 6000, ...none },
  LA: { name: "Louisiana", rate: 5000, ...feeOnly },
  ME: { name: "Maine", rate: 5500, ...none },
  MD: { name: "Maryland", rate: 6000, ...none },
  MA: { name: "Massachusetts", rate: 6250, ...none },
  MI: { name: "Michigan", rate: 6000, ...none },
  MN: { name: "Minnesota", rate: 6875, ...none },
  MS: { name: "Mississippi", rate: 7000, ...none },
  MO: { name: "Missouri", rate: 4225, ...none },
  MT: { name: "Montana", rate: 0, ...none },
  NE: { name: "Nebraska", rate: 5500, ...none },
  NV: { name: "Nevada", rate: 6850, ...none },
  NH: { name: "New Hampshire", rate: 0, ...none },
  NJ: { name: "New Jersey", rate: 6625, ...none },
  NM: { name: "New Mexico", rate: 4875, ...none },
  NY: { name: "New York", rate: 4000, ...none },
  NC: { name: "North Carolina", rate: 4750, ...none },
  ND: { name: "North Dakota", rate: 5000, ...none },
  OH: { name: "Ohio", rate: 5750, ...none },
  OK: { name: "Oklahoma", rate: 4500, ...none },
  OR: { name: "Oregon", rate: 0, ...none },
  PA: { name: "Pennsylvania", rate: 6000, ...feeOnly },
  RI: { name: "Rhode Island", rate: 7000, ...none },
  SC: { name: "South Carolina", rate: 6000, ...none },
  SD: { name: "South Dakota", rate: 4200, ...none },
  TN: { name: "Tennessee", rate: 7000, ...none },
  TX: { name: "Texas", rate: 6250, ...feeOnly },
  UT: { name: "Utah", rate: 6100, ...none },
  VT: { name: "Vermont", rate: 6000, ...none },
  VA: { name: "Virginia", rate: 5300, ...none },
  WA: { name: "Washington", rate: 6500, ...feeOnly },
  WV: { name: "West Virginia", rate: 6000, ...none },
  WI: { name: "Wisconsin", rate: 5000, ...none },
  WY: { name: "Wyoming", rate: 4000, ...none },
} as const satisfies Record<string, StateTax>;

export type StateCode = keyof typeof STATE_TAX;

export const STATE_CODES = Object.keys(STATE_TAX) as [StateCode, ...StateCode[]];

export function isStateCode(value: string): value is StateCode {
  return Object.hasOwn(STATE_TAX, value);
}

/**
 * First digit(s) a ZIP code can start with for each state. A coarse sanity
 * check that catches "Texas with a 90210 ZIP"; it is not address validation.
 */
const ZIP_FIRST_DIGIT: Record<string, StateCode[]> = {
  "0": ["CT", "MA", "ME", "NH", "NJ", "NY", "RI", "VT"],
  "1": ["DE", "NY", "PA"],
  "2": ["DC", "MD", "NC", "SC", "VA", "WV"],
  "3": ["AL", "FL", "GA", "MS", "TN"],
  "4": ["IN", "KY", "MI", "OH"],
  "5": ["IA", "MN", "MT", "ND", "SD", "WI"],
  "6": ["IL", "KS", "MO", "NE"],
  "7": ["AR", "LA", "OK", "TX"],
  "8": ["AZ", "CO", "ID", "NM", "NV", "TX", "UT", "WY"],
  "9": ["AK", "CA", "HI", "OR", "WA"],
};

export function zipMatchesState(zip: string, state: string): boolean {
  const allowed = ZIP_FIRST_DIGIT[zip.charAt(0)];
  return allowed !== undefined && allowed.some((code) => code === state);
}
