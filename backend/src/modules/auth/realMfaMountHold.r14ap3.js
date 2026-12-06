/*
 * GateCEP R14A-P3
 *
 * Isolated REAL MFA mounting HOLD adapter.
 *
 * Not imported or mounted by production server.js.
 * No database, provider, or network dependencies.
 *
 * UAT_RELEASE=HOLD.
 */

const HOLD_CODE = "REAL_ACCESS_NOT_YET_ENABLED";

function denyHold(req, res) {
  return res.status(503).json({
    ok: false,
    code: HOLD_CODE
  });
}

export function createRealMfaMountHold({
  enabled = false
} = {}) {
  if (enabled !== false) {
    throw new Error(
      "REAL_MFA_MOUNT_BLOCKED_UAT_HOLD"
    );
  }

  return Object.freeze({
    enabled: false,
    route: "/real/mfa",
    middleware: denyHold,

    install(app) {
      if (!app || typeof app.use !== "function") {
        throw new Error(
          "REAL_MFA_MOUNT_APP_REQUIRED"
        );
      }

      // A hold-only route. Never mounts the OTP
      // issuance or authorization candidate.
      app.use("/real/mfa", denyHold);

      return Object.freeze({
        mounted: true,
        realEnabled: false,
        otpEnabled: false
      });
    }
  });
}
