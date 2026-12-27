# Thanda Accounts

Start at Store or Live. Use the existing Store email and password and enter
the six-digit code sent to that address. Opening the other application in
the same browser reuses the Accounts session. Store and Live keep their
own host-only sessions. Sign out of the current app and confirm sign-out
at Accounts to stop new single sign-ins. On a shared computer, also sign
out of any other application already open.

## Identity and access

The issuer is `https://accounts.thanda.solar`. A UUID identifies a person.
Store uses the verified subject to look up the existing portal user and
checks current eligibility at each sign-in. Store remains responsible for
invitations, password resets, pricing, company membership, Xero eligibility
and customer view. Customer view never changes the identity at Accounts.
Live grants access according to its existing numeric owner and operator
records. A Store administrator has no automatic Live privileges.

The Accounts service runs separately from Next.js and uses the accounts
schema in Store PostgreSQL. A database trigger keeps the bcrypt hash and
email in sync with Store-managed credentials, including invitations. An
identity with a null store_user_id has no Store access. There is no
self-service enrolment or password recovery for such an identity yet.
Resetting a password keeps its subject and invalidates outstanding codes,
Accounts sessions and Store sessions. Changing company or email, disabling
or archiving rotates the subject to prevent a reassigned login inheriting
Live access. Transfer existing devices only after verifying the new owner.
A Live session can remain valid for the remainder of its one-hour lifetime.

## Operations

- Run Node 22.18 or later. Use Node 24.12 or later for local tests. In
  `accounts/`, run `npm ci`, `npm run typecheck` and `npm test`. The tests
  require OpenSSL, initdb and pg_ctl and use temporary local fixtures.
- Once on a fresh deployment, create the thanda_accounts system user.
  With Store tables already present, run `psql -X -v ON_ERROR_STOP=1 -d thanda_store -f install.sql`
  from accounts as the database administrator. The service connects over
  a local peer-authenticated socket. Store can read just the mapping columns.
- Install committed accounts sources in `/opt/thanda-accounts`, run
  `npm ci --omit=dev --ignore-scripts` and install thanda-accounts.service.
  Keep `/etc/thanda-accounts.json` outside Git with root ownership and
  read access for the service group only. Use the Settings fields in
  provider.ts plus otpKey, mailKey and from. Use independent random secrets
  of at least 32 bytes and a private RSA signing JWK with kid, RS256 and sig.
  Keep the signing key stable across restarts.
- The existing accounts host forwards HTTPS through Caddy to a dedicated,
  source-restricted Nginx location on the Store host, then to loopback port
  3091. Preserve the public issuer and scheme. Suppress access logs on this
  path and Store's callback. Check the issuer, JWKS and both sign-in redirects
  after deployment. Do not log codes, cookies, client secrets or bearer tokens.
- Store uses ACCOUNTS_CLIENT_SECRET and callback `/api/auth/callback`.
  Live uses the thanda-live client and `/auth/callback`. Both use code flow
  with S256 PKCE. Diagnostics retains its registered native client, explicit
  approval, the `fieldops.diagnostics.read` scope and Live MCP audience.
  Live introspects opaque tokens at `/token/introspection` using its own
  thanda-introspection credentials. A separate enabled principal is required.
- Apply the usual guarded Store release procedure in the root README.
  Accounts changes require installing the new service files and restarting
  thanda-accounts separately. Check service status and the public sign-in
  form from both sites. For acceptance, sign in once, open the other site
  and confirm the expected devices or company. Reconnect the diagnostics
  client after an issuer change.

## Request budget

A fresh password sign-in requests one Resend message. There are no scheduled
sends. Each account can request a code every 30 seconds. The service allows
one mail request per second, records remaining allowance and respects
Retry-After without retries. A code is tied to one browser interaction,
expires within ten minutes and allows five attempts. No Xero or supplier
requests are made for sign-in. Store caches discovery and signing keys and
exchanges one code per login. Ordinary authenticated pages use local state.
