// MFA-02B3A: transport contract only.
// No live provider or network access.
// Production-approved transports must be injected.

const CHANNELS = new Set(["EMAIL", "SMS"]);

export function createOtpDeliveryAdapters({
  emailTransport,
  smsTransport
} = {}) {
  if (
    typeof emailTransport !== "function" ||
    typeof smsTransport !== "function"
  ) {
    throw new Error("OTP_DELIVERY_TRANSPORTS_REQUIRED");
  }

  return Object.freeze({
    async send({ channel, destination, code, purpose }) {
      if (
        !CHANNELS.has(channel) ||
        !["REGISTRATION", "REAL_STEP_UP"].includes(purpose) ||
        typeof destination !== "string" ||
        !destination.trim() ||
        typeof code !== "string" ||
        !/^\d{6}$/.test(code)
      ) {
        throw new Error("OTP_DELIVERY_INPUT_INVALID");
      }

      const transport =
        channel === "EMAIL"
          ? emailTransport
          : smsTransport;

      const acknowledgement = await transport({
        destination: destination.trim(),
        code,
        purpose
      });

      if (acknowledgement?.accepted !== true) {
        throw new Error("OTP_PROVIDER_NOT_ACCEPTED");
      }

      return {
        accepted: true,
        channel
      };
    }
  });
}
