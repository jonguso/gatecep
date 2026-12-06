export const LIMITS = Object.freeze({
  cooldownMs: 60000,
  windowMs: 3600000,
  maxPerWindow: 5
});

export function evaluateIssuance({
  now,
  issuedAt = []
}) {
  const current = new Date(now).getTime();

  if (
    !Number.isFinite(current) ||
    !Array.isArray(issuedAt)
  ) {
    throw new Error("OTP_ISSUANCE_STATE_INVALID");
  }

  const timestamps = issuedAt.map(value => {
    const time = new Date(value).getTime();

    if (
      !Number.isFinite(time) ||
      time > current
    ) {
      throw new Error("OTP_ISSUANCE_STATE_INVALID");
    }

    return time;
  });

  const recent = timestamps.filter(
    time => current - time < LIMITS.windowMs
  );

  const latest = recent.length
    ? Math.max(...recent)
    : null;

  if (
    latest !== null &&
    current - latest < LIMITS.cooldownMs
  ) {
    return {
      allowed: false,
      reason: "COOLDOWN",
      retryAfterMs:
        LIMITS.cooldownMs - (current - latest)
    };
  }

  if (recent.length >= LIMITS.maxPerWindow) {
    return {
      allowed: false,
      reason: "HOURLY_LIMIT",
      retryAfterMs:
        Math.min(...recent) +
        LIMITS.windowMs -
        current
    };
  }

  return {
    allowed: true,
    reason: "ALLOWED",
    retryAfterMs: 0
  };
}

export function replacementDecision({
  deliveryAccepted,
  previousChallengeId
}) {
  if (typeof deliveryAccepted !== "boolean") {
    throw new Error("OTP_DELIVERY_STATE_INVALID");
  }

  return {
    activateNew: deliveryAccepted,
    invalidatePrevious:
      deliveryAccepted &&
      Boolean(previousChallengeId)
  };
}

export function contactMatches({
  channel,
  stored,
  issued
}) {
  if (
    !["EMAIL", "SMS"].includes(channel) ||
    typeof stored !== "string" ||
    typeof issued !== "string"
  ) {
    return false;
  }

  const normalize = value =>
    channel === "EMAIL"
      ? value.trim().toLowerCase()
      : value.trim();

  return Boolean(normalize(stored)) &&
    normalize(stored) === normalize(issued);
}
