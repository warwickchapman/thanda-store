-- Private provider state. Apply in the Accounts database before starting the issuer.
CREATE TABLE IF NOT EXISTS oidc_state (
  model text NOT NULL,
  id text NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (model, id)
);

CREATE INDEX IF NOT EXISTS oidc_state_expiry ON oidc_state (expires_at);
CREATE INDEX IF NOT EXISTS oidc_state_uid ON oidc_state (model, (payload->>'uid'));
CREATE INDEX IF NOT EXISTS oidc_state_user_code ON oidc_state (model, (payload->>'userCode'));
CREATE INDEX IF NOT EXISTS oidc_state_grant ON oidc_state ((payload->>'grantId'));
