import bcrypt from "bcryptjs";
import { pool } from "../../database/db.js";

function deny(code, status = 400) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  throw error;
}

function normalize(payload) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    deny("CONTACT_UPDATE_INVALID");
  }

  const allowed = new Set([
    "email",
    "phoneNumber",
    "password",
    "expectedEmail",
    "expectedPhoneNumber"
  ]);

  if (
    Object.keys(payload).some(key => !allowed.has(key))
  ) {
    deny("CONTACT_UPDATE_INVALID");
  }

  const email =
    typeof payload.email === "string"
      ? payload.email.trim().toLowerCase()
      : "";

  const phoneNumber =
    typeof payload.phoneNumber === "string"
      ? payload.phoneNumber.trim()
      : "";

  const password = payload.password;

  if (
    !email ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    deny("INVALID_EMAIL");
  }

  if (!/^\+[1-9]\d{7,14}$/.test(phoneNumber)) {
    deny("INVALID_PHONE_NUMBER");
  }

  if (
    typeof password !== "string" ||
    !password ||
    password.length > 128
  ) {
    deny("PASSWORD_REQUIRED");
  }

  const expectedEmail = payload.expectedEmail;
  const expectedPhoneNumber = payload.expectedPhoneNumber;

  if (
    !Object.prototype.hasOwnProperty.call(
      payload, "expectedEmail"
    ) ||
    !Object.prototype.hasOwnProperty.call(
      payload, "expectedPhoneNumber"
    ) ||
    (
      expectedEmail !== null &&
      (
        typeof expectedEmail !== "string" ||
        expectedEmail.length > 254
      )
    ) ||
    (
      expectedPhoneNumber !== null &&
      (
        typeof expectedPhoneNumber !== "string" ||
        expectedPhoneNumber.length > 64
      )
    )
  ) {
    deny("CONTACT_UPDATE_INVALID");
  }

  return {
    email,
    phoneNumber,
    password,
    expectedEmail,
    expectedPhoneNumber
  };
}

