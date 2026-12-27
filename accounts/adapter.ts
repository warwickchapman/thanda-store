import type { AdapterFactory, AdapterPayload } from 'oidc-provider';
import type { Pool } from 'pg';

export function postgresAdapter(pool: Pool): AdapterFactory {
  let nextCleanup = 0;

  return (model) => {
    async function lookup(field: 'id' | "payload->>'uid'" | "payload->>'userCode'", value: string) {
      const { rows } = await pool.query<{ payload: AdapterPayload }>(
        `SELECT payload FROM oidc_state
         WHERE model = $1 AND ${field} = $2 AND expires_at > now() LIMIT 2`,
        [model, value],
      );
      // An ambiguous device code or session identifier cannot identify an account.
      return rows.length === 1 ? rows[0]?.payload : undefined;
    }

    return {
      find: (id) => lookup('id', id),
      findByUid: (uid) => lookup("payload->>'uid'", uid),
      findByUserCode: (code) => lookup("payload->>'userCode'", code),

      async upsert(id, payload, expiresIn) {
        // Expiry is enforced in every lookup. Reclaim space without a separate job.
        if (Date.now() >= nextCleanup) {
          nextCleanup = Date.now() + 60_000;
          await pool.query('DELETE FROM oidc_state WHERE expires_at <= now()');
        }
        const result = await pool.query(
          `INSERT INTO oidc_state (model, id, payload, expires_at)
           VALUES ($1, $2, $3, coalesce(now() + $4::double precision * interval '1 second', 'infinity'))
           ON CONFLICT (model, id) DO UPDATE
           SET payload = excluded.payload, expires_at = excluded.expires_at
           WHERE oidc_state.expires_at <= now() OR
             (oidc_state.model <> 'ReplayDetection' AND NOT oidc_state.payload ? 'consumed')`,
          [model, id, payload, expiresIn],
        );
        if (result.rowCount !== 1) throw new Error('OIDC state already used');
      },

      async consume(id) {
        const result = await pool.query(
          `UPDATE oidc_state SET payload = payload || '{"consumed":true}'::jsonb
           WHERE model = $1 AND id = $2 AND expires_at > now() AND NOT payload ? 'consumed'`,
          [model, id],
        );
        if (result.rowCount !== 1) throw new Error('OIDC state unavailable');
      },

      async destroy(id) {
        await pool.query('DELETE FROM oidc_state WHERE model = $1 AND id = $2', [model, id]);
      },

      async revokeByGrantId(grantId) {
        // The provider handles Grant and Interaction lifetimes separately.
        await pool.query(
          `DELETE FROM oidc_state WHERE payload->>'grantId' = $1
           AND model IN ('AccessToken', 'AuthorizationCode', 'RefreshToken', 'DeviceCode',
                         'BackchannelAuthenticationRequest', 'PreAuthorizedCode')`,
          [grantId],
        );
      },
    };
  };
}
