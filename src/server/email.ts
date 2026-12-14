import { Resend } from "resend";
import {
  MEMBERSHIP_TYPE_LABELS,
  MONTH_NAMES,
  formatCents,
  formatRate,
  type FeeBreakdown,
  type MembershipType,
  type Period,
} from "../shared/fees.ts";
import type { Config } from "./config.ts";

export interface Message {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Lets a retried request reuse the same send instead of duplicating it. */
  idempotencyKey?: string;
}

export interface Mailer {
  send(message: Message): Promise<void>;
}

export function createMailer(config: Config): Mailer {
  if (!config.resendApiKey) {
    // loadConfig refuses to start in production without a key, so this branch
    // is local development only. It prints the message, code included.
    return {
      async send(message) {
        console.log(
          `\n[dev mailer: RESEND_API_KEY not set, nothing was sent]\nTo: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n`,
        );
      },
    };
  }

  const resend = new Resend(config.resendApiKey);
  return {
    async send(message) {
      const { error } = await resend.emails.send(
        {
          from: config.emailFrom,
          to: message.to,
          subject: message.subject,
          html: message.html,
          text: message.text,
          ...(config.emailReplyTo ? { replyTo: config.emailReplyTo } : {}),
        },
        message.idempotencyKey ? { idempotencyKey: message.idempotencyKey } : undefined,
      );
      if (error) {
        // The provider's message can name the recipient; log the type only.
        throw new Error(`Resend rejected the email: ${error.name}`);
      }
    },
  };
}

