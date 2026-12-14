-- A club officer's countersignature. Toastmasters' Add Membership form makes the
-- officer confirm that the application on file carries both the member's
-- signature and a club officer's. These columns are the officer's half.
ALTER TABLE application
  ADD COLUMN officer_signature_name text CHECK (char_length(officer_signature_name) <= 100),
  ADD COLUMN officer_email          text CHECK (char_length(officer_email) <= 254),
  ADD COLUMN officer_signed_at      timestamptz,
  -- All three or none, and only on a submitted application.
  ADD CONSTRAINT application_officer_signature CHECK (
    (officer_signature_name IS NULL AND officer_email IS NULL AND officer_signed_at IS NULL)
    OR (
      status = 'submitted'
      AND officer_signature_name IS NOT NULL
      AND officer_email IS NOT NULL
      AND officer_signed_at IS NOT NULL
    )
  );
