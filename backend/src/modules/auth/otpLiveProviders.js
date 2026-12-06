const OTP_PATTERN = /^\d{6}$/;

function required(value, label) {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new Error(`${label}_REQUIRED`);
  }

  return value.trim();
}

function validateMessage(message) {
  if (
    !message ||
    !OTP_PATTERN.test(message.code) ||
    !["REGISTRATION", "REAL_STEP_UP"].includes(message.purpose)
  ) {
    throw new Error("OTP_MESSAGE_INVALID");
  }

  return required(message.to, "OTP_DESTINATION");
}

async function sendRequest({
  fetchImpl,
  url,
  options,
  timeoutMs
}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("OTP_FETCH_REQUIRED");
  }

  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1000 ||
    timeoutMs > 30000
  ) {
    throw new Error("OTP_TIMEOUT_INVALID");
  }

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    timeoutMs
  );

  try {
    return await fetchImpl(url, {
      ...options,
      signal: controller.signal
    });
  } catch {
    // Never propagate provider errors containing
    // request headers, credentials, or OTP codes.
    throw new Error("OTP_PROVIDER_REQUEST_FAILED");
  } finally {
    clearTimeout(timeout);
  }
}

export function createResendOtpTransport({
  apiKey,
  from,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000
} = {}) {
  const key = required(apiKey, "RESEND_API_KEY");
  const sender = required(from, "RESEND_FROM_EMAIL");

  return async function sendEmailOtp(message) {
    const to = validateMessage(message);

    const response = await sendRequest({
      fetchImpl,
      url: "https://api.resend.com/emails",
      timeoutMs,
      options: {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from: sender,
          to: [to],
          subject: "GateCEP email verification",
          text:
            `Your GateCEP verification code is ` +
            `${message.code}. It expires in 5 minutes.`
        })
      }
    });

    if (!response || response.status !== 200) {
      throw new Error("OTP_EMAIL_NOT_ACCEPTED");
    }

    let payload;

    try {
      payload = await response.json();
    } catch {
      throw new Error("OTP_EMAIL_RESPONSE_INVALID");
    }

    if (
      typeof payload?.id !== "string" ||
      !payload.id.trim()
    ) {
      throw new Error("OTP_EMAIL_RESPONSE_INVALID");
    }

    return { accepted: true };
  };
}

export function createTwilioOtpTransport({
  accountSid,
  authToken,
  from,
  messagingServiceSid,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000
} = {}) {
  const sid = required(
    accountSid,
    "TWILIO_ACCOUNT_SID"
  );

  const token = required(
    authToken,
    "TWILIO_AUTH_TOKEN"
  );

  if (!/^AC[a-f0-9]{32}$/i.test(sid)) {
    throw new Error("TWILIO_ACCOUNT_SID_INVALID");
  }

  const sender = from?.trim();
  const service = messagingServiceSid?.trim();

  if (Boolean(sender) === Boolean(service)) {
    throw new Error("TWILIO_SENDER_CONFIGURATION_INVALID");
  }

  return async function sendSmsOtp(message) {
    const to = validateMessage(message);

    const form = new URLSearchParams({
      To: to,
      Body:
        `Your GateCEP verification code is ` +
        `${message.code}. It expires in 5 minutes.`
    });

    if (service) {
      form.set("MessagingServiceSid", service);
    } else {
      form.set("From", sender);
    }

    const response = await sendRequest({
      fetchImpl,
      url:
        "https://api.twilio.com/2010-04-01/Accounts/" +
        `${sid}/Messages.json`,
      timeoutMs,
      options: {
        method: "POST",
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(`${sid}:${token}`).toString("base64"),
          "Content-Type":
            "application/x-www-form-urlencoded"
        },
        body: form.toString()
      }
    });

    if (!response || response.status !== 201) {
      throw new Error("OTP_SMS_NOT_ACCEPTED");
    }

    let payload;

    try {
      payload = await response.json();
    } catch {
      throw new Error("OTP_SMS_RESPONSE_INVALID");
    }

    if (
      typeof payload?.sid !== "string" ||
      !/^SM[a-f0-9]{32}$/i.test(payload.sid) ||
      ["failed", "undelivered", "canceled"]
        .includes(payload.status)
    ) {
      throw new Error("OTP_SMS_RESPONSE_INVALID");
    }

    return { accepted: true };
  };
}