/** Everything interpolated into HTML goes through this. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function layout(title: string, bodyHtml: string, clubName: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#eef1f4;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f4;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-top:6px solid #004165;">
<tr><td style="padding:32px;font-family:'Source Sans 3','Segoe UI',Helvetica,Arial,sans-serif;font-size:17px;line-height:1.5;color:#12263a;">
<p style="margin:0 0 24px;font-size:15px;font-weight:700;color:#004165;">${escapeHtml(clubName)}</p>
${bodyHtml}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

export function codeEmail(opts: {
  code: string;
  minutes: number;
  clubName: string;
}): Omit<Message, "to"> {
  const { code, minutes, clubName } = opts;
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  return {
    subject: `Your ${clubName} sign-in code`,
    text: [
      `Your ${clubName} sign-in code is ${code}.`,
      "",
      `It works once and expires in ${minutes} minutes.`,
      "",
      "If you didn't ask for this code, you can ignore this email. Nobody can use it without access to your inbox, and we will never ask you to share it.",
    ].join("\n"),
    html: layout(
      "Your sign-in code",
      `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;">Your sign-in code</h1>
<p style="margin:0 0 16px;">Enter this code on the ${escapeHtml(clubName)} membership page:</p>
<p style="margin:0 0 16px;font-size:34px;font-weight:700;letter-spacing:4px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',monospace;background:#f2df74;padding:12px 16px;display:inline-block;">${escapeHtml(spaced)}</p>
<p style="margin:0 0 16px;">It works once and expires in ${minutes} minutes.</p>
<p style="margin:0;font-size:15px;color:#4a5a68;">If you didn’t ask for this code, you can ignore this email. Nobody can use it without access to your inbox, and we will never ask you to share it.</p>`,
      clubName,
    ),
  };
}

function feeLines(
  fees: FeeBreakdown,
  membershipType: MembershipType,
  period: Period,
): Array<[label: string, amount: string]> {
  const month = `${MONTH_NAMES[period.month - 1]} ${period.year}`;
  const lines: Array<[string, string]> = [];
  if (membershipType === "new") {
    lines.push(["New member fee", `$${formatCents(fees.newMemberFeeCents)}`]);
  }
  lines.push([`Membership dues (from ${month})`, `$${formatCents(fees.duesCents)}`]);
  lines.push([
    fees.salesTaxCents > 0
      ? `Estimated sales tax (${formatRate(fees.taxRate)}%)`
      : "Estimated sales tax",
    `$${formatCents(fees.salesTaxCents)}`,
  ]);
  lines.push([
    "Total to Toastmasters International",
    `$${formatCents(fees.totalInternationalCents)}`,
  ]);
  if (fees.clubNewMemberFeeCents + fees.clubDuesCents > 0) {
    lines.push([
      "Club fees and dues",
      `$${formatCents(fees.clubNewMemberFeeCents + fees.clubDuesCents)}`,
    ]);
    lines.push(["Total payment to club", `$${formatCents(fees.totalClubCents)}`]);
  }
  return lines;
}

export function confirmationEmail(opts: {
  firstName: string;
  membershipType: MembershipType;
  period: Period;
  fees: FeeBreakdown;
  clubName: string;
}): Omit<Message, "to"> {
  const { firstName, membershipType, period, fees, clubName } = opts;
  const lines = feeLines(fees, membershipType, period);
  const rows = lines
    .map(
      ([label, amount], index) =>
        `<tr><td style="padding:8px 0;border-top:1px solid #d5dbe1;${index === lines.length - 1 ? "font-weight:700;" : ""}">${escapeHtml(label)}</td><td align="right" style="padding:8px 0;border-top:1px solid #d5dbe1;white-space:nowrap;${index === lines.length - 1 ? "font-weight:700;" : ""}">${escapeHtml(amount)}</td></tr>`,
    )
    .join("");

  return {
    subject: `We received your ${clubName} membership application`,
    text: [
      `Hi ${firstName},`,
      "",
      `We received your ${clubName} membership application (${MEMBERSHIP_TYPE_LABELS[membershipType]}).`,
      "",
      "Someone from the club will reach out to you in a day or two with next steps.",
      "",
      "What you can expect to pay:",
      ...lines.map(([label, amount]) => `  ${label}: ${amount}`),
      "",
      "You don't need to pay anything yet. Sales tax is an estimate; Toastmasters International sets the final amount when the club files your application.",
      "",
      "If you didn't submit this application, reply to this email and let us know.",
    ].join("\n"),
    html: layout(
      "Application received",
      `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;">We received your application</h1>
<p style="margin:0 0 16px;">Hi ${escapeHtml(firstName)},</p>
<p style="margin:0 0 16px;">We received your ${escapeHtml(clubName)} membership application (${escapeHtml(MEMBERSHIP_TYPE_LABELS[membershipType])}).</p>
<p style="margin:0 0 24px;padding:12px 16px;background:#f2df74;"><strong>Someone from the club will reach out to you in a day or two with next steps.</strong></p>
<p style="margin:0 0 8px;font-weight:700;">What you can expect to pay</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;font-size:16px;">${rows}</table>
<p style="margin:0 0 16px;font-size:15px;color:#4a5a68;">You don’t need to pay anything yet. Sales tax is an estimate; Toastmasters International sets the final amount when the club files your application.</p>
<p style="margin:0;font-size:15px;color:#4a5a68;">If you didn’t submit this application, reply to this email and let us know.</p>`,
      clubName,
    ),
  };
}

/**
 * Deliberately carries no personal details: it only says "go look". The
 * details are on the officer page, behind an emailed sign-in code.
 */
export function officerEmail(opts: {
  membershipType: MembershipType;
  clubName: string;
  appUrl: string;
}): Omit<Message, "to"> {
  const label = MEMBERSHIP_TYPE_LABELS[opts.membershipType];
  return {
    subject: `New ${opts.clubName} membership application`,
    text: `A membership application (${label}) was just submitted. The applicant was told someone will reach out in a day or two.\n\nTo read it, countersign it, and copy it into Club Central, sign in at ${opts.appUrl} with your officer email address.`,
    html: layout(
      "New membership application",
      `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;">New membership application</h1>
<p style="margin:0 0 16px;">A membership application (${escapeHtml(label)}) was just submitted.</p>
<p style="margin:0 0 16px;">The applicant was told someone will reach out in a day or two.</p>
<p style="margin:0;">To read it, countersign it, and copy it into Club Central, sign in at <a href="${escapeHtml(opts.appUrl)}">${escapeHtml(opts.appUrl.replace(/^https?:\/\//, ""))}</a> with your officer email address.</p>`,
      opts.clubName,
    ),
  };
}
