/*
 * GateCEP R4E48B6-I2
 * Unmounted REAL password HTTP boundary.
 * Password checkpoint only. No REAL grant issuance.
 */

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validUuid(value) {
  return typeof value === "string" && UUID.test(value);
}

function response(status, code, extra = {}) {
  return Object.freeze({
    status,
    body: Object.freeze({
      ok: status === 200,
      code,
      ...extra
    })
  });
}

function deny() {
  return response(403, "REAL_ACCESS_DENIED");
}

function validClock(value) {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    Number.isFinite(new Date(value).getTime())
  );
}

export function createRealPasswordHttpContextCandidate({
  canonicalIssuer,
  clock = () => Date.now()
} = {}) {
  if (
    typeof canonicalIssuer?.reauthenticate !== "function"
  ) {
    throw new Error("REAL_CANONICAL_ISSUER_REQUIRED");
  }

  if (typeof clock !== "function") {
    throw new Error("REAL_HTTP_CLOCK_REQUIRED");
  }

  async function reauthenticateRequest(req) {
    const user = req?.user;
    const session = req?.authSession;

    const userId = user?.id;
    const sessionId = session?.id;

    if (
      !validUuid(userId) ||
      !validUuid(sessionId) ||
      session?.userId !== userId ||
      user?.role !== "USER" ||
      user?.status !== "ACTIVE"
    ) {
      return deny();
    }

    const password = req?.body?.password;

    if (
      typeof password !== "string" ||
      password.length < 1 ||
      password.length > 1024
    ) {
      return response(400, "PASSWORD_REQUIRED");
    }

    try {
      const before = clock();

      if (!validClock(before)) {
        return deny();
      }

      const result =
        await canonicalIssuer.reauthenticate({
          userId,
          sessionId,
          password
        });

      if (
        result?.ok !== true ||
        result?.checkpoint !== "PASSWORD_CHECK_ONLY" ||
        result?.realAccessGranted !== false
      ) {
        return deny();
      }

      // Check time again after asynchronous verification.
      const after = clock();

      if (
        !validClock(after) ||
        after < before
      ) {
        return deny();
      }

      const expiresAt =
        new Date(result.expiresAt).getTime();

      if (
        !Number.isFinite(expiresAt) ||
        expiresAt <= after
      ) {
        return deny();
      }

      return response(
        200,
        "PASSWORD_CHECKPOINT_VERIFIED",
        {
          checkpoint: "PASSWORD_CHECK_ONLY",
          realAccessGranted: false,
          expiresAt: new Date(expiresAt).toISOString(),
          next: "SUBSCRIPTION_AND_MFA_REQUIRED"
        }
      );
    } catch (error) {
      if (error?.code === "PASSWORD_INVALID") {
        return response(401, "PASSWORD_INVALID");
      }

      if (error?.code === "PASSWORD_REAUTH_LOCKED") {
        return response(429, "PASSWORD_REAUTH_LOCKED");
      }

      if (error?.code === "PASSWORD_REAUTH_DENIED") {
        return deny();
      }

      
        console.error(
          "[REAL-RECOVERY-13C]",
          "STAGE=CANONICAL_REAUTHENTICATION",
          "ERROR_CODE=" +
            (
              typeof error?.code === "string" &&
              /^[A-Z0-9_]{1,40}$/.test(error.code)
                ? error.code
                : "UNCLASSIFIED"
            ),
          "ERROR_NAME=" +
            (
              ["Error", "TypeError", "RangeError"].includes(error?.name)
                ? error.name
                : "OTHER"
            )
        );
return response(
        503,
        "PASSWORD_CHECK_UNAVAILABLE"
      );
    }
  }

  return Object.freeze({
    reauthenticateRequest
  });
}
