-- Who invited the applicant. Toastmasters' Add Membership form asks the
-- officer for a sponsor, so the applicant can tell us here. Optional.
ALTER TABLE application
  ADD COLUMN sponsor_name text CHECK (char_length(sponsor_name) <= 100);
