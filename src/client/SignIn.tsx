import { useEffect, useRef, useState, type FormEvent } from "react";
import { OTP_LENGTH, emailSchema, otpSchema } from "../shared/schema.ts";
import { api } from "./api.ts";
import { Notice, TextField } from "./fields.tsx";

/**
 * One form, two moments: ask for a code, then enter it. Someone coming back
 * with a code already in their inbox can skip straight to entering it.
 */
export function SignIn(props: { clubName: string; notice?: string; onSignedIn: () => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [emailError, setEmailError] = useState<string>();
  const [codeError, setCodeError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef<HTMLDivElement>(null);

  // Countdown until another code can be requested.
  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  // When the code field appears, put the cursor in it.
  useEffect(() => {
    if (showCode) codeRef.current?.querySelector("input")?.focus();
  }, [showCode, sentTo]);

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
    if (result.ok) {
      setSentTo(address);
      setShowCode(true);
      setCode("");
      setResendIn(result.data.resendAfterSeconds);
      return;
    }
    if (result.error.fields?.email) {
      setEmailError(result.error.fields.email);
      return;
    }
    if (result.error.code === "RATE_LIMITED" && result.error.retryAfter) {
      // A code may already be in their inbox; let them enter it.
      setShowCode(true);
      setResendIn(Math.min(result.error.retryAfter, 3600));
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
            {sentTo && (
              <Notice tone="success" role="status">
                We sent a code to <strong>{sentTo}</strong>. It expires in 10 minutes and works
                once.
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
                if (checkEmail()) setShowCode(true);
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
