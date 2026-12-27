-- Run once with psql -X -v ON_ERROR_STOP=1 -f install.sql in thanda_store.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE ROLE thanda_accounts LOGIN;
CREATE SCHEMA accounts;
SET LOCAL search_path = accounts;
\ir adapter.sql
\ir identities.sql

GRANT USAGE ON SCHEMA accounts TO thanda_accounts, thanda_user;
GRANT SELECT (subject, store_user_id, enabled) ON identities TO thanda_user;
-- PostgreSQL requires one updatable column for the FOR SHARE login lock.
GRANT SELECT, UPDATE (enabled) ON identities TO thanda_accounts;
GRANT SELECT, INSERT, UPDATE, DELETE ON oidc_state, challenges, mail_budget TO thanda_accounts;
REVOKE ALL ON FUNCTION sync_store_user(), invalidate_identity() FROM PUBLIC;
COMMIT;
