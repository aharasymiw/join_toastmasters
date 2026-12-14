import { describe, expect, test } from "vite-plus/test";
import {
  EMPTY_FORM,
  draftSchema,
  emailSchema,
  otpSchema,
  submissionSchema,
  validateSubmission,
  type SubmissionValues,
} from "../src/shared/schema.ts";

const valid: SubmissionValues = {
  ...EMPTY_FORM,
  clubNumber: "7942634",
  clubCity: "St. Paul",
  gender: "decline",
  firstName: "José",
  lastName: " O’Brien-Smith ",
  addressLine1: "123 Main St. #4",
  city: "St. Paul",
  state: "MN",
  postalCode: "55101",
  mobilePhone: "(612) 555-0147",
  agreeToTerms: true,
  certifyAdult: true,
  signature: "José O'Brien-Smith",
};

const errorsFor = (patch: Partial<SubmissionValues>) => validateSubmission({ ...valid, ...patch });

describe("a complete application", () => {
  test("passes, trimmed and normalised", () => {
    const parsed = submissionSchema.parse(valid);
    expect(parsed.lastName).toBe("O’Brien-Smith");
    expect(parsed.mobilePhone).toBe("+16125550147");
    expect(validateSubmission(valid)).toEqual({});
  });

  test("a new member's history fields are discarded", () => {
    const parsed = submissionSchema.parse({ ...valid, memberNumber: "123", previousClubName: "X" });
    expect(parsed.memberNumber).toBe("");
    expect(parsed.previousClubName).toBe("");
  });
});

