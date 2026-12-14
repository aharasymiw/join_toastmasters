import { describe, expect, test } from "vite-plus/test";
import { computeFees, currentPeriod, duesForMonth, formatCents } from "../src/shared/fees.ts";

const base = { clubNewMemberFeeCents: 0, clubDuesCents: 0 };

describe("membership dues", () => {
  test.each([
    [10, 7200],
    [4, 7200],
    [11, 6000],
    [5, 6000],
    [12, 4800],
    [6, 4800],
    [1, 3600],
    [7, 3600],
    [2, 2400],
    [8, 2400],
    [3, 1200],
    [9, 1200],
  ])("month %i costs %i cents", (month, cents) => {
    expect(duesForMonth(month)).toBe(cents);
  });

  test("rejects a month that does not exist", () => {
    expect(() => duesForMonth(13)).toThrow(RangeError);
  });
});

describe("computeFees", () => {
  test("new member in a state that taxes the new member fee", () => {
    const fees = computeFees({ ...base, membershipType: "new", state: "TX", month: 12 });
    expect(fees).toMatchObject({
      newMemberFeeCents: 2500,
      duesCents: 4800,
      taxRate: 6250,
      salesTaxCents: 156, // 6.25% of $25.00 = $1.5625
      totalInternationalCents: 7456,
      totalClubCents: 7456,
    });
  });

  test("rounds half a cent up", () => {
    // WA: 6.5% of $25.00 = $1.625
    expect(
      computeFees({ ...base, membershipType: "new", state: "WA", month: 1 }).salesTaxCents,
    ).toBe(163);
  });

  test("no tax where the fee is not taxable, or no state is chosen", () => {
    for (const state of ["CA", "OR", ""]) {
      const fees = computeFees({ ...base, membershipType: "new", state, month: 12 });
      expect(fees.salesTaxCents).toBe(0);
      expect(fees.totalInternationalCents).toBe(7300);
    }
  });

  test("only new members pay the new member fees", () => {
    for (const membershipType of ["dual", "transfer", "reinstated", "renewing"] as const) {
      const fees = computeFees({
        membershipType,
        state: "TX",
        month: 4,
        clubNewMemberFeeCents: 1000,
        clubDuesCents: 500,
      });
      expect(fees.newMemberFeeCents).toBe(0);
      expect(fees.clubNewMemberFeeCents).toBe(0);
      expect(fees.salesTaxCents).toBe(0);
      expect(fees.totalClubCents).toBe(7200 + 500);
    }
  });

  test("club worksheet adds club fees to line 4", () => {
    const fees = computeFees({
      membershipType: "new",
      state: "CA",
      month: 10,
      clubNewMemberFeeCents: 1000,
      clubDuesCents: 2400,
    });
    expect(fees.totalInternationalCents).toBe(9700);
    expect(fees.totalClubCents).toBe(9700 + 1000 + 2400);
  });
});

describe("dates and money", () => {
  test("the month follows the club's time zone, not UTC", () => {
    const instant = new Date("2027-01-01T03:00:00Z"); // still Dec 31 in Denver
    expect(currentPeriod(instant, "America/Denver")).toEqual({ month: 12, year: 2026 });
    expect(currentPeriod(instant, "UTC")).toEqual({ month: 1, year: 2027 });
  });

  test("formats cents", () => {
    expect(formatCents(7456)).toBe("74.56");
    expect(formatCents(5)).toBe("0.05");
    expect(formatCents(0)).toBe("0.00");
  });
});
