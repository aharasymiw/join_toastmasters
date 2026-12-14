import { useCallback, useEffect, useRef, useState } from "react";
import { MEMBERSHIP_TYPE_LABELS } from "../shared/fees.ts";
import { ApplicationForm, formatDay } from "./ApplicationForm.tsx";
import { FeeSummary } from "./Fees.tsx";
import { OfficerDesk } from "./OfficerDesk.tsx";
import { SignIn } from "./SignIn.tsx";
import { api, type Session, type SubmittedApplication } from "./api.ts";
import { Notice } from "./fields.tsx";

const CLUB_NAME = "Evaluation Forum";
const DRAFT_TTL_DAYS = 30;

type Screen =
  | { name: "loading" }
  | { name: "unreachable"; message: string }
  | { name: "sign-in"; notice?: string }
  | { name: "form"; session: Session }
  | { name: "officer"; email: string }
  | { name: "saved"; expiresAt: string }
  | {
      name: "submitted";
      application: SubmittedApplication;
      /** null: they came back later, so we no longer know. */
      confirmationSent: boolean | null;
      email: string;
      signedIn: boolean;
    };

export function App() {
  const [screen, setScreen] = useState<Screen>({ name: "loading" });
  const headingRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const result = await api.session();
    if (!result.ok) {
      setScreen({ name: "unreachable", message: result.error.message });
      return;
    }
    const session = result.data;
    if (!session.signedIn) {
      setScreen({ name: "sign-in" });
    } else if (session.officer) {
      setScreen({ name: "officer", email: session.email });
    } else {
      if (session.application.status === "submitted") {
        setScreen({
          name: "submitted",
          application: session.application,
          confirmationSent: null,
          email: session.email,
          signedIn: true,
        });
      } else {
        setScreen({ name: "form", session });
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // A new screen is a new page as far as a screen reader or keyboard user is
  // concerned: start them at the top of it.
  useEffect(() => {
    if (screen.name === "loading") return;
    window.scrollTo({ top: 0 });
    headingRef.current?.querySelector<HTMLElement>("h1")?.focus();
  }, [screen.name]);

  const sessionEnded = useCallback(() => {
    setScreen({
      name: "sign-in",
      notice:
        "You were signed out after an hour without activity. Sign in again to pick up where you left off. The last few seconds of typing may not have been saved.",
    });
  }, []);

  async function signOut() {
    await api.signOut();
    setScreen({ name: "sign-in" });
  }

  return (
    <>
      <header className="masthead">
        <p className="wordmark">{CLUB_NAME}</p>
        <p className="masthead-note">A Toastmasters club</p>
      </header>

      <div ref={headingRef}>
        {screen.name === "loading" && (
          <main className="page page-narrow" aria-busy="true">
            <p className="lede" role="status">
              Loading…
            </p>
          </main>
        )}

        {screen.name === "unreachable" && (
          <main className="page page-narrow">
            <h1 tabIndex={-1}>We can’t load the application right now</h1>
            <Notice tone="error" role="alert">
              {screen.message}
            </Notice>
            <div className="actions">
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  setScreen({ name: "loading" });
                  void load();
                }}
              >
                Try again
              </button>
            </div>
          </main>
        )}

        {screen.name === "sign-in" && (
          <SignIn
            clubName={CLUB_NAME}
            notice={screen.notice}
            onSignedIn={() => {
              setScreen({ name: "loading" });
              void load();
            }}
          />
        )}

        {screen.name === "form" && (
          <ApplicationForm
            session={screen.session}
            onSavedForLater={(expiresAt) => setScreen({ name: "saved", expiresAt })}
            onSubmitted={(application, confirmationSent) =>
              setScreen({
                name: "submitted",
                application,
                confirmationSent,
                email: screen.session.email,
                signedIn: false,
              })
            }
            onSignedOut={() => setScreen({ name: "sign-in" })}
            onSessionEnded={sessionEnded}
          />
        )}

        {screen.name === "officer" && (
          <OfficerDesk
            email={screen.email}
            onSignOut={() => void signOut()}
            onSessionEnded={sessionEnded}
          />
        )}

        {screen.name === "saved" && (
          <main className="page page-narrow">
            <h1 tabIndex={-1}>Saved. Finish it by {formatDay(screen.expiresAt)}.</h1>
            <p className="lede">
              Your application is saved and you’re signed out. It hasn’t been sent to the club yet.
            </p>
            <div className="retention" role="note">
              <p>
                <strong>Unsent applications are deleted after {DRAFT_TTL_DAYS} days.</strong> If you
                don’t submit this one by {formatDay(screen.expiresAt)}, it is erased and you would
                need to start again.
              </p>
            </div>
            <h2>To pick it up again</h2>
            <ol className="steps">
              <li>Come back to this page.</li>
              <li>Enter the same email address. We send you a new code.</li>
              <li>Enter your email and the code. Your answers will be waiting.</li>
            </ol>
            <div className="actions">
              <button
                type="button"
                className="button button-primary"
                onClick={() => setScreen({ name: "sign-in" })}
              >
                Continue now instead
              </button>
            </div>
          </main>
        )}

        {screen.name === "submitted" && (
          <main className="page page-narrow">
            <h1 tabIndex={-1}>
              {screen.confirmationSent === null
                ? "Your application is with the club"
                : `Application submitted. Thank you, ${screen.application.firstName}.`}
            </h1>
            <p className="lede">
              Someone from the club will reach out to you in a day or two with next steps.
            </p>

            {screen.confirmationSent === true && (
              <Notice tone="success" role="status">
                We emailed a confirmation to <strong>{screen.email}</strong>.
              </Notice>
            )}
            {screen.confirmationSent === false && (
              <Notice tone="info" role="status">
                Your application is safely submitted, but we couldn’t send the confirmation email to{" "}
                <strong>{screen.email}</strong>. You don’t need to do anything.
              </Notice>
            )}

            <dl className="facts">
              <div>
                <dt>Submitted</dt>
                <dd>{formatDay(screen.application.submittedAt)}</dd>
              </div>
              <div>
                <dt>Membership type</dt>
                <dd>{MEMBERSHIP_TYPE_LABELS[screen.application.membershipType]}</dd>
              </div>
            </dl>

            <FeeSummary
              fees={screen.application.fees}
              period={screen.application.fees.period}
              membershipType={screen.application.membershipType}
            />
            <p className="hint">
              You don’t need to pay anything yet. Sales tax is an estimate; Toastmasters
              International sets the final amount when the club files your application.
            </p>

            {screen.signedIn && (
              <div className="actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void signOut()}
                >
                  Sign out
                </button>
              </div>
            )}
          </main>
        )}
      </div>

      <footer className="colophon">
        <p>
          {CLUB_NAME} is a member club of Toastmasters International. Questions about membership?
          Reply to any email we send you.
        </p>
      </footer>
    </>
  );
}