export async function updateAccountContacts({
  userId,
  sessionId,
  payload
} = {}) {
  if (!userId || !sessionId) {
    deny("CONTACT_UPDATE_UNAUTHORIZED", 401);
  }

  const input = normalize(payload);
  const client = await pool.connect();

  let begun = false;
  let discard = false;

  try {
    await client.query("BEGIN");
    begun = true;

    await client.query(
      "SET LOCAL lock_timeout = '2s'"
    );

    await client.query(
      "SET LOCAL statement_timeout = '10s'"
    );

    // Serialize with OTP verification and REAL grant issuance.
    const owner = (
      await client.query(
        `SELECT id, role, status, password_hash,
                email, phone_number,
                email_verified_at, phone_verified_at
           FROM public.auth_users
          WHERE id=$1
          FOR UPDATE`,
        [userId]
      )
    ).rows[0];

    if (
      owner?.id !== userId ||
      owner.role !== "USER" ||
      owner.status !== "ACTIVE"
    ) {
      deny("CONTACT_UPDATE_UNAUTHORIZED", 403);
    }

    const session = (
      await client.query(
        `SELECT id
           FROM public.auth_sessions
          WHERE id=$1
            AND user_id=$2
            AND revoked_at IS NULL
            AND issued_at <= clock_timestamp()
            AND expires_at > clock_timestamp()
          FOR UPDATE`,
        [sessionId, userId]
      )
    ).rows[0];

    if (!session) {
      deny("CONTACT_UPDATE_UNAUTHORIZED", 401);
    }

    // Share the existing account-level password attempt
    // budget instead of introducing a bypass around it.
    await client.query(
      `INSERT INTO public.auth_real_password_attempts
         (user_id, failures, updated_at)
       VALUES ($1,0,NOW())
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    const attempt = (
      await client.query(
        `SELECT failures, window_started_at,
                locked_until,
                clock_timestamp() AS checked_at
           FROM public.auth_real_password_attempts
          WHERE user_id=$1
          FOR UPDATE`,
        [userId]
      )
    ).rows[0];

    if (
      !attempt ||
      !Number.isInteger(attempt.failures) ||
      attempt.failures < 0
    ) {
      deny("CONTACT_UPDATE_UNAVAILABLE", 503);
    }

    const now = new Date(attempt.checked_at);

    if (
      attempt.locked_until &&
      new Date(attempt.locked_until) > now
    ) {
      deny("PASSWORD_REAUTH_LOCKED", 429);
    }

    const passwordCorrect = await bcrypt.compare(
      input.password,
      owner.password_hash
    );

    if (!passwordCorrect) {
      const start = attempt.window_started_at
        ? new Date(attempt.window_started_at)
        : null;

      const inWindow =
        start &&
        start <= now &&
        now.getTime() - start.getTime() < 900000;

      const failures =
        (inWindow ? attempt.failures : 0) + 1;

      const lockedUntil =
        failures >= 5
          ? new Date(now.getTime() + 900000)
          : null;

      await client.query(
        `UPDATE public.auth_real_password_attempts
            SET failures=$2,
                window_started_at=$3,
                locked_until=$4,
                updated_at=$5
          WHERE user_id=$1`,
        [
          userId,
          failures,
          inWindow ? start : now,
          lockedUntil,
          now
        ]
      );

      await client.query(
        `UPDATE public.auth_real_password_checkpoints
            SET consumed_at=GREATEST(NOW(),verified_at)
          WHERE user_id=$1
            AND consumed_at IS NULL`,
        [userId]
      );

      // Persist failed-attempt accounting.
      try {
        await client.query("COMMIT");
        begun = false;
      } catch (error) {
        discard = true;
        throw error;
      }

      deny("PASSWORD_INVALID", 401);
    }

    // Compare original registered contacts while
    // holding the authoritative account row lock.
    if (
      owner.email !== input.expectedEmail ||
      owner.phone_number !== input.expectedPhoneNumber
    ) {
      deny("CONTACT_EDITOR_STALE", 409);
    }

    const emailChanged = owner.email !== input.email;

    const phoneChanged =
      owner.phone_number !== input.phoneNumber;

    if (emailChanged || phoneChanged) {
      const result = await client.query(
        `UPDATE public.auth_users
            SET email=$2,
                phone_number=$3,
                email_verified_at=
                  CASE WHEN $4::boolean
                    THEN NULL ELSE email_verified_at END,
                phone_verified_at=
                  CASE WHEN $5::boolean
                    THEN NULL ELSE phone_verified_at END,
                updated_at=NOW()
          WHERE id=$1`,
        [
          userId,
          input.email,
          input.phoneNumber,
          emailChanged,
          phoneChanged
        ]
      );

      if (result.rowCount !== 1) {
        deny("CONTACT_UPDATE_FAILED", 503);
      }

      const channels = [];

      if (emailChanged) channels.push("EMAIL");
      if (phoneChanged) channels.push("SMS");

      // Pending reservations must not activate after
      // the registered destination has changed.
      await client.query(
        `UPDATE public.auth_otp_challenges
            SET delivery_state='FAILED'
          WHERE user_id=$1
            AND channel=ANY($2::text[])
            AND delivery_state='PENDING'`,
        [userId, channels]
      );

      await client.query(
        `UPDATE public.auth_otp_challenges
            SET delivery_state='SUPERSEDED',
                superseded_at=NOW()
          WHERE user_id=$1
            AND channel=ANY($2::text[])
            AND delivery_state='ACTIVE'
            AND consumed_at IS NULL`,
        [userId, channels]
      );

      await client.query(
        `UPDATE public.auth_real_password_checkpoints
            SET consumed_at=GREATEST(NOW(),verified_at)
          WHERE user_id=$1
            AND consumed_at IS NULL`,
        [userId]
      );

      await client.query(
        `UPDATE public.auth_real_grants
            SET revoked_at=GREATEST(NOW(),issued_at)
          WHERE user_id=$1
            AND revoked_at IS NULL`,
        [userId]
      );
    }

    await client.query(
      `UPDATE public.auth_real_password_attempts
          SET failures=0,
              window_started_at=NULL,
              locked_until=NULL,
              updated_at=NOW()
        WHERE user_id=$1`,
      [userId]
    );

    try {
      await client.query("COMMIT");
      begun = false;
    } catch (error) {
      discard = true;
      throw error;
    }

    return {
      ok: true,
      emailChanged,
      phoneChanged,
      emailVerified:
        !emailChanged && Boolean(owner.email_verified_at),
      phoneVerified:
        !phoneChanged && Boolean(owner.phone_verified_at)
    };

  } catch (error) {
    if (begun) {
      try {
        await client.query("ROLLBACK");
      } catch {
        discard = true;
      }
    }

    if (error?.code === "23505") {
      deny("CONTACT_ALREADY_REGISTERED", 409);
    }

    throw error;

  } finally {
    client.release(discard);
  }
}
