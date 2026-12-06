
// REAL-RECOVERY-22B3: canonical REAL MFA dependencies.
import {
  createRealMfaHttpBoundaryCandidate
} from "./realMfaHttpBoundary.r21s.candidate.mjs";
import {
  createRealCanonicalAuthorizationCandidate
} from "./realCanonicalAuthorization.r03b4c7r3.candidate.mjs";
import {
  createRealSessionBoundOtpIssuanceCandidate
} from "./realSessionBoundOtpIssuance.candidate.js";
import {
  createRealTrustedDependencies
} from "./realTrustedDependencies.j4b2r4.js";
import {
  createRealMfaProviders
} from "./realMfa.providers.js";

import bcrypt from "bcryptjs";
import { pool } from "../../database/db.js";
import {
  createRealPasswordCompositionCandidate
} from "./realPasswordComposition.r4e48b6i2.candidate.mjs";

import {
  createRealPasswordCheckpointCandidate
} from "./realPasswordCheckpoint.r03b4c3.candidate.js";

import {
  createRealPasswordOnlyGrant
} from "./realPasswordOnlyGrant.uat01h1.js";

import { authRequired } from "../../middleware/authRequired.js";
import { findUserById } from "../users/users.repository.js";

import express from "express";
import { productionSession } from "./productionSession.runtime.js";

import {
  register,
  login
} from "./auth.service.js";

const router = express.Router();
let realPasswordServices;

function getRealPasswordServices() {
  if (!realPasswordServices) {
    const checkpoint = createRealPasswordCheckpointCandidate({
      pool,
      verifyPassword: async ({ password, passwordHash }) => {
        return bcrypt.compare(password, passwordHash);
      },
      clock: () => new Date()
    });

    const grant = createRealPasswordOnlyGrant({
      pool,
      checkpoint,
      clock: () => Date.now()
    });

    realPasswordServices = Object.freeze({
      checkpoint,
      grant
    });
  }

  return realPasswordServices;
}

const REAL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function realIdentity(req) {
  const user = req.user;
  const session = req.authSession;

  if (
    !REAL_UUID.test(user?.id ?? "") ||
    !REAL_UUID.test(session?.id ?? "") ||
    session?.userId !== user.id ||
    user.role !== "USER" ||
    user.status !== "ACTIVE"
  ) {
    return null;
  }

  return Object.freeze({
    userId: user.id,
    sessionId: session.id
  });
}

function realReleaseHold(res) {
  return res.status(503).json({
    ok: false,
    code: "REAL_ACCESS_NOT_YET_ENABLED"
  });
}

const AUTH_CLIENT_ERRORS = Object.freeze({
  REGISTRATION_VALIDATION_FAILED: [
    400, "Invalid registration information."
  ],
  INVALID_USERNAME: [
    400, "Invalid username."
  ],
  INVALID_EMAIL: [
    400, "Invalid email address."
  ],
  INVALID_PHONE_NUMBER: [
    400, "Invalid phone number."
  ],
  INVALID_PASSWORD: [
    400, "Invalid password."
  ],
  INVALID_CREDENTIALS: [
    401, "Invalid username or password."
  ],
  ACCOUNT_DISABLED: [
    403, "This account is disabled."
  ],
  REGISTRATION_VERIFICATION_REQUIRED: [
    403, "Verify both your email address and phone number before signing in."
  ],
  USERNAME_ALREADY_EXISTS: [
    409, "Username already exists."
  ],
  EMAIL_ALREADY_EXISTS: [
    409, "Email already exists."
  ],
  IDENTITY_ALREADY_EXISTS: [
    409, "Account identity already exists."
  ]
});
const REGISTER_CLIENT_ERRORS = Object.freeze(
  Object.fromEntries(
    ["REGISTRATION_VALIDATION_FAILED","INVALID_USERNAME","INVALID_EMAIL","INVALID_PHONE_NUMBER","INVALID_PASSWORD","USERNAME_ALREADY_EXISTS","EMAIL_ALREADY_EXISTS","IDENTITY_ALREADY_EXISTS"]
      .map(code => [code, AUTH_CLIENT_ERRORS[code]])
  )
);

const LOGIN_CLIENT_ERRORS = Object.freeze(
  Object.fromEntries(
    ["INVALID_CREDENTIALS","ACCOUNT_DISABLED","REGISTRATION_VERIFICATION_REQUIRED"]
      .map(code => [code, AUTH_CLIENT_ERRORS[code]])
  )
);


function sendAuthError(res, error, allowedErrors) {
  const code = error?.code;

  const rule =
    typeof code === "string" &&
    Object.hasOwn(allowedErrors, code)
      ? allowedErrors[code]
      : null;

  const approved =
    Boolean(rule) &&
    error?.status === rule[0];

  const status = approved ? rule[0] : 500;

  return res.status(status).json({
    ok: false,
    error: approved
      ? rule[1]
      : "An unexpected error occurred.",
    code: approved
      ? code
      : "INTERNAL_ERROR"
  });
}


