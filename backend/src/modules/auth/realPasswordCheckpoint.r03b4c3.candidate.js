/* REAL-ACCESS-03B2 — isolated candidate; not production-wired. */
const FIVE_MIN = 5 * 60 * 1000;
const FIFTEEN_MIN = 15 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BCRYPT = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
function deny(code) { const e = new Error(code); e.code = code; throw e; }
function validDate(v) { const d = new Date(v); return Number.isFinite(d.getTime()) ? d : null; }
function activeSession(s, uid, sid, now) {
  const issued = validDate(s?.issued_at), expiry = validDate(s?.expires_at);
  return s?.id === sid && s?.user_id === uid && s?.revoked_at == null &&
    issued && issued.getTime() <= now.getTime() && expiry && expiry.getTime() > now.getTime();
}
export function createRealPasswordCheckpointCandidate({ pool, verifyPassword, clock = () => new Date() } = {}) {
  if (typeof pool?.connect !== 'function' || typeof verifyPassword !== 'function' || typeof clock !== 'function')
    deny('PASSWORD_CHECKPOINT_DEPENDENCY_INVALID');
  async function transaction(work) {
    const client = await pool.connect();
    let begun = false, discard = false;
    try {
      await client.query('BEGIN'); begun = true;
      await client.query("SET LOCAL lock_timeout = '2s'");
      await client.query("SET LOCAL statement_timeout = '10s'");
      const value = await work(client);
      try { await client.query('COMMIT'); begun = false; }
      catch (error) { discard = true; throw error; }
      return value;
    } catch (error) {
      if (begun) {
        try { await client.query('ROLLBACK'); begun = false; }
        catch { discard = true; }
      }
      throw error;
    } finally { client.release(discard); }
  }
  function checkIds(userId, sessionId) {
    if (!UUID.test(userId ?? '') || !UUID.test(sessionId ?? '')) deny('PASSWORD_REAUTH_DENIED');
  }
  function nowDate() { const d = validDate(clock()); if (!d) deny('PASSWORD_REAUTH_DENIED'); return d; }
  async function reauthenticate({ userId, sessionId, password } = {}) {
    checkIds(userId, sessionId);
    if (typeof password !== 'string' || !password || password.length > 1024) deny('PASSWORD_REAUTH_DENIED');
    const result = await transaction(async client => {
      const now = nowDate();
      const user = (await client.query(
        'SELECT id, role, status, password_hash, email_verified_at, phone_verified_at FROM public.auth_users WHERE id=$1 FOR UPDATE', [userId])).rows[0];
      if (user?.id !== userId || user.role !== 'USER' || user.status !== 'ACTIVE' ||
          !user.email_verified_at || !user.phone_verified_at || !BCRYPT.test(user.password_hash ?? ''))
        deny('PASSWORD_REAUTH_DENIED');
      const session = (await client.query(
        'SELECT id,user_id,issued_at,expires_at,revoked_at FROM public.auth_sessions WHERE id=$1 AND user_id=$2 FOR UPDATE', [sessionId,userId])).rows[0];
      if (!activeSession(session,userId,sessionId,now)) deny('PASSWORD_REAUTH_DENIED');
      await client.query('INSERT INTO public.auth_real_password_attempts (user_id,failures,updated_at) VALUES ($1,0,$2) ON CONFLICT (user_id) DO NOTHING',[userId,now]);
      const attempt = (await client.query(
        'SELECT failures,window_started_at,locked_until FROM public.auth_real_password_attempts WHERE user_id=$1 FOR UPDATE',[userId])).rows[0];
      if (!attempt || !Number.isInteger(attempt.failures) || attempt.failures < 0) deny('PASSWORD_REAUTH_DENIED');
      const lock = attempt.locked_until == null ? null : validDate(attempt.locked_until);
      if (attempt.locked_until != null && !lock) deny('PASSWORD_REAUTH_DENIED');
      if (lock && lock > now) deny('PASSWORD_REAUTH_LOCKED');
      const correct = await verifyPassword({password,passwordHash:user.password_hash});
      if (correct !== true) {
        const start = attempt.window_started_at == null ? null : validDate(attempt.window_started_at);
        if (attempt.window_started_at != null && !start) deny('PASSWORD_REAUTH_DENIED');
        const inWindow = !!start && start <= now && now.getTime()-start.getTime() < FIFTEEN_MIN;
        const failures = (inWindow ? attempt.failures : 0)+1;
        const until = failures >= 5 ? new Date(now.getTime()+FIFTEEN_MIN) : null;
        const changed = await client.query(
          'UPDATE public.auth_real_password_attempts SET failures=$2,window_started_at=$3,locked_until=$4,updated_at=$5 WHERE user_id=$1',
          [userId,failures,inWindow?start:now,until,now]);
        if (changed.rowCount !== 1) deny('PASSWORD_REAUTH_DENIED');
        // Invalidate all earlier password-only evidence on any wrong attempt.
        await client.query('UPDATE public.auth_real_password_checkpoints SET consumed_at=GREATEST($2,verified_at) WHERE user_id=$1 AND consumed_at IS NULL',[userId,now]);
        return {invalid:true};
      }
      const changed = await client.query(
        'UPDATE public.auth_real_password_attempts SET failures=0,window_started_at=NULL,locked_until=NULL,updated_at=$2 WHERE user_id=$1',[userId,now]);
      if (changed.rowCount !== 1) deny('PASSWORD_REAUTH_DENIED');
      const expiresAt = new Date(Math.min(now.getTime()+FIVE_MIN,validDate(session.expires_at).getTime()));
      if (expiresAt <= now) deny('PASSWORD_REAUTH_DENIED');
      const stored = await client.query(
        `INSERT INTO public.auth_real_password_checkpoints (session_id,user_id,verified_at,expires_at)
         VALUES ($1,$2,$3,$4) ON CONFLICT (session_id) DO UPDATE SET
         verified_at=EXCLUDED.verified_at,expires_at=EXCLUDED.expires_at,consumed_at=NULL
         WHERE auth_real_password_checkpoints.user_id=EXCLUDED.user_id RETURNING session_id`,
        [sessionId,userId,now,expiresAt]);
      if (stored.rowCount !== 1 || stored.rows?.[0]?.session_id !== sessionId) deny('PASSWORD_REAUTH_DENIED');
      return Object.freeze({ok:true,checkpoint:'PASSWORD_CHECK_ONLY',realAccessGranted:false,expiresAt});
    });
    if (result.invalid) deny('PASSWORD_INVALID');
    return result;
  }
  // For later REAL-grant issuance, consumeCheckpoint must be called on the
  // SAME checked-out client and transaction as OTP consumption + grant INSERT.
  // This candidate deliberately does not expose a standalone committing consumer.
  async function consumeCheckpointInTransaction({client,userId,sessionId,now = nowDate()} = {}) {
    checkIds(userId,sessionId);
    if (typeof client?.query !== 'function') deny('PASSWORD_REAUTH_DENIED');
    const time = validDate(now);
    if (!time) deny('PASSWORD_REAUTH_DENIED');
    const session = (await client.query(
      'SELECT id,user_id,issued_at,expires_at,revoked_at FROM public.auth_sessions WHERE id=$1 AND user_id=$2 FOR UPDATE',[sessionId,userId])).rows[0];
    if (!activeSession(session,userId,sessionId,time)) deny('PASSWORD_REAUTH_DENIED');
    const attempts = (await client.query(
      'SELECT failures,locked_until FROM public.auth_real_password_attempts WHERE user_id=$1 FOR UPDATE',[userId])).rows[0];
    if (!attempts || !Number.isInteger(attempts.failures) || attempts.failures < 0) deny('PASSWORD_REAUTH_DENIED');
    const lock = attempts.locked_until == null ? null : validDate(attempts.locked_until);
    if (attempts.locked_until != null && !lock) deny('PASSWORD_REAUTH_DENIED');
    if (lock && lock > time) deny('PASSWORD_REAUTH_LOCKED');
    const result = await client.query(
      `UPDATE public.auth_real_password_checkpoints SET consumed_at=$3
       WHERE session_id=$1 AND user_id=$2 AND consumed_at IS NULL
       AND verified_at <= $3 AND expires_at > $3 RETURNING session_id`,[sessionId,userId,time]);
    if (result.rowCount !== 1 || result.rows?.[0]?.session_id !== sessionId) deny('PASSWORD_REAUTH_DENIED');
    return true;
  }
  return Object.freeze({reauthenticate,consumeCheckpointInTransaction});
}
