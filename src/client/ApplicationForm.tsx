import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { MEMBERSHIP_TYPES, MEMBERSHIP_TYPE_LABELS, computeFees } from "../shared/fees.ts";
import {
  EMPTY_FORM,
  EMPTY_SIGNATURE,
  GENDERS,
  GENDER_LABELS,
  LIMITS,
  validateSubmission,
  type FieldErrors,
  type FormValues,
  type SignatureValues,
  type SubmissionValues,
} from "../shared/schema.ts";
import { STATE_TAX } from "../shared/tax.ts";
import { MemberAgreement, ToastmastersPromise } from "./Agreement.tsx";
import { FeesSection } from "./Fees.tsx";
import { api, type Session, type SubmittedApplication } from "./api.ts";
import {
  CheckField,
  ConfirmDialog,
  FieldError,
  Notice,
  SelectField,
  TextField,
} from "./fields.tsx";

const AUTOSAVE_DELAY_MS = 1500;

const STATE_OPTIONS = Object.entries(STATE_TAX)
  .map(([code, info]) => ({ code, name: info.name }))
  .sort((a, b) => a.name.localeCompare(b.name));

type Field = keyof SubmissionValues;
type SaveState = "idle" | "pending" | "saving" | "saved" | "failed";

export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function ApplicationForm(props: {
  session: Session;
  onSavedForLater: (expiresAt: string) => void;
  onSubmitted: (application: SubmittedApplication, confirmationSent: boolean) => void;
  onSignedOut: () => void;
  onSessionEnded: () => void;
}) {
  const { session } = props;
  const { context } = session;
  const draft = session.application.status === "draft" ? session.application : null;

  const [values, setValues] = useState<FormValues>(draft?.values ?? EMPTY_FORM);
  const [signature, setSignature] = useState<SignatureValues>(EMPTY_SIGNATURE);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saveState, setSaveState] = useState<SaveState>(draft ? "saved" : "idle");
  const [savedAt, setSavedAt] = useState<string | null>(draft?.savedAt ?? null);
  const [expiresAt, setExpiresAt] = useState<string | null>(draft?.expiresAt ?? null);
  const [formError, setFormError] = useState<string>();
  const [errorCount, setErrorCount] = useState(0);
  const [busy, setBusy] = useState<"submit" | "later" | "clear" | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [focusFirstError, setFocusFirstError] = useState(0);

  const formRef = useRef<HTMLFormElement>(null);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  /** True when the server does not yet have the latest answers. */
  const dirtyRef = useRef(false);
  /** True once the application has left this screen (submitted, cleared, signed out). */
  const closedRef = useRef(false);
  const inFlight = useRef<Promise<unknown>>(Promise.resolve());
  const { onSessionEnded } = props;

  const hasContent = useMemo(
    () => expiresAt !== null || JSON.stringify(values) !== JSON.stringify(EMPTY_FORM),
    [values, expiresAt],
  );

  const fees = useMemo(
    () =>
      computeFees({
        membershipType: values.membershipType,
        state: values.state,
        month: context.period.month,
        clubNewMemberFeeCents: context.club.newMemberFeeCents,
        clubDuesCents: context.club.duesCents,
      }),
    [values.membershipType, values.state, context],
  );

  /* ---------- saving ---------- */

  /** Send the current answers to the server. Saves never overlap. */
  const save = useCallback((): Promise<{ ok: boolean; expiresAt?: string }> => {
    const run = async () => {
      if (closedRef.current) return { ok: false };
      const snapshot = valuesRef.current;
      setSaveState("saving");
      const result = await api.saveDraft(snapshot);
      if (closedRef.current) return { ok: false };
      if (!result.ok) {
        if (result.error.status === 401) onSessionEnded();
        setSaveState("failed");
        return { ok: false };
      }
      setSavedAt(result.data.savedAt);
      setExpiresAt(result.data.expiresAt);
      if (valuesRef.current === snapshot) {
        dirtyRef.current = false;
        setSaveState("saved");
      } else {
        setSaveState("pending");
      }
      return { ok: true, expiresAt: result.data.expiresAt };
    };
    const next = inFlight.current.then(run, run);
    inFlight.current = next;
    return next;
  }, [onSessionEnded]);

  // Autosave shortly after the last change.
  useEffect(() => {
    if (!dirtyRef.current || closedRef.current) return;
    const timer = window.setTimeout(() => void save(), AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [values, save]);

  // Leaving the page. Browsers show their own generic "leave site?" prompt and
  // do not allow custom wording, so the 30-day notice also sits on the page.
  useEffect(() => {
    if (!hasContent) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (closedRef.current) return;
      event.preventDefault();
    };
    const flush = () => {
      if (document.visibilityState !== "hidden") return;
      if (!dirtyRef.current || closedRef.current) return;
      // keepalive lets this finish even if the tab is closing.
      void api.saveDraft(valuesRef.current, { keepalive: true });
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [hasContent]);

  /* ---------- editing and validation ---------- */

  /**
   * After an edit, errors already on screen are cleared or reworded as soon as
   * they are fixed. New errors are never added while someone is typing; those
   * appear when they leave the field or submit.
   */
  function reconcile(nextValues: FormValues, nextSignature: SignatureValues) {
    setErrors((current) => {
      const shown = Object.keys(current) as Field[];
      if (shown.length === 0) return current;
      const fresh = validateSubmission({ ...nextValues, ...nextSignature });
      const next: FieldErrors = {};
      for (const field of shown) {
        if (fresh[field]) next[field] = fresh[field];
      }
      return next;
    });
  }

  function update<K extends keyof FormValues>(field: K, value: FormValues[K]) {
    let next: FormValues = { ...values, [field]: value };
    // "No non-essential contact" and the three contact methods exclude each other.
    if (field === "noNonEssentialContact" && value === true) {
      next = { ...next, contactMail: false, contactEmail: false, contactPhone: false };
    }
    dirtyRef.current = true;
    setSaveState("pending");
    setValues(next);
    reconcile(next, signature);
  }

  function updateSignature<K extends keyof SignatureValues>(field: K, value: SignatureValues[K]) {
    const next = { ...signature, [field]: value };
    setSignature(next);
    reconcile(values, next);
  }

  function checkField(field: Field) {
    const fresh = validateSubmission({ ...values, ...signature });
    setErrors((current) => {
      const next = { ...current };
      if (fresh[field]) next[field] = fresh[field];
      else delete next[field];
      return next;
    });
  }

  const text = (field: keyof FormValues & Field) => ({
    name: field,
    value: values[field] as string,
    onChange: (value: string) => update(field, value as never),
    onBlur: () => checkField(field),
    error: errors[field],
  });

  useEffect(() => {
    if (focusFirstError === 0) return;
    const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    first?.focus();
    first?.scrollIntoView({ block: "center" });
  }, [focusFirstError]);

  /* ---------- the three actions ---------- */

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFormError(undefined);

    const found = validateSubmission({ ...values, ...signature });
    const count = Object.keys(found).length;
    setErrors(found);
    setErrorCount(count);
    if (count > 0) {
      setFocusFirstError((tick) => tick + 1);
      return;
    }

    setBusy("submit");
    await inFlight.current;
    const result = await api.submit({ ...values, ...signature });
    if (result.ok) {
      closedRef.current = true;
      // The session has done its job; end it. The confirmation screen needs no sign-in.
      await api.signOut();
      props.onSubmitted(result.data.application, result.data.confirmationSent);
      return;
    }
    setBusy(null);
    if (result.error.status === 401) {
      props.onSessionEnded();
    } else if (result.error.code === "VALIDATION" && result.error.fields) {
      const fields = result.error.fields as FieldErrors;
      setErrors(fields);
      setErrorCount(Object.keys(fields).length);
      setFocusFirstError((tick) => tick + 1);
    } else {
      setFormError(result.error.message);
    }
  }

  async function saveForLater() {
    if (busy) return;
    setFormError(undefined);
    if (!hasContent) {
      closedRef.current = true;
      await api.signOut();
      props.onSignedOut();
      return;
    }
    setBusy("later");
    const saved = await save();
    if (!saved.ok || !saved.expiresAt) {
      setBusy(null);
      setFormError(
        "We couldn’t save your application, so you’re still signed in. Check your connection and try again.",
      );
      return;
    }
    closedRef.current = true;
    await api.signOut();
    props.onSavedForLater(saved.expiresAt);
  }

  async function clear() {
    setBusy("clear");
    closedRef.current = true;
    await inFlight.current;
    const result = await api.clearDraft();
    closedRef.current = false;
    setBusy(null);
    setConfirmClear(false);
    if (!result.ok) {
      if (result.error.status === 401) props.onSessionEnded();
      else setFormError(result.error.message);
      return;
    }
    dirtyRef.current = false;
    setValues(EMPTY_FORM);
    setSignature(EMPTY_SIGNATURE);
    setErrors({});
    setErrorCount(0);
    setFormError(undefined);
    setSaveState("idle");
    setSavedAt(null);
    setExpiresAt(null);
    window.scrollTo({ top: 0 });
  }

  /* ---------- render ---------- */

  const saveLabel: Record<SaveState, string> = {
    idle: "Nothing to save yet",
    pending: "Saving…",
    saving: "Saving…",
    saved: savedAt ? `Saved at ${formatTime(savedAt)}` : "Saved",
    failed: "Not saved. We’ll try again when you make another change.",
  };

  const isNew = values.membershipType === "new";
  const isTransfer = values.membershipType === "transfer";
  const optOut = values.noNonEssentialContact;

  return (
    <main className="page">
      <header className="form-header">
        <h1 tabIndex={-1}>Membership application</h1>
        <p className="lede">
          Signed in as <strong>{session.email}</strong>
        </p>
      </header>

      <div className="retention" role="note">
        <p>
          <strong>Unsent applications are deleted after {context.draftTtlDays} days.</strong>{" "}
          {expiresAt
            ? `We save your answers as you type. This one is kept until ${formatDay(expiresAt)}, or ${context.draftTtlDays} days after your next change.`
            : `We save your answers as you type and keep them for ${context.draftTtlDays} days after your last change.`}
        </p>
        <p className={`save-state save-state-${saveState}`} role="status">
          {saveLabel[saveState]}
        </p>
      </div>

      <form
        ref={formRef}
        onSubmit={(event) => void submit(event)}
        noValidate
        aria-label="Membership application"
      >
        <fieldset className="section">
          <legend>Club</legend>
          <dl className="facts">
            <div>
              <dt>Club name</dt>
              <dd>{context.club.name}</dd>
            </div>
          </dl>
          <p className="section-note">
            Ask a club officer if you don’t know the club’s number or city.
          </p>
          <div className="grid">
            <TextField
              {...text("clubNumber")}
              className="span-2"
              label="Club number"
              inputMode="numeric"
              autoComplete="off"
              maxLength={LIMITS.clubNumber}
              identifier
              required
            />
            <TextField
              {...text("clubCity")}
              className="span-4"
              label="Club city"
              autoComplete="off"
              maxLength={LIMITS.clubCity}
              required
            />
          </div>
        </fieldset>

        <fieldset className="section">
          <legend>About you</legend>
          <div className="grid">
            <TextField
              {...text("firstName")}
              className="span-2"
              label="First name"
              autoComplete="given-name"
              maxLength={LIMITS.name}
              required
            />
            <TextField
              {...text("middleName")}
              className="span-2"
              label="Middle name"
              optionalNote
              autoComplete="additional-name"
              maxLength={LIMITS.name}
            />
            <TextField
              {...text("lastName")}
              className="span-2"
              label="Last name or surname"
              autoComplete="family-name"
              maxLength={LIMITS.name}
              required
            />
          </div>

          <fieldset
            className="choices"
            aria-describedby={errors.gender ? "gender-error" : undefined}
          >
            <legend>Gender</legend>
            <div className="choices-row">
              {GENDERS.map((gender) => (
                <label key={gender} className="choice">
                  <input
                    type="radio"
                    name="gender"
                    value={gender}
                    checked={values.gender === gender}
                    onChange={() => update("gender", gender)}
                    required
                    aria-invalid={errors.gender ? true : undefined}
                  />
                  {GENDER_LABELS[gender]}
                </label>
              ))}
            </div>
            <FieldError id="gender-error" message={errors.gender} />
          </fieldset>

          <CheckField
            name="assistiveTechnology"
            label="I use assistive technology, such as a screen reader, to view my educational materials."
            checked={values.assistiveTechnology}
            onChange={(checked) => update("assistiveTechnology", checked)}
          />
        </fieldset>

        <fieldset className="section">
          <legend>Mailing address</legend>
          <p className="section-note">
            Any correspondence mailed to you will be sent to the following address.
          </p>
          <div className="grid">
            <TextField
              {...text("organization")}
              className="span-6"
              label="Organization or in care of"
              optionalNote
              autoComplete="organization"
              maxLength={LIMITS.organization}
            />
            <TextField
              {...text("addressLine1")}
              className="span-6"
              label="Address line 1"
              hint="Limit 35 characters."
              autoComplete="address-line1"
              maxLength={LIMITS.addressLine}
              required
            />
            <TextField
              {...text("addressLine2")}
              className="span-6"
              label="Address line 2"
              optionalNote
              hint="Limit 35 characters."
              autoComplete="address-line2"
              maxLength={LIMITS.addressLine}
            />
            <TextField
              {...text("city")}
              className="span-6"
              label="City"
              autoComplete="address-level2"
              maxLength={LIMITS.city}
              required
            />
            <SelectField
              name="state"
              className="span-4"
              label="State"
              value={values.state}
              onChange={(value) => update("state", value)}
              onBlur={() => {
                checkField("state");
                if (values.postalCode !== "") checkField("postalCode");
              }}
              error={errors.state}
              autoComplete="address-level1"
              required
            >
              <option value="">Choose a state</option>
              {STATE_OPTIONS.map((state) => (
                <option key={state.code} value={state.code}>
                  {state.name}
                </option>
              ))}
            </SelectField>
            <TextField
              {...text("postalCode")}
              className="span-2"
              label="ZIP code"
              inputMode="numeric"
              autoComplete="postal-code"
              maxLength={LIMITS.postalCode}
              identifier
              required
            />
            <TextField
              name="country"
              className="span-6"
              label="Country"
              value="United States"
              hint="Applications are open to United States addresses for now."
              readOnly
            />
          </div>
        </fieldset>

        <fieldset className="section">
          <legend>Phone and email</legend>
          <p className="section-note">Give at least one phone number.</p>
          <div className="grid">
            <TextField
              {...text("mobilePhone")}
              className="span-3"
              label="Mobile phone number"
              type="tel"
              autoComplete="mobile tel"
              maxLength={LIMITS.phone}
              placeholder="555-234-5678"
            />
            <TextField
              {...text("homePhone")}
              className="span-3"
              label="Home phone number"
              type="tel"
              autoComplete="home tel"
              maxLength={LIMITS.phone}
              placeholder="555-234-5678"
            />
            <TextField
              name="email"
              className="span-6"
              label="Email address"
              type="email"
              value={session.email}
              hint="This is the address you confirmed. To use a different one, save, then sign in with it."
              readOnly
            />
          </div>
        </fieldset>

        <fieldset className="section">
          <legend>Membership type</legend>
          <div className="grid">
            <SelectField
              name="membershipType"
              className="span-4"
              label="Membership type"
              value={values.membershipType}
              onChange={(value) => update("membershipType", value as FormValues["membershipType"])}
              error={errors.membershipType}
              hint="Choose New unless you are, or have been, a Toastmasters member."
              required
            >
              {MEMBERSHIP_TYPES.map((type) => (
                <option key={type} value={type}>
                  {MEMBERSHIP_TYPE_LABELS[type]}
                </option>
              ))}
            </SelectField>
            <TextField
              {...text("sponsorName")}
              className="span-6"
              label="Who invited you to join?"
              optionalNote
              hint="If a Toastmasters member sponsored you, give their name. A club officer will match it up."
              autoComplete="off"
              maxLength={LIMITS.sponsorName}
            />
          </div>

          {!isNew && (
            <div className="reveal">
              <p className="section-note">
                {isTransfer
                  ? "You’re transferring from another club, so all four of these are needed."
                  : "Fill in what you know. A club officer can help with the rest."}
              </p>
              <div className="grid">
                <TextField
                  {...text("transferDate")}
                  className="span-2"
                  label="Date of transfer"
                  hint="MM/YYYY"
                  inputMode="numeric"
                  maxLength={LIMITS.transferDate}
                  placeholder="12/2026"
                  identifier
                  required={isTransfer}
                  optionalNote={!isTransfer}
                />
                <TextField
                  {...text("previousClubName")}
                  className="span-4"
                  label="Previous club name"
                  maxLength={LIMITS.clubName}
                  required={isTransfer}
                  optionalNote={!isTransfer}
                />
                <TextField
                  {...text("previousClubNumber")}
                  className="span-3"
                  label="Previous club number"
                  inputMode="numeric"
                  maxLength={LIMITS.clubNumber}
                  identifier
                  required={isTransfer}
                  optionalNote={!isTransfer}
                />
                <TextField
                  {...text("memberNumber")}
                  className="span-3"
                  label="Member number"
                  maxLength={LIMITS.memberNumber}
                  identifier
                  required={isTransfer}
                  optionalNote={!isTransfer}
                />
              </div>
            </div>
          )}
        </fieldset>

        <fieldset className="section">
          <legend>Toastmasters International dues and fees</legend>
          <FeesSection
            fees={fees}
            period={context.period}
            membershipType={values.membershipType}
            state={values.state}
          />
        </fieldset>

        <fieldset className="section">
          <legend>Member’s Agreement and Release</legend>
          <MemberAgreement />

          <fieldset
            className="choices"
            aria-describedby={errors.noNonEssentialContact ? "contact-error" : undefined}
          >
            <legend>How may we contact you?</legend>
            <p className="section-note">
              Occasionally we would like to contact you with details of services, educational
              updates, and organizational updates. If you consent to us contacting you for this
              purpose, check the acceptable contact methods.
            </p>
            <div className="choices-row">
              <CheckField
                name="contactMail"
                label="Mail"
                checked={values.contactMail}
                onChange={(checked) => update("contactMail", checked)}
                disabled={optOut}
              />
              <CheckField
                name="contactEmail"
                label="Email"
                checked={values.contactEmail}
                onChange={(checked) => update("contactEmail", checked)}
                disabled={optOut}
              />
              <CheckField
                name="contactPhone"
                label="Phone"
                checked={values.contactPhone}
                onChange={(checked) => update("contactPhone", checked)}
                disabled={optOut}
              />
            </div>
            <CheckField
              name="noNonEssentialContact"
              label="I would rather not receive non-essential communications."
              checked={optOut}
              onChange={(checked) => update("noNonEssentialContact", checked)}
            />
            <FieldError id="contact-error" message={errors.noNonEssentialContact} />
          </fieldset>
          <p className="section-note">
            For the full privacy policy, visit{" "}
            <a
              href="https://www.toastmasters.org/Footer/Privacy-Policy"
              target="_blank"
              rel="noopener noreferrer"
            >
              www.toastmasters.org/Footer/Privacy-Policy
            </a>
            .
          </p>
        </fieldset>

        <fieldset className="section">
          <legend>A Toastmaster’s Promise</legend>
          <ToastmastersPromise />
        </fieldset>

        <fieldset className="section">
          <legend>Verification of applicant</legend>
          <p>
            By my signature below, I agree to the terms of A Toastmaster’s Promise and the Member’s
            Agreement and Release stated above, and certify that I am 18 years of age or older (in
            compliance with the Toastmasters Club Constitution for Clubs of Toastmasters
            International).
          </p>
          <p>
            I acknowledge that my electronic signature on this document is legally equivalent to my
            handwritten signature.
          </p>
          <CheckField
            name="agreeToTerms"
            label="I agree to A Toastmaster’s Promise and the Member’s Agreement and Release."
            checked={signature.agreeToTerms}
            onChange={(checked) => updateSignature("agreeToTerms", checked)}
            error={errors.agreeToTerms}
            required
          />
          <CheckField
            name="certifyAdult"
            label="I am 18 years of age or older."
            checked={signature.certifyAdult}
            onChange={(checked) => updateSignature("certifyAdult", checked)}
            error={errors.certifyAdult}
            required
          />
          <div className="grid">
            <TextField
              name="signature"
              className="span-4 field-signature"
              label="Applicant’s signature"
              hint="Type your full name."
              value={signature.signature}
              onChange={(value) => updateSignature("signature", value)}
              onBlur={() => checkField("signature")}
              error={errors.signature}
              autoComplete="off"
              maxLength={LIMITS.signature}
              required
            />
            <TextField
              name="signatureDate"
              className="span-2"
              label="Date"
              hint="MM/DD/YYYY"
              value={context.today}
              readOnly
            />
          </div>
        </fieldset>

        {errorCount > 0 && Object.keys(errors).length > 0 && (
          <Notice tone="error" role="alert">
            {Object.keys(errors).length === 1
              ? "1 answer needs fixing before you can submit. It’s marked above."
              : `${Object.keys(errors).length} answers need fixing before you can submit. They’re marked above.`}
          </Notice>
        )}
        {formError && (
          <Notice tone="error" role="alert">
            {formError}
          </Notice>
        )}

        <div className="actions actions-final">
          <button type="submit" className="button button-primary" disabled={busy !== null}>
            {busy === "submit" ? "Submitting…" : "Submit application"}
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => void saveForLater()}
            disabled={busy !== null}
          >
            {busy === "later" ? "Saving…" : "Save and finish later"}
          </button>
          <button
            type="button"
            className="button button-quiet"
            onClick={() => setConfirmClear(true)}
            disabled={busy !== null || !hasContent}
          >
            Clear application
          </button>
        </div>
        <p className="hint">
          Saving for later signs you out. To come back, enter your email and we’ll send a new code.
          Unsent applications are deleted after {context.draftTtlDays} days.
        </p>
      </form>

      <ConfirmDialog
        open={confirmClear}
        title="Clear this application?"
        confirmLabel={busy === "clear" ? "Clearing…" : "Clear application"}
        cancelLabel="Keep my answers"
        danger
        busy={busy === "clear"}
        onConfirm={() => void clear()}
        onCancel={() => setConfirmClear(false)}
      >
        <p>This erases every answer on this page and deletes the saved copy. It can’t be undone.</p>
      </ConfirmDialog>
    </main>
  );
}
