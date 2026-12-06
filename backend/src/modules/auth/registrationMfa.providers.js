import {
  createResendOtpTransport,
  createTwilioOtpTransport
} from "./otpLiveProviders.js";

function required(value, name) {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new Error(`${name}_REQUIRED`);
  }

  return value.trim();
}

/**
 * Production provider composition.
 *
 * Does not mount routes, issue OTPs, or establish
 * network connections during construction.
 *
 * Configuration is injected to keep tests isolated.
 */
export function createRegistrationMfaProviders({
  config = process.env,
  fetchImpl = globalThis.fetch
} = {}) {
  if (
    !config ||
    typeof config !== "object"
  ) {
    throw new Error("MFA_PROVIDER_CONFIG_REQUIRED");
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
    emailTransport: async message => {
      if (
        !message ||
        message.purpose !== "REGISTRATION"
      ) {
        throw new Error("MFA_EMAIL_SCOPE_INVALID");
      }

      return resend({
        to: message.destination,
        code: message.code,
        purpose: message.purpose
      });
    },

    smsTransport: async message => {
      if (
        !message ||
        message.purpose !== "REGISTRATION"
      ) {
        throw new Error("MFA_SMS_SCOPE_INVALID");
      }

      return twilio({
        to: message.destination,
        code: message.code,
        purpose: message.purpose
      });
    }
  });
}