router.post("/register", async (req, res) => {
  try {
    const user = await register(req.body || {});

    return res.status(201).json({
      ok: true,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        phoneNumber: user.phoneNumber,
        status: user.status,
        role: user.role,
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    return sendAuthError(res, error, REGISTER_CLIENT_ERRORS);
  }
});

router.post("/login", async (req, res) => {
  try {
    const result = await login(req.body || {});

    return res.json({
      ok: true,
      ...result
    });
  } catch (error) {
    return sendAuthError(res, error, LOGIN_CLIENT_ERRORS);
  }
});

router.post("/logout", async (req, res) => {
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({ ok: false, code: "AUTH_SESSION_INVALID" });
  try {
    const identity = await productionSession.authenticate(token);
    await productionSession.revokeSession({
      userId: identity.userId,
      sessionId: identity.sessionId
    });
    return res.json({ ok: true });
  } catch {
    return res.status(401).json({ ok: false, code: "AUTH_SESSION_INVALID" });
  }
});

// REAL-ACCESS-02E4: password verification only.
// This endpoint never issues a REAL grant or step-up token.

// REAL password reauthentication.
// Creates checkpoint evidence only; does not grant REAL access.
router.post(
  "/real/reauthenticate",
  authRequired,
  async (req, res) => {
    if (process.env.REAL_ACCESS_ENABLED !== "true") {
      return realReleaseHold(res);
    }

    res.set("Cache-Control", "no-store");

    const identity = realIdentity(req);

    if (!identity) {
      return res.status(403).json({
        ok: false,
        code: "REAL_ACCESS_DENIED"
      });
    }

    const password = req.body?.password;

    if (
      typeof password !== "string" ||
      password.length < 1 ||
      password.length > 1024
    ) {
      return res.status(400).json({
        ok: false,
        code: "PASSWORD_REQUIRED"
      });
    }

    try {
      const { checkpoint } = getRealPasswordServices();

      const result = await checkpoint.reauthenticate({
        ...identity,
        password
      });

      if (
        result?.ok !== true ||
        result?.checkpoint !== "PASSWORD_CHECK_ONLY" ||
        result?.realAccessGranted !== false
      ) {
        return res.status(403).json({
          ok: false,
          code: "REAL_ACCESS_DENIED"
        });
      }

      return res.status(200).json({
        ok: true,
        code: "PASSWORD_CHECKPOINT_VERIFIED",
        realAccessGranted: false,
        expiresAt: result.expiresAt,
        next: "REAL_PASSWORD_GRANT_AUTHORIZATION"
      });
    } catch (error) {
      if (error?.code === "PASSWORD_INVALID") {
        return res.status(401).json({
          ok: false,
          code: "PASSWORD_INVALID"
        });
      }

      if (error?.code === "PASSWORD_REAUTH_LOCKED") {
        return res.status(429).json({
          ok: false,
          code: "PASSWORD_REAUTH_LOCKED"
        });
      }

      if (error?.code === "PASSWORD_REAUTH_DENIED") {
        return res.status(403).json({
          ok: false,
          code: "REAL_ACCESS_DENIED"
        });
      }

      return res.status(503).json({
        ok: false,
        code: "PASSWORD_CHECK_UNAVAILABLE"
      });
    }
  }
);

// Consumes a verified checkpoint and inserts a REAL grant
// in one database transaction.
router.post(
  "/real/authorize",
  authRequired,
  async (req, res) => {
    if (process.env.REAL_ACCESS_ENABLED !== "true") {
      return realReleaseHold(res);
    }

    res.set("Cache-Control", "no-store");

    const identity = realIdentity(req);

    if (!identity) {
      return res.status(403).json({
        ok: false,
        code: "REAL_ACCESS_DENIED"
      });
    }

    try {
      const { grant } = getRealPasswordServices();

      const result = await grant.authorize(identity);

      if (
        typeof result?.token !== "string" ||
        !/^[a-f0-9]{64}$/.test(result.token) ||
        result.scope !== "REAL_INVESTOR" ||
        !Number.isFinite(Date.parse(result.expiresAt))
      ) {
        return res.status(503).json({
          ok: false,
          code: "REAL_AUTHORIZATION_UNAVAILABLE"
        });
      }

      return res.status(200).json({
        ok: true,
        code: "REAL_GRANT_ISSUED",
        token: result.token,
        scope: result.scope,
        expiresAt: result.expiresAt
      });
    } catch (error) {
      if (error?.code === "PASSWORD_REAUTH_LOCKED") {
        return res.status(429).json({
          ok: false,
          code: "PASSWORD_REAUTH_LOCKED"
        });
      }

      if (
        error?.code === "REAL_PASSWORD_GRANT_DENIED" ||
        error?.code === "PASSWORD_REAUTH_DENIED"
      ) {
        return res.status(403).json({
          ok: false,
          code: "REAL_ACCESS_DENIED"
        });
      }

      return res.status(503).json({
        ok: false,
        code: "REAL_AUTHORIZATION_UNAVAILABLE"
      });
    }
  }
);

// Legacy REAL-entry OTP is not part of password-only UAT.
// These routes remain fail-closed for existing clients.
for (const path of ["/real/mfa/otp", "/real/mfa/authorize"]) {
  router.post(path, authRequired, (req, res) => {
    if (process.env.REAL_ACCESS_ENABLED !== "true") {
      return realReleaseHold(res);
    }

    return res.status(410).json({
      ok: false,
      code: "REAL_OTP_ENTRY_DISABLED"
    });
  });
}

export default router;