import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MEMBERSHIP_TYPE_LABELS, MONTH_NAMES } from "../shared/fees.ts";
import {
  clubCentralRows,
  type ClubCentralRow,
  type OfficerApplication,
  type OfficerListItem,
} from "../shared/officer.ts";
import { formatDay } from "./ApplicationForm.tsx";
import { api } from "./api.ts";
import { CheckField, Notice, TextField } from "./fields.tsx";

const CLUB_CENTRAL_URL =
  "https://www.toastmasters.org/my-toastmasters/profile/club-central/club-membership/add-membership";

function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * The club officer's page: every submitted application, each laid out in the
 * order of Toastmasters' Add Membership form, with a plain-text copy of every
 * answer, and the officer's countersignature.
 */
export function OfficerDesk(props: {
  email: string;
  onSignOut: () => void;
  onSessionEnded: () => void;
}) {
  const [list, setList] = useState<OfficerListItem[] | null>(null);
  const [open, setOpen] = useState<OfficerApplication | null>(null);
  const [error, setError] = useState<string>();
  const { onSessionEnded } = props;

  const loadList = useCallback(async () => {
    const result = await api.officerList();
    if (result.ok) {
      setList(result.data.applications);
      setError(undefined);
    } else if (result.error.status === 401) {
      onSessionEnded();
    } else {
      setError(result.error.message);
    }
  }, [onSessionEnded]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  async function show(id: string) {
    setError(undefined);
    const result = await api.officerGet(id);
    if (result.ok) {
      setOpen(result.data.application);
      window.scrollTo({ top: 0 });
    } else if (result.error.status === 401) {
      onSessionEnded();
    } else {
      setError(result.error.message);
    }
  }

  const waiting = list?.filter((item) => item.officerSignedAt === null).length ?? 0;

  if (open) {
    return (
      <ApplicationView
        application={open}
        onBack={() => {
          setOpen(null);
          void loadList();
        }}
        onChanged={setOpen}
        onSessionEnded={onSessionEnded}
      />
    );
  }

  return (
    <main className="page">
      <h1 tabIndex={-1}>Membership applications</h1>
      <p className="lede">
        Signed in as <strong>{props.email}</strong>, a club officer.
      </p>

      {error && (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      )}

      {list === null && !error && <p role="status">Loading…</p>}
      {list && list.length === 0 && <p>No applications have been submitted yet.</p>}
      {list && list.length > 0 && (
        <>
          <p>
            {waiting === 0
              ? "Every application is countersigned."
              : `${waiting} ${waiting === 1 ? "application needs" : "applications need"} your countersignature.`}
          </p>
          <ul className="officer-list">
            {list.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="officer-list-item"
                  onClick={() => void show(item.id)}
                >
                  <span className="officer-list-name">
                    {item.firstName} {item.lastName}
                  </span>
                  <span className="officer-list-meta">
                    {MEMBERSHIP_TYPE_LABELS[item.membershipType]} · submitted{" "}
                    {formatDay(item.submittedAt)}
                  </span>
                  <span
                    className={`officer-badge ${item.officerSignedAt ? "officer-badge-done" : ""}`}
                  >
                    {item.officerSignedAt ? "Countersigned" : "Needs countersignature"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="actions">
        <button type="button" className="button button-secondary" onClick={props.onSignOut}>
          Sign out
        </button>
      </div>
    </main>
  );
}

function ApplicationView(props: {
  application: OfficerApplication;
  onBack: () => void;
  onChanged: (application: OfficerApplication) => void;
  onSessionEnded: () => void;
}) {
  const app = props.application;
  const rows = clubCentralRows(app);
  const needsAttention = rows.some((row) => row.lossy);

  return (
    <main className="page">
      <p>
        <button type="button" className="button button-quiet" onClick={props.onBack}>
          ← All applications
        </button>
      </p>
      <h1 tabIndex={-1}>
        {app.firstName} {app.lastName}
      </h1>
      <p className="lede">
        {MEMBERSHIP_TYPE_LABELS[app.membershipType]} · submitted {formatDay(app.submittedAt)}
      </p>
      <Countersignature
        application={app}
        onChanged={props.onChanged}
        onSessionEnded={props.onSessionEnded}
      />

      <section className="section">
        <h2>For Club Central</h2>
        <p className="section-note">
          In the same order as Toastmasters’{" "}
          <a href={CLUB_CENTRAL_URL} target="_blank" rel="noopener noreferrer">
            Add Membership form
          </a>
          . Copy buttons give plain English letters, which is all that form accepts.
        </p>
        {needsAttention && (
          <Notice tone="error">
            Part of this application can’t be written in plain English letters, so it is missing
            from the copy. Ask the applicant how they spell it for Toastmasters.
          </Notice>
        )}
        <table className="officer-table">
          <tbody>
            {rows.map((row) => (
              <Row key={row.label} row={row} />
            ))}
          </tbody>
        </table>
      </section>

      <section className="section">
        <h2>Also on the application</h2>
        <dl className="facts">
          <Fact label="Club number" value={app.clubNumber} />
          <Fact label="Club city" value={app.clubCity} />
          {app.membershipType !== "new" && (
            <>
              <Fact label="Transfer date" value={app.transferDate} />
              <Fact label="Previous club" value={app.previousClubName} />
              <Fact label="Previous club number" value={app.previousClubNumber} />
              <Fact label="Member number" value={app.memberNumber} />
            </>
          )}
          <Fact
            label="Dues period starts"
            value={`${MONTH_NAMES[app.fees.period.month - 1]} ${app.fees.period.year}`}
          />
          <Fact label="New member fee" value={dollars(app.fees.newMemberFeeCents)} />
          <Fact label="Dues" value={dollars(app.fees.duesCents)} />
          <Fact label="Estimated sales tax" value={dollars(app.fees.salesTaxCents)} />
          <Fact label="Total to Toastmasters" value={dollars(app.fees.totalInternationalCents)} />
          <Fact
            label="Member’s signature"
            value={`${app.memberSignature.name}, ${formatDay(app.memberSignature.signedAt)}`}
          />
        </dl>
      </section>
    </main>
  );
}

function Fact(props: { label: string; value: string }) {
  return (
    <div>
      <dt>{props.label}</dt>
      <dd>{props.value || "—"}</dd>
    </div>
  );
}

function Row(props: { row: ClubCentralRow }) {
  const { row } = props;
  const [copied, setCopied] = useState(false);
  const changed = row.copy !== undefined && row.copy !== row.value;

  async function copy() {
    if (row.copy === undefined) return;
    try {
      await navigator.clipboard.writeText(row.copy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <tr>
      <th scope="row">{row.label}</th>
      <td>
        {row.value === "" ? (
          <span className="optional">Left blank</span>
        ) : (
          <>
            <span className="officer-value">{row.copy ?? row.value}</span>
            {changed && <span className="hint officer-original">As typed: {row.value}</span>}
            {row.lossy && (
              <span className="error officer-original">Ask the applicant how to spell this.</span>
            )}
          </>
        )}
      </td>
      <td className="officer-copy">
        {row.copy !== undefined && row.copy !== "" && (
          <button
            type="button"
            className="button button-quiet"
            onClick={() => void copy()}
            aria-label={`Copy ${row.label}`}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        )}
      </td>
    </tr>
  );
}

function Countersignature(props: {
  application: OfficerApplication;
  onChanged: (application: OfficerApplication) => void;
  onSessionEnded: () => void;
}) {
  const app = props.application;
  const [signature, setSignature] = useState("");
  const [certify, setCertify] = useState(false);
  const [errors, setErrors] = useState<{ signature?: string; certify?: string }>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (app.officerSignature) {
    return (
      <Notice tone="success" role="status">
        Countersigned by <strong>{app.officerSignature.name}</strong> ({app.officerSignature.email})
        on {formatDay(app.officerSignature.signedAt)}. The application on file now carries both
        signatures, so you can confirm that in Club Central.
      </Notice>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setMessage(undefined);
    setBusy(true);
    const result = await api.countersign(app.id, signature, certify);
    setBusy(false);
    if (result.ok) {
      props.onChanged(result.data.application);
      return;
    }
    if (result.error.status === 401) {
      props.onSessionEnded();
    } else if (result.error.code === "ALREADY_COUNTERSIGNED" && result.error.application) {
      props.onChanged(result.error.application);
    } else if (result.error.fields) {
      setErrors(result.error.fields);
    } else {
      setMessage(result.error.message);
    }
  }

  return (
    <form className="card" onSubmit={(event) => void submit(event)} noValidate>
      <h2>Countersign as a club officer</h2>
      <p>
        Toastmasters asks you to confirm that the application on file carries both the member’s
        signature and a club officer’s. {app.memberSignature.name} signed on{" "}
        {formatDay(app.memberSignature.signedAt)}. Add yours here before you add them in Club
        Central.
      </p>
      {message && (
        <Notice tone="error" role="alert">
          {message}
        </Notice>
      )}
      <CheckField
        name="certify"
        label="I certify that this member has joined the club and will receive proper orientation and mentoring."
        checked={certify}
        onChange={(checked) => {
          setCertify(checked);
          setErrors((current) => ({ ...current, certify: undefined }));
        }}
        error={errors.certify}
      />
      <div className="grid">
        <TextField
          name="officerSignature"
          className="span-4 field-signature"
          label="Club officer’s signature (type your full name)"
          value={signature}
          onChange={(value) => {
            setSignature(value);
            setErrors((current) => ({ ...current, signature: undefined }));
          }}
          error={errors.signature}
          autoComplete="name"
          maxLength={100}
          required
        />
      </div>
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          {busy ? "Signing…" : "Countersign"}
        </button>
      </div>
    </form>
  );
}
