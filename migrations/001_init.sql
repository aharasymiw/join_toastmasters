-- Evaluation Forum membership applications: initial schema.
-- Applied by scripts/migrate.ts inside one transaction.

-- ---------------------------------------------------------------------------
-- updated_at maintenance. created_at is set once by a column default and is
-- never written by the application; this trigger owns updated_at.
-- ---------------------------------------------------------------------------
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- better-auth tables. Column names are better-auth's own (camelCase); it
-- maintains "createdAt" / "updatedAt" on every write. Regenerate with
-- scripts/print-auth-schema.ts after upgrading better-auth.
-- ---------------------------------------------------------------------------
CREATE TABLE "user" (
  "id"            text PRIMARY KEY,
  "name"          text NOT NULL,
  "email"         text NOT NULL UNIQUE CHECK (char_length("email") <= 254),
  "emailVerified" boolean NOT NULL,
  "image"         text,
  "createdAt"     timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "session" (
  "id"        text PRIMARY KEY,
  "expiresAt" timestamptz NOT NULL,
  "token"     text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz NOT NULL,
  "ipAddress" text,
  "userAgent" text,
  "userId"    text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE
);
CREATE INDEX "session_userId_idx" ON "session" ("userId");
CREATE INDEX "session_expiresAt_idx" ON "session" ("expiresAt");

CREATE TABLE "account" (
  "id"                    text PRIMARY KEY,
  "accountId"             text NOT NULL,
  "providerId"            text NOT NULL,
  "userId"                text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "accessToken"           text,
  "refreshToken"          text,
  "idToken"               text,
  "accessTokenExpiresAt"  timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  "scope"                 text,
  "password"              text,
  "createdAt"             timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"             timestamptz NOT NULL
);
CREATE INDEX "account_userId_idx" ON "account" ("userId");

-- One-time codes live here, hashed, until they expire or are used.
CREATE TABLE "verification" (
  "id"         text PRIMARY KEY,
  "identifier" text NOT NULL,
  "value"      text NOT NULL,
  "expiresAt"  timestamptz NOT NULL,
  "createdAt"  timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");
CREATE INDEX "verification_expiresAt_idx" ON "verification" ("expiresAt");

-- ---------------------------------------------------------------------------
-- Rate limiting. Keys are HMACs; no email address or IP is stored readable.
-- ---------------------------------------------------------------------------
CREATE TABLE rate_limit (
  key        text PRIMARY KEY CHECK (char_length(key) <= 128),
  count      integer NOT NULL CHECK (count >= 1),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rate_limit_expires_at_idx ON rate_limit (expires_at);
CREATE TRIGGER rate_limit_set_updated_at BEFORE UPDATE ON rate_limit
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Applications. One per person. A row is a draft until it is submitted;
-- drafts carry an expires_at 30 days after their last save.
-- ---------------------------------------------------------------------------
CREATE TABLE application (
  id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL UNIQUE REFERENCES "user" ("id") ON DELETE CASCADE,
  status  text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  email   text NOT NULL CHECK (char_length(email) <= 254),

  -- Club information (the club itself is fixed; the applicant may give these)
  club_number text CHECK (char_length(club_number) <= 8),
  club_city   text CHECK (char_length(club_city) <= 50),

  -- Applicant information
  assistive_technology boolean NOT NULL DEFAULT false,
  gender        text CHECK (gender IN ('male', 'female', 'non_binary', 'decline')),
  last_name     text CHECK (char_length(last_name) <= 50),
  first_name    text CHECK (char_length(first_name) <= 50),
  middle_name   text CHECK (char_length(middle_name) <= 50),
  organization  text CHECK (char_length(organization) <= 60),
  address_line1 text CHECK (char_length(address_line1) <= 35),
  address_line2 text CHECK (char_length(address_line2) <= 35),
  city          text CHECK (char_length(city) <= 50),
  state         text CHECK (state ~ '^[A-Z]{2}$'),
  country       text NOT NULL DEFAULT 'US' CHECK (country = 'US'),
  postal_code   text CHECK (char_length(postal_code) <= 10),
  home_phone    text CHECK (char_length(home_phone) <= 25),
  mobile_phone  text CHECK (char_length(mobile_phone) <= 25),

  -- Membership type
  membership_type text NOT NULL DEFAULT 'new'
    CHECK (membership_type IN ('new', 'dual', 'transfer', 'reinstated', 'renewing')),
  transfer_date        text CHECK (char_length(transfer_date) <= 7),
  previous_club_name   text CHECK (char_length(previous_club_name) <= 80),
  previous_club_number text CHECK (char_length(previous_club_number) <= 8),
  member_number        text CHECK (char_length(member_number) <= 13),

  -- Contact preferences
  contact_mail             boolean NOT NULL DEFAULT false,
  contact_email            boolean NOT NULL DEFAULT false,
  contact_phone            boolean NOT NULL DEFAULT false,
  no_non_essential_contact boolean NOT NULL DEFAULT false,

  -- Fees, computed by the server at submission. Integer US cents.
  membership_start           date,
  new_member_fee_cents       integer CHECK (new_member_fee_cents >= 0),
  dues_cents                 integer CHECK (dues_cents >= 0),
  tax_rate_millipercent      integer CHECK (tax_rate_millipercent BETWEEN 0 AND 100000),
  sales_tax_cents            integer CHECK (sales_tax_cents >= 0),
  total_international_cents  integer CHECK (total_international_cents >= 0),
  club_new_member_fee_cents  integer CHECK (club_new_member_fee_cents >= 0),
  club_dues_cents            integer CHECK (club_dues_cents >= 0),
  total_club_cents           integer CHECK (total_club_cents >= 0),
  tax_table_version          text CHECK (char_length(tax_table_version) <= 64),

  -- Verification of applicant (typed electronic signature)
  signature_name       text CHECK (char_length(signature_name) <= 100),
  signed_at            timestamptz,
  signature_ip         text CHECK (char_length(signature_ip) <= 64),
  signature_user_agent text CHECK (char_length(signature_user_agent) <= 512),

  submitted_at         timestamptz,
  confirmation_sent_at timestamptz,
  expires_at           timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),

  -- Drafts expire; submitted applications do not.
  CONSTRAINT application_expiry CHECK (
    (status = 'draft' AND expires_at IS NOT NULL) OR (status = 'submitted' AND expires_at IS NULL)
  ),

  -- A submitted application is complete and well-formed, whatever the app did.
  CONSTRAINT application_submitted_complete CHECK (
    status = 'draft' OR (
      gender IS NOT NULL
      AND last_name IS NOT NULL AND first_name IS NOT NULL
      AND address_line1 IS NOT NULL AND city IS NOT NULL AND state IS NOT NULL
      AND postal_code ~ '^\d{5}(-\d{4})?$'
      AND (home_phone IS NOT NULL OR mobile_phone IS NOT NULL)
      AND (home_phone IS NULL OR home_phone ~ '^\+1\d{10}$')
      AND (mobile_phone IS NULL OR mobile_phone ~ '^\+1\d{10}$')
      AND (transfer_date IS NULL OR transfer_date ~ '^(0[1-9]|1[0-2])/\d{4}$')
      AND (previous_club_number IS NULL OR previous_club_number ~ '^\d{1,8}$')
      AND club_number ~ '^\d{1,8}$' AND club_city IS NOT NULL
      AND (member_number IS NULL OR member_number ~ '^(PN-)?\d{1,10}$')
      AND NOT (no_non_essential_contact AND (contact_mail OR contact_email OR contact_phone))
      AND membership_start IS NOT NULL
      AND new_member_fee_cents IS NOT NULL AND dues_cents IS NOT NULL
      AND tax_rate_millipercent IS NOT NULL AND sales_tax_cents IS NOT NULL
      AND total_international_cents = new_member_fee_cents + dues_cents + sales_tax_cents
      AND club_new_member_fee_cents IS NOT NULL AND club_dues_cents IS NOT NULL
      AND total_club_cents = total_international_cents + club_new_member_fee_cents + club_dues_cents
      AND signature_name IS NOT NULL AND signed_at IS NOT NULL
      AND submitted_at IS NOT NULL
    )
  ),

  CONSTRAINT application_transfer_complete CHECK (
    status = 'draft' OR membership_type <> 'transfer' OR (
      transfer_date IS NOT NULL AND previous_club_name IS NOT NULL
      AND previous_club_number IS NOT NULL AND member_number IS NOT NULL
    )
  )
);

CREATE INDEX application_draft_expiry_idx ON application (expires_at) WHERE status = 'draft';
CREATE INDEX application_submitted_at_idx ON application (submitted_at) WHERE status = 'submitted';
CREATE TRIGGER application_set_updated_at BEFORE UPDATE ON application
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
