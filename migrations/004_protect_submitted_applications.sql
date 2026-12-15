-- Submitted applications are the club's record of who applied. Nothing in the
-- application deletes one, so a delete is either a mistake (a bug, a careless
-- statement in a later migration) or a deliberate clean-up. From here on the
-- database refuses unless the transaction says it is deliberate:
--
--   BEGIN;
--   SET LOCAL app.allow_submitted_delete = 'on';
--   DELETE FROM application WHERE id = '…';
--   COMMIT;
--
-- Covered: DELETE of a submitted application, including through the cascade
-- when its user is deleted; turning a submitted application back into a draft
-- (drafts may be deleted, so that would be a way round); and TRUNCATE.
-- Not covered: DROP TABLE, which no trigger can stop. Backups are for that.
CREATE FUNCTION protect_submitted_application() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.allow_submitted_delete', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' AND OLD.status = 'submitted' THEN
    RAISE EXCEPTION 'submitted applications are protected from deletion'
      USING HINT = 'To delete one on purpose, run SET LOCAL app.allow_submitted_delete = ''on'' in the same transaction.';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'submitted' AND NEW.status IS DISTINCT FROM 'submitted' THEN
    RAISE EXCEPTION 'a submitted application cannot be turned back into a draft'
      USING HINT = 'To do it on purpose, run SET LOCAL app.allow_submitted_delete = ''on'' in the same transaction.';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER application_protect_submitted
  BEFORE DELETE OR UPDATE OF status ON application
  FOR EACH ROW EXECUTE FUNCTION protect_submitted_application();

CREATE FUNCTION protect_application_from_truncate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.allow_submitted_delete', true) = 'on' THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'the application table is protected from TRUNCATE'
    USING HINT = 'To empty it on purpose, run SET LOCAL app.allow_submitted_delete = ''on'' in the same transaction.';
END;
$$;

CREATE TRIGGER application_protect_truncate
  BEFORE TRUNCATE ON application
  FOR EACH STATEMENT EXECUTE FUNCTION protect_application_from_truncate();
