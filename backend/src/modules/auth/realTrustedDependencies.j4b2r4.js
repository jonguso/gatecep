/*
 * GateCEP J4-B2R4 — trusted REAL MFA dependencies.
 *
 * Isolated, unmounted adapter.
 * No database or network operations.
 * Does not change registration/login.
 */

import bcrypt from "bcryptjs";
import { createHmac } from "node:crypto";

const HEX64 = /^[a-f0-9]{64}$/;

function requiredSecret(value) {
  if (
    typeof value !== "string" ||
    Buffer.byteLength(value, "utf8") < 32
  ) {
    throw new Error(
      "REAL_CONTACT_FINGERPRINT_SECRET_REQUIRED"
    );
  }

  return value;
}

function canonicalDestination(channel, destination) {
  if (
    channel !== "EMAIL" &&
    channel !== "SMS"
  ) {
    throw new Error("REAL_CONTACT_CHANNEL_INVALID");
  }

  if (
    typeof destination !== "string" ||
    !destination.trim()
  ) {
    throw new Error(
      "REAL_CONTACT_DESTINATION_INVALID"
    );
  }

  const normalized = destination.trim();

  if (channel === "EMAIL") {
    return normalized.toLowerCase();
  }

  if (!/^\+[1-9][0-9]{1,14}$/.test(normalized)) {
    throw new Error(
      "REAL_CONTACT_PHONE_INVALID"
    );
  }

  return normalized;
}

export function createRealTrustedDependencies({
  fingerprintSecret
} = {}) {
  const secret = requiredSecret(fingerprintSecret);

  function fingerprintContact(channel, destination) {
    const canonical =
      canonicalDestination(channel, destination);

    const fingerprint = createHmac(
      "sha256",
      secret
    )
      .update("gatecep:real-contact:v1")
      .update("\0")
      .update(channel)
      .update("\0")
      .update(canonical)
      .digest("hex");

    if (!HEX64.test(fingerprint)) {
      throw new Error(
        "REAL_CONTACT_FINGERPRINT_INVALID"
      );
    }

    return fingerprint;
  }

  async function verifyPassword({
    password,
    passwordHash
  } = {}) {
    if (
      typeof password !== "string" ||
      !password ||
      typeof passwordHash !== "string" ||
      !/^\$2[aby]\$\d{2}\$/.test(passwordHash)
    ) {
      return false;
    }

    try {
      return (
        await bcrypt.compare(
          password,
          passwordHash
        )
      ) === true;
    } catch {
      return false;
    }
  }

  return Object.freeze({
    fingerprintContact,
    verifyPassword
  });
}
