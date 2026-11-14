import express from "express";

import {
  register,
  login
} from "./auth.service.js";

const router = express.Router();

const AUTH_CLIENT_ERRORS = Object.freeze({
  REGISTRATION_VALIDATION_FAILED: [
    400, "Invalid registration information."
  ],
  INVALID_USERNAME: [
    400, "Invalid username."
  ],
  INVALID_EMAIL: [
    400, "Invalid email address."
  ],
  INVALID_PHONE_NUMBER: [
    400, "Invalid phone number."
  ],
  INVALID_PASSWORD: [
    400, "Invalid password."
  ],
  INVALID_CREDENTIALS: [
    401, "Invalid username or password."
  ],
  ACCOUNT_DISABLED: [
    403, "This account is disabled."
  ],
  USERNAME_ALREADY_EXISTS: [
    409, "Username already exists."
  ],
  EMAIL_ALREADY_EXISTS: [
    409, "Email already exists."
  ],
  IDENTITY_ALREADY_EXISTS: [
    409, "Account identity already exists."
  ]
});
const REGISTER_CLIENT_ERRORS = Object.freeze(
  Object.fromEntries(
    ["REGISTRATION_VALIDATION_FAILED","INVALID_USERNAME","INVALID_EMAIL","INVALID_PHONE_NUMBER","INVALID_PASSWORD","USERNAME_ALREADY_EXISTS","EMAIL_ALREADY_EXISTS","IDENTITY_ALREADY_EXISTS"]
      .map(code => [code, AUTH_CLIENT_ERRORS[code]])
  )
);

const LOGIN_CLIENT_ERRORS = Object.freeze(
  Object.fromEntries(
    ["INVALID_CREDENTIALS","ACCOUNT_DISABLED"]
      .map(code => [code, AUTH_CLIENT_ERRORS[code]])
  )
);


function sendAuthError(res, error, allowedErrors) {
  const code = error?.code;

  const rule =
    typeof code === "string" &&
    Object.hasOwn(allowedErrors, code)
      ? allowedErrors[code]
      : null;

  const approved =
    Boolean(rule) &&
    error?.status === rule[0];

  const status = approved ? rule[0] : 500;

  return res.status(status).json({
    ok: false,
    error: approved
      ? rule[1]
      : "An unexpected error occurred.",
    code: approved
      ? code
      : "INTERNAL_ERROR"
  });
}


router.post("/register", async (req, res) => {
  try {
    const user = await register(req.body || {});

    return res.status(201).json({
      ok: true,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        phoneNumber: user.phoneNumber,
        status: user.status,
        role: user.role,
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    return sendAuthError(res, error, REGISTER_CLIENT_ERRORS);
  }
});

router.post("/login", async (req, res) => {
  try {
    const result = await login(req.body || {});

    return res.json({
      ok: true,
      ...result
    });
  } catch (error) {
    return sendAuthError(res, error, LOGIN_CLIENT_ERRORS);
  }
});

export default router;