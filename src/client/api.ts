import type { FeeBreakdown, MembershipType, Period } from "../shared/fees.ts";
import type { OfficerApplication, OfficerListItem } from "../shared/officer.ts";
import type { FieldErrors, FormValues, SubmissionValues } from "../shared/schema.ts";

export interface FormContext {
  period: Period;
  /** MM/DD/YYYY in the club's time zone. */
  today: string;
  club: {
    name: string;
    duesCents: number;
    newMemberFeeCents: number;
  };
  draftTtlDays: number;
}

export interface SubmittedApplication {
  status: "submitted";
  submittedAt: string;
  firstName: string;
  membershipType: MembershipType;
  fees: FeeBreakdown & { period: Period };
}

export type StoredApplication =
  | { status: "none" }
  | { status: "draft"; values: FormValues; savedAt: string; expiresAt: string }
  | SubmittedApplication;

export interface Session {
  signedIn: true;
  email: string;
  /** Named in OFFICER_EMAILS: sees the officer page instead of the form. */
  officer: boolean;
  application: StoredApplication;
  context: FormContext;
}

export interface ApiError {
  status: number;
  code: string;
  message: string;
  retryAfter?: number;
  /** Why a request was held back, where the screen needs to tell cases apart. */
  reason?: string;
  /** With reason CODE_RECENTLY_SENT: how long the earlier code still works. */
  expiresInSeconds?: number;
  fields?: FieldErrors & { email?: string; otp?: string; signature?: string; certify?: string };
  /** Sent with a 409 when another officer countersigned first. */
  application?: OfficerApplication;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: ApiError };

const OFFLINE: ApiError = {
  status: 0,
  code: "OFFLINE",
  message: "We couldn’t reach the server. Check your connection and try again.",
};

async function request<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  init?: { keepalive?: boolean },
): Promise<Result<T>> {
  let response: Response;
  try {
    const options: RequestInit = { method, credentials: "same-origin" };
    if (body !== undefined) {
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify(body);
    }
    if (init?.keepalive) options.keepalive = true;
    response = await fetch(`/api${path}`, options);
  } catch {
    return { ok: false, error: OFFLINE };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }

  if (response.ok) return { ok: true, data: payload as T };

  const error = (payload as { error?: Partial<ApiError> } | undefined)?.error;
  return {
    ok: false,
    error: {
      status: response.status,
      code: typeof error?.code === "string" ? error.code : "UNKNOWN",
      message:
        typeof error?.message === "string"
          ? error.message
          : "Something went wrong. Try again in a minute.",
      retryAfter: typeof error?.retryAfter === "number" ? error.retryAfter : undefined,
      reason: typeof error?.reason === "string" ? error.reason : undefined,
      expiresInSeconds:
        typeof error?.expiresInSeconds === "number" ? error.expiresInSeconds : undefined,
      fields: error?.fields,
      application: (error as { application?: OfficerApplication } | undefined)?.application,
    },
  };
}

export const api = {
  sendCode: (email: string) =>
    request<{ expiresInSeconds: number; resendAfterSeconds: number }>("POST", "/auth/send-code", {
      email,
    }),
  verifyCode: (email: string, otp: string) =>
    request<{ ok: true }>("POST", "/auth/verify-code", { email, otp }),
  signOut: () => request<{ ok: true }>("POST", "/auth/sign-out", {}),
  session: () => request<Session | { signedIn: false }>("GET", "/session"),
  saveDraft: (values: FormValues, init?: { keepalive?: boolean }) =>
    request<{ savedAt: string; expiresAt: string }>("PUT", "/application", values, init),
  clearDraft: () => request<{ ok: true }>("DELETE", "/application"),
  submit: (values: SubmissionValues) =>
    request<{ confirmationSent: boolean; application: SubmittedApplication }>(
      "POST",
      "/application/submit",
      values,
    ),
  officerList: () => request<{ applications: OfficerListItem[] }>("GET", "/officer/applications"),
  officerGet: (id: string) =>
    request<{ application: OfficerApplication }>(
      "GET",
      `/officer/applications/${encodeURIComponent(id)}`,
    ),
  countersign: (id: string, signature: string, certify: boolean) =>
    request<{ application: OfficerApplication }>(
      "POST",
      `/officer/applications/${encodeURIComponent(id)}/countersign`,
      { signature, certify },
    ),
};
