import { describe, expect, test } from "vite-plus/test";
import { codeEmail, confirmationEmail, escapeHtml } from "../src/server/email.ts";
import { normalizeIp } from "../src/server/rate-limit.ts";
import { computeFees } from "../src/shared/fees.ts";

describe("normalizeIp", () => {
  test("IPv4 is kept whole", () => {
    expect(normalizeIp("203.0.113.9")).toBe("203.0.113.9");
    expect(normalizeIp("::ffff:203.0.113.9")).toBe("203.0.113.9");
  });

  test("IPv6 collapses to its /64", () => {
    expect(normalizeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(normalizeIp("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(normalizeIp("2001:DB8:1:2:ffff::")).toBe("2001:db8:1:2::/64");
  });

  test("garbage cannot become a rate-limit key", () => {
    expect(normalizeIp(undefined)).toBe("unknown");
    expect(normalizeIp("")).toBe("unknown");
    expect(normalizeIp("1.2.3.4, 5.6.7.8")).toBe("unknown");
    expect(normalizeIp("'; DROP TABLE rate_limit;--")).toBe("unknown");
  });
});

describe("emails", () => {
  test("escapeHtml neutralises markup", () => {
    expect(escapeHtml(`<img src=x onerror="alert('1')">&`)).toBe(
      "&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;",
    );
  });

  test("the code email contains the code and no links", () => {
    const message = codeEmail({ code: "482913", minutes: 10, clubName: "Evaluation Forum" });
    expect(message.text).toContain("482913");
    expect(message.html).toContain("482 913");
    expect(message.subject).not.toContain("482913");
    expect(message.html).not.toMatch(/<a\s|href=/i);
  });

  test("the confirmation email promises follow-up and escapes the name", () => {
    const fees = computeFees({
      membershipType: "new",
      state: "TX",
      month: 12,
      clubNewMemberFeeCents: 0,
      clubDuesCents: 0,
    });
    const message = confirmationEmail({
      firstName: "<b>Pat</b>",
      membershipType: "new",
      period: { month: 12, year: 2026 },
      fees,
      clubName: "Evaluation Forum",
    });
    expect(message.text).toContain("reach out to you in a day or two");
    expect(message.html).toContain("reach out to you in a day or two");
    expect(message.html).toContain("&lt;b&gt;Pat&lt;/b&gt;");
    expect(message.html).not.toContain("<b>Pat</b>");
    expect(message.text).toContain("$74.56");
  });
});
