import { describe, expect, test } from "vite-plus/test";
import { loadConfig } from "../src/server/config.ts";
import { officerEmail } from "../src/server/email.ts";
import { isApplicationId } from "../src/server/officer.ts";
import {
  clubCentralRows,
  countersignSchema,
  formatPhone,
  type OfficerApplication,
} from "../src/shared/officer.ts";

const app: OfficerApplication = {
  id: "3f1c2b0e-6d1a-4c5e-9a7b-1d2e3f405162",
  email: "jose@example.com",
  submittedAt: "2026-12-14T22:31:27.992Z",
  clubNumber: "7942634",
  clubCity: "Saint Paul",
  assistiveTechnology: false,
  gender: "decline",
  lastName: "O’Brien",
  firstName: "José",
  middleName: "",
  organization: "",
  addressLine1: "123 Main St",
  addressLine2: "",
  city: "Saint Paul",
  state: "MN",
  postalCode: "55101",
  homePhone: "",
  mobilePhone: "+16125550147",
  membershipType: "new",
  transferDate: "",
  previousClubName: "",
  previousClubNumber: "",
  memberNumber: "",
  sponsorName: "Zoë Lee",
  contactMail: true,
  contactEmail: false,
  contactPhone: false,
  noNonEssentialContact: false,
  fees: {
    period: { month: 12, year: 2026 },
    newMemberFeeCents: 2500,
    duesCents: 4800,
    salesTaxCents: 0,
    totalInternationalCents: 7300,
    totalClubCents: 7300,
  },
  memberSignature: { name: "José O’Brien", signedAt: "2026-12-14T22:31:27.992Z" },
  officerSignature: null,
};

const byLabel = (label: string) => clubCentralRows(app).find((row) => row.label === label);

describe("the officer's copy for Club Central", () => {
  test("follows the Add Membership form's order", () => {
    expect(clubCentralRows(app).map((row) => row.label)).toEqual([
      "Is the applicant new to Toastmasters International?",
      "Last Name (Surname)",
      "First Name",
      "Middle Name",
      "Gender",
      "Mobile Phone",
      "Home Phone",
      "Primary Email",
      "Country/Region",
      "Attention / In Care Of",
      "Address Line 1",
      "Address Line 2",
      "City",
      "State/Province/Region",
      "ZIP/Postal Code",
      "Sponsor Information",
      "Contact by Email",
      "Contact by Mail",
      "Contact by Phone",
      "Relies on assistive technology",
    ]);
  });

  test("keeps what was typed and offers a plain copy", () => {
    expect(byLabel("First Name")).toMatchObject({ value: "José", copy: "Jose", lossy: false });
    expect(byLabel("Last Name (Surname)")?.copy).toBe("O'Brien");
    expect(byLabel("Sponsor Information")?.copy).toBe("Zoe Lee");
  });

  test("shows choices as Toastmasters words them", () => {
    expect(byLabel("Is the applicant new to Toastmasters International?")?.value).toBe(
      "Yes, New Member",
    );
    expect(byLabel("Gender")?.value).toBe("Decline to respond");
    expect(byLabel("State/Province/Region")?.value).toBe("Minnesota");
    expect(byLabel("Mobile Phone")?.copy).toBe("(612) 555-0147");
    expect(byLabel("Contact by Mail")?.value).toBe("Yes");
    expect(byLabel("Contact by Email")?.value).toBe("No");
    expect(byLabel("Gender")?.copy).toBeUndefined();
  });

  test("opting out of contact means No everywhere", () => {
    const rows = clubCentralRows({ ...app, noNonEssentialContact: true });
    expect(rows.filter((row) => row.label.startsWith("Contact by")).map((r) => r.value)).toEqual([
      "No",
      "No",
      "No",
    ]);
  });

  test("formatPhone leaves anything unexpected alone", () => {
    expect(formatPhone("+16125550147")).toBe("(612) 555-0147");
    expect(formatPhone("")).toBe("");
    expect(formatPhone("+447700900123")).toBe("+447700900123");
  });
});

describe("countersigning", () => {
  test("needs a name and the certification", () => {
    expect(countersignSchema.safeParse({ signature: " Pat  Lee ", certify: true }).data).toEqual({
      signature: "Pat Lee",
      certify: true,
    });
    expect(countersignSchema.safeParse({ signature: "", certify: true }).success).toBe(false);
    expect(countersignSchema.safeParse({ signature: "Pat Lee", certify: false }).success).toBe(
      false,
    );
    expect(countersignSchema.safeParse({ signature: "<b>x</b>", certify: true }).success).toBe(
      false,
    );
    expect(
      countersignSchema.safeParse({ signature: "Pat", certify: true, officer: true }).success,
    ).toBe(false);
  });

  test("application ids must be UUIDs before they reach SQL", () => {
    expect(isApplicationId(app.id)).toBe(true);
    expect(isApplicationId("1 OR 1=1")).toBe(false);
    expect(isApplicationId("")).toBe(false);
  });
});

describe("configuration", () => {
  const base = {
    APP_URL: "http://localhost:5173",
    DATABASE_URL: "postgres://localhost/x",
    BETTER_AUTH_SECRET: "x".repeat(32),
  };

  test("OFFICER_EMAILS is a comma-separated, case-insensitive list", () => {
    const config = loadConfig({ ...base, OFFICER_EMAILS: " Pres@Example.com, vpm@example.com ," });
    expect(config.officerEmails).toEqual(["pres@example.com", "vpm@example.com"]);
    expect(loadConfig(base).officerEmails).toEqual([]);
    expect(() => loadConfig({ ...base, OFFICER_EMAILS: "not-an-email" })).toThrow(/OFFICER_EMAILS/);
  });
});

describe("the officer notification", () => {
  test("links to the site and carries no personal details", () => {
    const message = officerEmail({
      membershipType: "new",
      clubName: "Evaluation Forum",
      appUrl: "https://join.evaluation.forum",
    });
    expect(message.text).toContain("https://join.evaluation.forum");
    expect(message.html).toContain('href="https://join.evaluation.forum"');
    expect(message.text).not.toMatch(/@/);
  });
});
