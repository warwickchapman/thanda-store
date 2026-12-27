-- Run once as the database owner with the accounts schema first on search_path.
-- A null store_user_id is a standalone identity with no Store access.
CREATE TABLE identities (
  subject uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_user_id bigint UNIQUE REFERENCES public.portal_users(id) ON DELETE CASCADE,
  email text NOT NULL,
  password_hash text NOT NULL,
  enabled boolean NOT NULL
);
CREATE UNIQUE INDEX identities_email ON identities (lower(email));

CREATE TABLE challenges (
  subject uuid PRIMARY KEY REFERENCES identities ON DELETE CASCADE,
  interaction text NOT NULL UNIQUE,
  code_mac text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0
);

CREATE TABLE mail_budget (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  resume_at timestamptz NOT NULL DEFAULT now(),
  remaining integer
);
INSERT INTO mail_budget DEFAULT VALUES;

-- Store still manages invitations and changes for its own users. Preserve
-- subjects on password reset. Never transfer a subject to a replacement user.
CREATE FUNCTION sync_store_user() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = pg_catalog, accounts AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    lower(NEW.email) IS DISTINCT FROM lower(OLD.email) OR
    NEW.organisation_id IS DISTINCT FROM OLD.organisation_id OR
    NEW.is_active IS DISTINCT FROM OLD.is_active OR
    NEW.archived_at IS DISTINCT FROM OLD.archived_at OR
    NEW.password_hash IS DISTINCT FROM OLD.password_hash
  ) THEN
    DELETE FROM public.portal_sessions WHERE user_id = NEW.id OR impersonated_user_id = NEW.id;
    IF lower(NEW.email) IS DISTINCT FROM lower(OLD.email) OR
       NEW.organisation_id IS DISTINCT FROM OLD.organisation_id OR
       NOT NEW.is_active OR NEW.archived_at IS NOT NULL THEN
      DELETE FROM identities WHERE store_user_id = OLD.id;
    END IF;
  END IF;
  INSERT INTO identities (store_user_id, email, password_hash, enabled)
    VALUES (NEW.id, lower(NEW.email), NEW.password_hash, NEW.is_active AND NEW.archived_at IS NULL)
    ON CONFLICT (store_user_id) DO UPDATE SET email = excluded.email,
      password_hash = excluded.password_hash, enabled = excluded.enabled;
  RETURN NULL;
END;
$$;

CREATE FUNCTION invalidate_identity() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, accounts AS $$
BEGIN
  DELETE FROM challenges WHERE subject = OLD.subject;
  DELETE FROM oidc_state WHERE payload->>'accountId' = OLD.subject::text
    OR payload#>>'{result,login,accountId}' = OLD.subject::text;
  RETURN NULL;
END;
$$;
CREATE TRIGGER invalidate_deleted AFTER DELETE ON identities
  FOR EACH ROW EXECUTE FUNCTION invalidate_identity();
CREATE TRIGGER invalidate_changed AFTER UPDATE ON identities
  FOR EACH ROW WHEN (OLD.password_hash IS DISTINCT FROM NEW.password_hash OR
    OLD.email IS DISTINCT FROM NEW.email OR OLD.enabled IS DISTINCT FROM NEW.enabled)
  EXECUTE FUNCTION invalidate_identity();

LOCK TABLE public.portal_users IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO identities (store_user_id, email, password_hash, enabled)
  SELECT id, lower(email), password_hash, is_active AND archived_at IS NULL FROM public.portal_users;
CREATE TRIGGER sync_accounts
  AFTER INSERT OR UPDATE OF email, organisation_id, is_active, archived_at, password_hash
  ON public.portal_users FOR EACH ROW EXECUTE FUNCTION sync_store_user();
