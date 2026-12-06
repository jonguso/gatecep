/*
 * GateCEP REAL-only OTP delivery composition.
 *
 * Reuses underlying Resend and Twilio transports,
 * not the registration-scoped wrappers.
 *
 * No network activity during construction.
 */

import {
  createResendOtpTransport,
  createTwilioOtpTransport
} from "./otpLiveProviders.js";

function required(value, name) {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new Error(name + "_REQUIRED");
  }
  return value.trim();
}

export function createRealMfaProviders({
  config,
  fetchImpl = globalThis.fetch
} = {}) {
  if (
    !config ||
    typeof config !== "object" ||
    typeof fetchImpl !== "function"
  ) {
    throw new Error(
      "REAL_MFA_PROVIDER_CONFIG_REQUIRED"
    );
  }

  const resend = createResendOtpTransport({
    apiKey: required(
      config.RESEND_API_KEY,
      "RESEND_API_KEY"
    ),
    from: required(
      config.RESEND_FROM_EMAIL,
      "RESEND_FROM_EMAIL"
    ),
    fetchImpl
  });

  const twilio = createTwilioOtpTransport({
    accountSid: required(
      config.TWILIO_ACCOUNT_SID,
      "TWILIO_ACCOUNT_SID"
    ),
    authToken: required(
      config.TWILIO_AUTH_TOKEN,
      "TWILIO_AUTH_TOKEN"
    ),
    from: config.TWILIO_FROM_NUMBER,
    messagingServiceSid:
      config.TWILIO_MESSAGING_SERVICE_SID,
    fetchImpl
  });

  return Object.freeze({
    async deliver(message) {
      if (
        !message ||
        message.purpose !== "REAL_STEP_UP" ||
        !["EMAIL", "SMS"].includes(message.channel) ||
        typeof message.destination !== "string" ||
        !message.destination.trim() ||
        typeof message.code !== "string" ||
        !message.code
      ) {
        throw new Error(
          "REAL_OTP_DELIVERY_SCOPE_INVALID"
        );
      }

      const transport =
        message.channel === "EMAIL"
          ? resend
          : twilio;

      const acknowledgement = await transport({
        to: message.destination,
        code: message.code,
        purpose: "REAL_STEP_UP"
      });

      if (acknowledgement?.accepted !== true) {
        throw new Error(
          "REAL_OTP_PROVIDER_NOT_ACCEPTED"
        );
      }

      return { accepted: true };
    }
  });
}
