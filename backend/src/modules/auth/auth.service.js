import { registrationVerificationState } from "./registrationMfa.policy.js";
import bcrypt from "bcryptjs";
import { v4 as uuid } from "uuid";
import { productionSession } from "./productionSession.runtime.js";

import {
  createUser,
  findUserByUsername
} from "../users/users.repository.js";


function authError(message, code, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function requiredText(value, field, maxLength = 100) {
  const text = typeof value === "string"
    ? value.trim()
    : "";

  if (!text || text.length > maxLength) {
    throw authError(
      `${field} is required and must be at most ${maxLength} characters`,
      "REGISTRATION_VALIDATION_FAILED"
    );
  }

  return text;
}

function canonicalUsername(value) {
  const username = requiredText(value, "Username", 50)
    .toLowerCase();

  if (!/^[a-z0-9_-]{3,50}$/.test(username)) {
    throw authError(
      "Username must contain 3–50 letters, numbers, underscores or hyphens",
      "INVALID_USERNAME"
    );
  }

  return username;
}

function canonicalEmail(value) {
  const email = requiredText(value, "Email", 254)
    .toLowerCase();

  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw authError("Invalid email address", "INVALID_EMAIL");
  }

  return email;
}

function canonicalPhone(value) {
  const phone = requiredText(value, "Phone number", 16);

  if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
    throw authError(
      "Phone number must use international format, such as +254712345678",
      "INVALID_PHONE_NUMBER"
    );
  }

  return phone;
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    phoneNumber: user.phoneNumber,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt
  };
}

export async function register(payload = {}) {
  const firstName = requiredText(payload.firstName, "First name");
  const lastName = requiredText(payload.lastName, "Last name");
  const email = canonicalEmail(payload.email);
  const phoneNumber = canonicalPhone(payload.phoneNumber);
  const username = canonicalUsername(payload.username);
  const password = String(payload.password ?? "");

  if (password.length < 8 || password.length > 128) {
    throw authError(
      "Password must contain 8–128 characters",
      "INVALID_PASSWORD"
    );
  }

  const passwordHash = await bcrypt.hash(password, 10);

  try {
    const user = await createUser({
      id: uuid(),
      firstName,
      lastName,
      email,
      phoneNumber,
      username,
      passwordHash
    });

    return publicUser(user);
  } catch (error) {
    if (error?.code === "23505") {
      const constraint = String(error.constraint || "");

      if (constraint.includes("username")) {
        throw authError(
          "Username already exists",
          "USERNAME_ALREADY_EXISTS",
          409
        );
      }

      if (constraint.includes("email")) {
        throw authError(
          "Email already exists",
          "EMAIL_ALREADY_EXISTS",
          409
        );
      }

      throw authError(
        "Account identity already exists",
        "IDENTITY_ALREADY_EXISTS",
        409
      );
    }

    throw error;
  }
}

/**
 * Registration-only password authentication.
 *
 * Does not issue an access token or create a Practice
 * or REAL session. Unverified investors may use this
 * solely to complete registration verification.
 */
export async function authenticateRegistrationUser(
  username,
  password
) {
  const name = String(username ?? "").trim();
  const secret = String(password ?? "");

  if (!name || !secret) {
    return null;
  }

  const user = await findUserByUsername(name);

  if (
    !user ||
    String(user.role || "").trim().toUpperCase() !== "USER" ||
    String(user.status || "").trim().toUpperCase() !== "ACTIVE" ||
    typeof user.passwordHash !== "string"
  ) {
    return null;
  }

  const validPassword = await bcrypt.compare(
    secret,
    user.passwordHash
  );

  if (!validPassword) {
    return null;
  }

  return user;
}

export async function login(payload = {}) {
  const username = String(payload.username ?? "").trim();
  const password = String(payload.password ?? "");

  if (!username || !password) {
    throw authError(
      "Invalid username or password",
      "INVALID_CREDENTIALS",
      401
    );
  }

  const user = await findUserByUsername(username);

  if (!user) {
    throw authError(
      "Invalid username or password",
      "INVALID_CREDENTIALS",
      401
    );
  }

  const validPassword = await bcrypt.compare(
    password,
    user.passwordHash
  );

  if (!validPassword) {
    throw authError(
      "Invalid username or password",
      "INVALID_CREDENTIALS",
      401
    );
  }

  if (String(user.status || "").trim().toUpperCase() !== "ACTIVE") {
    throw authError(
      "This account is disabled.",
      "ACCOUNT_DISABLED",
      403
    );
  }

  const verification = registrationVerificationState(user);

  if (!verification.canLogin) {
    if (verification.reason === "REGISTRATION_VERIFICATION_REQUIRED") {
      throw authError(
        "Email and phone verification are required.",
        "REGISTRATION_VERIFICATION_REQUIRED",
        403
      );
    }

    throw authError(
      "Account access denied.",
      "ACCOUNT_DISABLED",
      403
    );
  }

  const { accessToken } = await productionSession.issue({
    user: { id: user.id },
    ttlMs: 15 * 60 * 1000
  });

  return {
    user: publicUser(user),
    accessToken
  };
}
