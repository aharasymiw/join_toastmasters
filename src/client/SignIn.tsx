import { useEffect, useRef, useState, type FormEvent } from "react";
import { OTP_LENGTH, emailSchema, otpSchema } from "../shared/schema.ts";
import { api } from "./api.ts";
import { Notice, TextField } from "./fields.tsx";
import {
  MANUAL_LIFETIME_MS,
  clearPending,
  readPending,
  tabStore,
  writePending,
  type PendingSignIn,
} from "./pending-sign-in.ts";

const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/**
 * One form, two moments: ask for a code, then enter it. Someone coming back
 * with a code already in their inbox can skip straight to entering it.
 */
export function SignIn(props: { clubName: string; notice?: string; onSignedIn: () => void }) {
  // A reload must not lose the step someone is on. What this tab was waiting
  // for (the address and the times, never the code) is kept in its storage.
  const [pending, setPending] = useState<PendingSignIn | null>(() =>
    readPending(tabStore(), Date.now()),
  );
  const [email, setEmail] = useState(pending?.email ?? "");
  const [code, setCode] = useState("");
  const [showCode, setShowCode] = useState(pending !== null);
  const [busy, setBusy] = useState(false);
  const [emailError, setEmailError] = useState<string>();
  const [codeError, setCodeError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  // Clock times, not counters, so a reload or a sleeping tab cannot skew them.
  const [resendAt, setResendAt] = useState(pending?.resendAt ?? 0);
  const [now, setNow] = useState(() => Date.now());
  const codeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showCode) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [showCode]);

  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000));
  // Only a code we know the timing of can be called expired.
  const expired = pending !== null && pending.source !== "manual" && now >= pending.expiresAt;

  useEffect(() => {
    if (expired) clearPending(tabStore());
  }, [expired]);

  function remember(next: PendingSignIn | null) {
    setPending(next);
    if (next) writePending(tabStore(), next);
    else clearPending(tabStore());
  }

  // When the code field appears, put the cursor in it.
  useEffect(() => {
    if (showCode) codeRef.current?.querySelector("input")?.focus();
  }, [showCode, pending?.sentAt]);

  function checkEmail(): string | null {
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setEmailError(parsed.error.issues[0]?.message);
      return null;
    }
    setEmailError(undefined);
    return parsed.data;
  }

  async function sendCode() {
    const address = checkEmail();
    if (!address || busy) return;
    setBusy(true);
    setFormError(undefined);
    setCodeError(undefined);
    const result = await api.sendCode(address);
    setBusy(false);
    const at = Date.now();
    setNow(at);
    if (result.ok) {
      const next = at + result.data.resendAfterSeconds * 1000;
      remember({
        email: address,
        source: "sent",
        sentAt: at,
        expiresAt: at + result.data.expiresInSeconds * 1000,
        resendAt: next,
      });
      setResendAt(next);
      setShowCode(true);
      setCode("");
      return;
    }
    if (result.error.fields?.email) {
      setEmailError(result.error.fields.email);
      return;
    }
    if (result.error.code === "RATE_LIMITED" && result.error.retryAfter) {
      // A code may already be in their inbox; let them enter it.
      const next = at + Math.min(result.error.retryAfter, 3600) * 1000;
      setShowCode(true);
      setResendAt(next);
      if (result.error.reason === "CODE_RECENTLY_SENT" && result.error.expiresInSeconds) {
        // No new code went out, and that is fine: one was requested for this
        // address under a minute ago. Say so plainly; this is not an error.
        const known = pending?.email === address && pending.source === "sent" && !expired;
        remember(
          known
            ? { ...pending, resendAt: next }
            : {
                email: address,
                source: "recent",
                expiresAt: at + result.error.expiresInSeconds * 1000,
                resendAt: next,
              },
        );
        return;
      }
    }
    setFormError(result.error.message);
  }

  async function verify() {
    const address = checkEmail();
    const parsedCode = otpSchema.safeParse(code);
    if (!parsedCode.success) setCodeError(parsedCode.error.issues[0]?.message);
    if (!address || !parsedCode.success || busy) return;
    setBusy(true);
    setFormError(undefined);
    setCodeError(undefined);
    const result = await api.verifyCode(address, parsedCode.data);
    setBusy(false);
    if (result.ok) {
      remember(null);
      props.onSignedIn();
      return;
    }
    if (result.error.code === "CODE_INVALID" || result.error.code === "CODE_DEAD") {
      setCodeError(result.error.message);
      setCode("");
      return;
    }
    setFormError(result.error.message);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void (showCode ? verify() : sendCode());
  }

  return (
    <main className="page page-narrow">
      <h1 tabIndex={-1}>Apply to join {props.clubName}</h1>
      <p className="lede">
        The membership application takes about ten minutes. You don’t need to pay anything today.
      </p>

      <ol className="steps">
        <li>
          <strong>Confirm your email.</strong> We send you a {OTP_LENGTH}-digit code, so there’s no
          password to remember.
        </li>
        <li>
          <strong>Fill out the application.</strong> You can stop partway and finish within 30 days.
        </li>
        <li>
          <strong>Hear from the club.</strong> Someone reaches out in a day or two with next steps.
        </li>
      </ol>

      {props.notice && (
        <Notice tone="info" role="status">
          {props.notice}
        </Notice>
      )}

      <form className="card" onSubmit={onSubmit} noValidate aria-labelledby="sign-in-heading">
        <h2 id="sign-in-heading">{showCode ? "Enter your code" : "Start or continue"}</h2>

        <TextField
          name="email"
          label="Email address"
          type="email"
          inputMode="email"
          autoComplete="email"
          identifier
          required
          maxLength={254}
          value={email}
          onChange={(value) => {
            setEmail(value);
            if (emailError) setEmailError(undefined);
            // What we remembered was about the other address.
            if (pending && value.trim().toLowerCase() !== pending.email) remember(null);
          }}
          error={emailError}
          hint={
            showCode
              ? undefined
              : "Use the same address each time. It’s how we find your saved application."
          }
        />

        {showCode && (
          <div ref={codeRef}>
            {pending && expired && (
              <Notice tone="info" role="status">
                The code for <strong>{pending.email}</strong> has expired. Send a new code.
              </Notice>
            )}
            {pending?.source === "sent" && !expired && (
              <Notice tone="success" role="status">
                We sent a code to <strong>{pending.email}</strong>
                {pending.sentAt ? ` at ${clock.format(pending.sentAt)}` : ""}. It works once, until{" "}
                {clock.format(pending.expiresAt)}.
              </Notice>
            )}
            {pending?.source === "recent" && !expired && (
              <Notice tone="info" role="status">
                A code was requested for <strong>{pending.email}</strong> less than a minute ago, so
                we haven’t sent another. If it has arrived, enter it below. It works until about{" "}
                {clock.format(pending.expiresAt)}.
              </Notice>
            )}
            <TextField
              name="code"
              className="field-code"
              label={`${OTP_LENGTH}-digit code`}
              inputMode="numeric"
              autoComplete="one-time-code"
              identifier
              required
              maxLength={OTP_LENGTH + 2}
              value={code}
              onChange={(value) => {
                setCode(value.replace(/[^\d\s]/g, ""));
                if (codeError) setCodeError(undefined);
              }}
              error={codeError}
              hint="Check your spam folder if it hasn’t arrived after a minute."
            />
          </div>
        )}

        {formError && (
          <Notice tone="error" role="alert">
            {formError}
          </Notice>
        )}

        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            {showCode ? "Continue to the application" : "Email me a code"}
          </button>
          {showCode ? (
            <button
              type="button"
              className="button button-quiet"
              onClick={() => void sendCode()}
              disabled={busy || resendIn > 0}
            >
              {resendIn > 0 ? `Send a new code (${resendIn}s)` : "Send a new code"}
            </button>
          ) : (
            <button
              type="button"
              className="button button-quiet"
              onClick={() => {
                const address = checkEmail();
                if (!address) return;
                remember({
                  email: address,
                  source: "manual",
                  expiresAt: Date.now() + MANUAL_LIFETIME_MS,
                });
                setShowCode(true);
              }}
            >
              I already have a code
            </button>
          )}
        </div>
      </form>
    </main>
  );
}