describe("rejections", () => {
  test("an empty form lists every required answer, including a phone", () => {
    const errors = validateSubmission({
      ...EMPTY_FORM,
      agreeToTerms: false,
      certifyAdult: false,
      signature: "",
    });
    expect(Object.keys(errors).sort()).toEqual(
      [
        "addressLine1",
        "agreeToTerms",
        "certifyAdult",
        "city",
        "clubCity",
        "clubNumber",
        "firstName",
        "lastName",
        "mobilePhone",
        "postalCode",
        "signature",
        "state",
      ].sort(),
    );
  });

  test.each([
    ["markup in a name", { lastName: "<script>alert(1)</script>" }, "lastName"],
    ["SQL in a name", { firstName: "Robert'); DROP TABLE application;--" }, "firstName"],
    ["address over 35 characters", { addressLine1: "1".repeat(36) }, "addressLine1"],
    ["ZIP in the wrong state", { postalCode: "90210" }, "postalCode"],
    ["malformed ZIP", { postalCode: "5510" }, "postalCode"],
    ["impossible phone number", { mobilePhone: "123-456-7890" }, "mobilePhone"],
    ["no phone at all", { mobilePhone: "", homePhone: "" }, "mobilePhone"],
    [
      "same number for home and mobile",
      { mobilePhone: "(612) 555-0147", homePhone: "1-612-555-0147" },
      "homePhone",
    ],
    ["city over 35 characters", { city: "a".repeat(36) }, "city"],
    ["organization over 35 characters", { organization: "a".repeat(36) }, "organization"],
    ["markup in the sponsor's name", { sponsorName: "<b>Pat</b>" }, "sponsorName"],
    ["no gender chosen", { gender: "" }, "gender"],
    ["unknown state", { state: "ZZ" }, "state"],
    ["not agreeing", { agreeToTerms: false }, "agreeToTerms"],
    ["not certifying age", { certifyAdult: false }, "certifyAdult"],
    [
      "contact conflict",
      { contactEmail: true, noNonEssentialContact: true },
      "noNonEssentialContact",
    ],
  ] as Array<[string, Partial<SubmissionValues>, keyof SubmissionValues]>)(
    "%s",
    (_label, patch, field) => {
      expect(errorsFor(patch)[field]).toBeTypeOf("string");
      expect(submissionSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
    },
  );

  test("unknown keys are refused, not ignored", () => {
    expect(submissionSchema.safeParse({ ...valid, isAdmin: true }).success).toBe(false);
    expect(draftSchema.safeParse({ ...EMPTY_FORM, isAdmin: true }).success).toBe(false);
  });

  test("wrong types are refused", () => {
    expect(submissionSchema.safeParse({ ...valid, firstName: 42 }).success).toBe(false);
    expect(submissionSchema.safeParse({ ...valid, contactMail: "yes" }).success).toBe(false);
    expect(submissionSchema.safeParse(null).success).toBe(false);
  });
});

describe("matching Toastmasters' Add Membership form", () => {
  test("gender defaults to Decline to respond, so a blank form still has an answer", () => {
    expect(EMPTY_FORM.gender).toBe("decline");
  });

  test("a sponsor is optional, and kept when given", () => {
    expect(errorsFor({ sponsorName: "" })).toEqual({});
    expect(submissionSchema.parse({ ...valid, sponsorName: "  Pat  Lee " }).sponsorName).toBe(
      "Pat Lee",
    );
  });

  test("different home and mobile numbers are fine", () => {
    expect(errorsFor({ homePhone: "612-555-0199" })).toEqual({});
  });
});

describe("membership history", () => {
  test("a transfer needs all four fields", () => {
    const errors = errorsFor({ membershipType: "transfer" });
    expect(Object.keys(errors).sort()).toEqual(
      ["memberNumber", "previousClubName", "previousClubNumber", "transferDate"].sort(),
    );
  });

  test("other types may leave them blank, but not malformed", () => {
    expect(errorsFor({ membershipType: "dual" })).toEqual({});
    expect(
      errorsFor({ membershipType: "dual", transferDate: "13/2026" }).transferDate,
    ).toBeDefined();
    expect(
      errorsFor({ membershipType: "renewing", transferDate: "06/1900" }).transferDate,
    ).toBeDefined();
    expect(
      errorsFor({ membershipType: "reinstated", previousClubNumber: "12a" }).previousClubNumber,
    ).toBeDefined();
    expect(errorsFor({ membershipType: "dual", memberNumber: "pn-1029384" })).toEqual({});
  });
});

describe("club details", () => {
  test("are required", () => {
    expect(errorsFor({ clubNumber: "", clubCity: "" })).toEqual({
      clubNumber: "Enter the club number.",
      clubCity: "Enter the club’s city.",
    });
    expect(errorsFor({ clubNumber: "7942634", clubCity: "St. Paul" })).toEqual({});
  });

  test("must be well-formed", () => {
    expect(errorsFor({ clubNumber: "12a" }).clubNumber).toBeDefined();
    expect(errorsFor({ clubNumber: "123456789" }).clubNumber).toBeDefined();
    expect(errorsFor({ clubCity: "<b>Austin</b>" }).clubCity).toBeDefined();
  });
});

describe("drafts", () => {
  test("may be incomplete", () => {
    expect(draftSchema.safeParse(EMPTY_FORM).success).toBe(true);
    expect(draftSchema.safeParse({ ...EMPTY_FORM, postalCode: "551" }).success).toBe(true);
  });

  test("still refuse control characters, over-long text and bad choices", () => {
    expect(draftSchema.safeParse({ ...EMPTY_FORM, lastName: "a\u0000b" }).success).toBe(false);
    expect(draftSchema.safeParse({ ...EMPTY_FORM, city: "x".repeat(51) }).success).toBe(false);
    expect(draftSchema.safeParse({ ...EMPTY_FORM, state: "ZZ" }).success).toBe(false);
    expect(draftSchema.safeParse({ ...EMPTY_FORM, membershipType: "vip" }).success).toBe(false);
  });
});

describe("sign-in inputs", () => {
  test("emails are trimmed and lower-cased", () => {
    expect(emailSchema.parse("  Pat@Example.COM ")).toBe("pat@example.com");
    expect(emailSchema.safeParse("nope").success).toBe(false);
    expect(emailSchema.safeParse(`${"a".repeat(250)}@example.com`).success).toBe(false);
    // Toastmasters' own form stops at 100 characters.
    expect(emailSchema.safeParse(`${"a".repeat(88)}@example.com`).success).toBe(true);
    expect(emailSchema.safeParse(`${"a".repeat(89)}@example.com`).success).toBe(false);
  });

  test("codes are exactly six digits", () => {
    expect(otpSchema.parse("123 456")).toBe("123456");
    expect(otpSchema.safeParse("12345").success).toBe(false);
    expect(otpSchema.safeParse("12345a").success).toBe(false);
  });
});
