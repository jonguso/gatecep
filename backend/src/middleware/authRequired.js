import { productionSession } from "../modules/auth/productionSession.runtime.js";

import {
  registrationVerificationState
} from "../modules/auth/registrationMfa.policy.js";

import {
  findUserById
} from "../modules/users/users.repository.js";


function canonicalStatus(value) {
  return String(value || "")
    .trim()
    .toUpperCase();
}

export async function authRequired(
  req,
  res,
  next
) {
  try {
    const header =
      req.headers.authorization || "";

    const token =
      header.startsWith("Bearer ")
        ? header.slice(7)
        : "";

    if (!token) {
      return res.status(401).json({
        ok: false,
        error:
          "Missing authorization token"
      });
    }

    let identity;
    try {
      identity = await productionSession.authenticate(token);
    } catch {
      return res.status(401).json({ ok: false, error: "Invalid or expired token" });
    }
    const userId = identity.userId;

    const user =
      await findUserById(userId);

    if (!user) {
      return res.status(401).json({
        ok: false,
        error:
          "Authenticated user not found"
      });
    }

    const status =
      canonicalStatus(user.status);

    if (status !== "ACTIVE") {
      return res.status(403).json({
        ok: false,
        error:
          "ACCOUNT_DISABLED",
        message:
          "This account is disabled."
      });
    }

    const verification =
      registrationVerificationState(user);

    if (!verification.canLogin) {
      if (
        verification.reason ===
          "REGISTRATION_VERIFICATION_REQUIRED"
      ) {
        return res.status(403).json({
          ok: false,
          error:
            "REGISTRATION_VERIFICATION_REQUIRED",
          message:
            "Verify both your email address and phone number before continuing."
        });
      }

      return res.status(403).json({
        ok: false,
        error: "ACCOUNT_DISABLED",
        message: "Account access denied."
      });
    }

    req.authSession = { id: identity.sessionId, userId };

    req.user = {
      id: user.id,
      email: user.email,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      phoneNumber: user.phoneNumber ?? null,
      emailVerifiedAt: user.emailVerifiedAt ?? null,
      phoneVerifiedAt: user.phoneVerifiedAt ?? null,
      role:
        String(user.role || "")
          .trim()
          .toUpperCase(),
      status
    };

    return next();
  } catch (error) {
    if (
      error?.name ===
        "JsonWebTokenError" ||
      error?.name ===
        "TokenExpiredError" ||
      error?.name ===
        "NotBeforeError"
    ) {
      return res.status(401).json({
        ok: false,
        error:
          "Invalid or expired token"
      });
    }

    return next(error);
  }
}
