import { createHmac, randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Pool } from 'pg';
import type { Credentials } from './login.ts';

export function credentials(
  db: Pool, key: string, send: (email: string, code: string) => Promise<boolean>,
): Credentials {
  const mac = (uid: string, code: string) => createHmac('sha256', key).update(uid + ':' + code).digest('hex');
  // Keep bcrypt work bounded even if many browsers submit at once.
  let busy = 0;
  const attempts = new Map<string, { count: number; expires: number }>();
  const dummy = bcrypt.hashSync('invalid', 12);
  return {
    async request(email, password, uid) {
      if (!email || email.length > 320 || !password || busy >= 4) return false;
      const now = Date.now();
      for (const [address, value] of attempts) if (value.expires <= now) attempts.delete(address);
      const window = attempts.get(email) ?? { count: 0, expires: now + 300_000 };
      if (window.count >= 10 || (!attempts.has(email) && attempts.size >= 2048)) return false;
      attempts.set(email, { ...window, count: window.count + 1 });
      busy++;
      try {
        const { rows: [user] } = await db.query(
          'SELECT subject,password_hash FROM identities WHERE lower(email)=lower($1) AND enabled', [email]);
        if (!await bcrypt.compare(password, user?.password_hash ?? dummy) || !user) return false;
        const code = String(randomInt(1_000_000)).padStart(6, '0');
        const challenge = await db.query(`
          INSERT INTO challenges (subject,interaction,code_mac)
          SELECT subject,$2,$3 FROM identities WHERE subject=$1 AND password_hash=$4 AND enabled
            AND lower(email)=lower($5) FOR SHARE
          ON CONFLICT (subject) DO UPDATE SET interaction=$2,code_mac=$3,sent_at=now(),attempts=0
            WHERE challenges.sent_at <= now() - interval '30 seconds'
          RETURNING subject`, [user.subject, uid, mac(uid, code), user.password_hash, email]);
        if (!challenge.rowCount) return false;
        if (await send(email, code)) return true;
        await db.query('DELETE FROM challenges WHERE interaction=$1', [uid]);
        return false;
      } finally { busy--; }
    },
    async verify(uid, code) {
      if (!/^\d{6}$/.test(code)) return;
      const { rows: [result] } = await db.query(`
        UPDATE challenges SET attempts = CASE WHEN code_mac=$2 THEN 5 ELSE attempts+1 END
        WHERE interaction=$1 AND attempts<5 AND sent_at > now() - interval '10 minutes'
        RETURNING CASE WHEN code_mac=$2 THEN subject END AS subject`, [uid, mac(uid, code)]);
      return result?.subject ?? undefined;
    },
  };
}

export function mailer(db: Pool, apiKey: string, from: string) {
  return async (to: string, code: string) => {
    const budget = await db.query("UPDATE mail_budget SET resume_at=now()+interval '1 second' WHERE resume_at<=now()");
    if (!budget.rowCount) return false;
    try {
      const result = await fetch('https://api.resend.com/emails', {
        method: 'POST', signal: AbortSignal.timeout(8000), redirect: 'error',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to, subject: 'Your Thanda sign-in code',
          text: 'Your Thanda sign-in code is ' + code + '. It expires in 10 minutes. If you did not request this code, ignore this email.' }),
      });
      const remaining = result.headers.get('ratelimit-remaining');
      const retry = result.headers.get('retry-after');
      const retrySeconds = retry && /^\d+$/.test(retry)
        ? Number(retry) : Math.ceil((Date.parse(retry ?? '') - Date.now()) / 1000);
      const delay = Number.isFinite(retrySeconds) ? Math.max(0, retrySeconds) : result.status === 429 ? 60 : 0;
      await result.body?.cancel();
      await db.query("UPDATE mail_budget SET remaining=$1, resume_at=greatest(resume_at,now()+$2*interval '1 second')",
        [remaining, delay]);
      if (!result.ok) console.warn('Sign-in email declined', result.status);
      return result.ok;
    } catch {
      console.warn('Sign-in email unavailable');
      return false;
    }
  };
}
