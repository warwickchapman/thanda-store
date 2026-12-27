import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { test } from 'node:test';
import { Pool } from 'pg';
import bcrypt from 'bcryptjs';
import { credentials } from '../credentials.ts';
import { postgresAdapter } from '../adapter.ts';

test('PostgreSQL provider state', async (t) => {
  // A private Unix socket, no TCP listener and no use of a configured database.
  const dir = mkdtempSync('/tmp/accounts-pg-');
  const data = dir + '/data';
  const options = { env: { PATH: process.env.PATH, LANG: 'C' } };
  let started = false;
  t.after(() => {
    if (started) execFileSync('pg_ctl', ['-D', data, '-w', '-m', 'immediate', 'stop'], options);
    rmSync(dir, { recursive: true, force: true });
  });
  execFileSync('initdb', ['-D', data, '-U', 'fixture', '--no-locale', '-E', 'UTF8',
    '--auth-local=trust', '--auth-host=reject'], options);
  execFileSync('pg_ctl', ['-D', data, '-l', dir + '/log', '-w', 'start',
    '-o', `-c listen_addresses='' -k ${dir} -p 55439`], options);
  started = true;

  const pool = new Pool({ host: dir, port: 55439, database: 'postgres', user: 'fixture',
    options: '-c search_path=accounts,public', ssl: false });
  try {
    const schema = readFileSync(new URL('../adapter.sql', import.meta.url), 'utf8');
    const identities = readFileSync(new URL('../identities.sql', import.meta.url), 'utf8');
    const password = 'synthetic password';
    const hash = bcrypt.hashSync(password, 4);
    const setup = await pool.connect();
    try {
      await setup.query(`BEGIN;
        CREATE SCHEMA accounts;
        CREATE TABLE public.organisations (id bigint PRIMARY KEY, xero_contact_id text);
        INSERT INTO public.organisations VALUES (1,'first'), (2,'second');
        CREATE TABLE public.portal_users (
          id bigint PRIMARY KEY, email text NOT NULL, password_hash text NOT NULL,
          organisation_id bigint NOT NULL DEFAULT 1 REFERENCES public.organisations,
          is_active boolean NOT NULL DEFAULT true, archived_at timestamptz
        );
        CREATE TABLE public.portal_sessions (
          user_id bigint NOT NULL REFERENCES public.portal_users ON DELETE CASCADE,
          impersonated_user_id bigint REFERENCES public.portal_users ON DELETE SET NULL
        );
        ${schema}
        ${schema}`);
      await setup.query(`INSERT INTO public.portal_users (id, email, password_hash)
        VALUES (1,'Owner@example.test',$1), (2,'other@example.test',$1)`, [hash]);
      await setup.query(identities);
      await setup.query('COMMIT');
    } catch (error) {
      await setup.query('ROLLBACK');
      throw error;
    } finally { setup.release(); }
    const adapter = postgresAdapter(pool);
    const sessions = adapter('Session');
    const devices = adapter('DeviceCode');
    const codes = adapter('AuthorizationCode');

    const subject = async (id: number) => (await pool.query<{ subject: string }>(
      'SELECT subject FROM identities WHERE store_user_id=$1', [id])).rows[0]?.subject;
    const delivered: string[] = [];
    const auth = credentials(pool, 'isolated fixture signing key', async (_, code) => {
      delivered.push(code);
      return true;
    });

    await t.test('a correct password produces an interaction-bound code that succeeds once', async () => {
      const owner = await subject(1);
      assert.ok(owner);
      assert.equal(await auth.request('owner@example.test', 'incorrect', 'bad'), false);
      assert.deepEqual(delivered, []);
      assert.equal(await auth.request('OWNER@example.test', password, 'first'), true);
      assert.equal(await auth.request('owner@example.test', password, 'resend'), false);
      assert.equal(delivered.length, 1);
      const [code] = delivered;
      assert.match(code, /^\d{6}$/);
      assert.equal(await auth.verify('other', code), undefined);
      const results = await Promise.all([auth.verify('first', code), auth.verify('first', code)]);
      assert.equal(results.filter(Boolean).length, 1);
      assert.ok(results.includes(owner));
      assert.equal(await auth.verify('first', code), undefined);
    });

    const addUser = (id: number, email: string) => pool.query(
      'INSERT INTO public.portal_users (id, email, password_hash) VALUES ($1,$2,$3)', [id, email, hash]);

    await t.test('expired, superseded and exhausted codes cannot be reused', async () => {
      const email = 'attempts@example.test';
      await addUser(3, email);
      assert.equal(await auth.request(email, password, 'expired'), true);
      const expired = delivered.at(-1)!;
      await pool.query("UPDATE challenges SET sent_at=now()-interval '11 minutes' WHERE interaction='expired'");
      assert.equal(await auth.verify('expired', expired), undefined);
      assert.equal(await auth.request(email, password, 'replacement'), true);
      assert.equal((await pool.query("SELECT FROM challenges WHERE interaction='expired'")).rowCount, 0);
      const code = delivered.at(-1)!;
      const wrong = code === '000000' ? '000001' : '000000';
      for (let i = 0; i < 5; i++) assert.equal(await auth.verify('replacement', wrong), undefined);
      assert.equal(await auth.verify('replacement', code), undefined);
    });

    await t.test('password reset preserves the subject and revokes active and pending access', async () => {
      const email = 'reset@example.test';
      await addUser(4, email);
      const accountId = await subject(4);
      const other = await subject(2);
      assert.ok(accountId && other && other !== accountId);
      assert.equal(await auth.request(email, password, 'pending-reset'), true);
      await pool.query('INSERT INTO public.portal_sessions VALUES (4,NULL), (2,4), (2,NULL)');
      await sessions.upsert('reset', { accountId }, 60);
      await sessions.upsert('unrelated', { accountId: other }, 60);
      await adapter('AccessToken').upsert('reset-token', { accountId }, 60);
      await adapter('Interaction').upsert('reset-login', { result: { login: { accountId } } }, 60);
      await pool.query('UPDATE public.portal_users SET password_hash=$1 WHERE id=4',
        [bcrypt.hashSync('updated password', 4)]);
      assert.equal(await subject(4), accountId);
      assert.equal(await auth.verify('pending-reset', delivered.at(-1)!), undefined);
      assert.equal(await sessions.find('reset'), undefined);
      assert.equal(await adapter('AccessToken').find('reset-token'), undefined);
      assert.equal(await adapter('Interaction').find('reset-login'), undefined);
      assert.deepEqual(await sessions.find('unrelated'), { accountId: other });
      assert.deepEqual((await pool.query('SELECT * FROM public.portal_sessions')).rows,
        [{ user_id: '2', impersonated_user_id: null }]);
      assert.equal(await auth.request(email, password, 'old-password'), false);
      assert.equal(await auth.request(email, 'updated password', 'new-password'), true);
      assert.equal(await auth.verify('new-password', delivered.at(-1)!), accountId);
    });

    await t.test('disabled, archived, reassigned and replaced users cannot inherit a previous subject', async () => {
      const email = 'state@example.test';
      await addUser(5, email);
      const original = await subject(5);
      assert.ok(original);
      await sessions.upsert('disabled', { accountId: original }, 60);
      assert.equal(await auth.request(email, password, 'pending-disable'), true);
      await pool.query('UPDATE public.portal_users SET is_active=false WHERE id=5');
      assert.equal(await sessions.find('disabled'), undefined);
      assert.equal(await auth.verify('pending-disable', delivered.at(-1)!), undefined);
      assert.equal(await auth.request(email, password, 'disabled'), false);
      await pool.query('UPDATE public.portal_users SET is_active=true WHERE id=5');
      const enabled = await subject(5);
      assert.ok(enabled && enabled !== original);
      assert.equal(await auth.request(email, password, 'enabled'), true);
      assert.equal(await auth.verify('enabled', delivered.at(-1)!), enabled);
      await pool.query('UPDATE public.portal_users SET archived_at=now() WHERE id=5');
      assert.equal(await auth.request(email, password, 'archived'), false);
      await pool.query('UPDATE public.portal_users SET archived_at=NULL WHERE id=5');
      const restored = await subject(5);
      assert.ok(restored && restored !== enabled);
      await pool.query('UPDATE public.portal_users SET organisation_id=2 WHERE id=5');
      const moved = await subject(5);
      assert.ok(moved && moved !== restored);
      await pool.query("UPDATE public.portal_users SET email='renamed@example.test' WHERE id=5");
      const renamed = await subject(5);
      assert.ok(renamed && renamed !== moved);
      await pool.query('DELETE FROM public.portal_users WHERE id=5');
      assert.equal(await subject(5), undefined);
      await addUser(6, 'renamed@example.test');
      const replacement = await subject(6);
      assert.ok(replacement && replacement !== renamed);
    });

    await t.test('a standalone account signs in without linking to Store by email', async () => {
      const email = 'standalone@example.test';
      const { rows: [account] } = await pool.query(
        'INSERT INTO identities (email,password_hash,enabled) VALUES ($1,$2,true) RETURNING subject,store_user_id',
        [email, hash]);
      assert.equal(account.store_user_id, null);
      assert.equal(await auth.request(email, password, 'standalone'), true);
      assert.equal(await auth.verify('standalone', delivered.at(-1)!), account.subject);
      await assert.rejects(addUser(7, email.toUpperCase()), { code: '23505' });
      assert.equal((await pool.query('SELECT FROM public.portal_users WHERE id=7')).rowCount, 0);
    });

    await t.test('models are independent and secondary lookups follow replacement and destruction', async () => {
      await sessions.upsert('a', { uid: 'old', accountId: 'one' }, 60);
      await devices.upsert('a', { userCode: 'XYZ' }, 60);
      await sessions.upsert('a', { uid: 'new', accountId: 'two' }, 60);
      assert.equal(await sessions.findByUid('old'), undefined);
      assert.deepEqual(await postgresAdapter(pool)('Session').findByUid('new'), { uid: 'new', accountId: 'two' });
      await sessions.destroy('a');
      assert.equal(await sessions.findByUid('new'), undefined);
      assert.deepEqual(await devices.findByUserCode('XYZ'), { userCode: 'XYZ' });
      await devices.upsert('b', { userCode: 'XYZ' }, 60);
      assert.equal(await devices.findByUserCode('XYZ'), undefined);
    });

    await t.test('expired records cannot be found or consumed, unbounded records persist', async () => {
      await sessions.upsert('s', { uid: 'uid' }, 0);
      await devices.upsert('d', { userCode: 'ABC' }, -1);
      await adapter('Grant').upsert('g', { accountId: 'one' });
      assert.equal(await sessions.find('s'), undefined);
      assert.equal(await sessions.findByUid('uid'), undefined);
      assert.equal(await devices.findByUserCode('ABC'), undefined);
      await assert.rejects(devices.consume('d'), /unavailable/);
      assert.deepEqual(await adapter('Grant').find('g'), { accountId: 'one' });
    });

    await t.test('only one simultaneous redemption or replay registration succeeds', async () => {
      await codes.upsert('code', { grantId: 'g' }, 60);
      const replay = adapter('ReplayDetection');
      await replay.upsert('nonce', {}, 0);
      for (const attempt of [() => codes.consume('code'), () => replay.upsert('nonce', {}, 60)]) {
        const results = await Promise.allSettled([attempt(), attempt()]);
        assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      }
      assert.deepEqual(await codes.find('code'), { consumed: true, grantId: 'g' });
      await assert.rejects(codes.upsert('code', {}, 60), /already used/);
      await assert.rejects(codes.consume('absent'), /unavailable/);
    });

    await t.test('grant revocation removes only matching tokens across models', async () => {
      const refresh = adapter('RefreshToken');
      const interaction = adapter('Interaction');
      await codes.upsert('revoked', { grantId: 'g' }, 60);
      await refresh.upsert('token', { grantId: 'g' }, 60);
      await refresh.upsert('other', { grantId: 'other' }, 60);
      await interaction.upsert('pending', { grantId: 'g' }, 60);
      await codes.revokeByGrantId('g');
      assert.equal(await codes.find('revoked'), undefined);
      assert.equal(await refresh.find('token'), undefined);
      assert.deepEqual(await refresh.find('other'), { grantId: 'other' });
      assert.deepEqual(await interaction.find('pending'), { grantId: 'g' });
    });
  } finally {
    await pool.end();
  }
});
