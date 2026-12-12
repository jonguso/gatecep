import { API_URL } from "../../../config/apiConfig";

export class ApiAuthenticationError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.name = "ApiAuthenticationError";
    this.code = "AUTH_EXPIRED";
    this.status = status;
    this.isAuthenticationError = true;
  }
}

async function readJsonResponse(response) {
  const text = await response.text();

  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {
      ok: false,
      error: text || "Invalid server response"
    };
  }
}

export async function registerUser({ firstName, lastName, email, phoneNumber, username, password }) {
  const url = `${API_URL}/auth/register`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ firstName, lastName, email, phoneNumber, username, password })
    });

    const data = await readJsonResponse(response);

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Registration failed");
    }

    return data;
  } catch (error) {
    throw error;
  }
}

export async function loginUser({ username, password }) {
  const url = `${API_URL}/auth/login`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ username, password })
    });

    const data = await readJsonResponse(response);

    if (!response.ok || !data.ok) {
      throw Object.assign(new Error(data.error || "Login failed"), { code: data.code || "LOGIN_FAILED", status: response.status });
    }

    return data;
  } catch (error) {
    throw error;
  }
}

export async function getCurrentUser(accessToken) {
  const url = `${API_URL}/users/me`;

  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    });

    const data = await readJsonResponse(response);

    if (response.status === 401 || response.status === 403) {
      throw new ApiAuthenticationError(
        data.error || "Session expired",
        response.status
      );
    }

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Session expired");
    }

    return data.user;
  } catch (error) {
    throw error;
  }
}

// Registration verification is separate from ordinary Practice/REAL authentication.
async function registrationMfaPost(path, body, verificationToken) {
  const headers = { "Content-Type": "application/json" };
  if (verificationToken) headers.Authorization = `Bearer ${verificationToken}`;
  const response = await fetch(`${API_URL}/auth/registration/${path}`, {
    method: "POST", headers, body: JSON.stringify(body)
  });
  const data = await readJsonResponse(response);
  if (!response.ok || data.ok !== true) {
    throw Object.assign(new Error(data.error || "Verification is currently unavailable"), {
      code: data.code || "REGISTRATION_VERIFICATION_FAILED", status: response.status
    });
  }
  return data;
}

export function startRegistrationVerification({
  username,
  password,
  accessToken
}) {
  if (
    typeof accessToken !== "string" ||
    !accessToken
  ) {
    throw Object.assign(
      new Error("Sign in before verifying your contacts."),
      {
        code: "AUTHENTICATION_REQUIRED",
        status: 401
      }
    );
  }

  return registrationMfaPost(
    "session",
    { username, password },
    accessToken
  );
}

export function requestRegistrationOtp({ verificationToken, channel, smsConsent }) {
  if (channel === "SMS" && smsConsent !== true) {
    throw Object.assign(new Error("SMS consent is required."), { code: "SMS_CONSENT_REQUIRED", status: 400 });
  }
  return registrationMfaPost("otp/request", channel === "SMS" ? { channel, smsConsent: true } : { channel }, verificationToken);
}

export function verifyRegistrationOtp({ verificationToken, channel, challengeId, code }) {
  return registrationMfaPost("otp/verify", { channel, challengeId, code }, verificationToken);
}

// REAL-ACCESS-02E4: authenticated password check.
// Does not return or store a REAL authorization grant.
export async function verifyRealEntryPassword({
  accessToken,
  password
}) {
  if (
    typeof accessToken !== "string" ||
    !accessToken ||
    typeof password !== "string" ||
    !password
  ) {
    throw new Error("Authentication and password are required");
  }

  const response = await fetch(
    `${API_URL}/auth/real/reauthenticate`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify({ password })
    }
  );

  const data = await readJsonResponse(response);

  if (
    !response.ok ||
    data.ok !== true ||
    data.code !== "PASSWORD_CHECKPOINT_VERIFIED" ||
    data.realAccessGranted !== false
  ) {
    throw Object.assign(
      new Error(data.error || "Password verification failed"),
      {
        code: data.code || "REAL_PASSWORD_CHECK_FAILED",
        status: response.status
      }
    );
  }

  return data;
}


// AUTH-UAT-01J3-P4P-R6V
// Password-only REAL grant authorization.
// Caller must retain the returned grant in session-bound memory,
// not ordinary persistent authentication storage.
export async function authorizeRealEntry({ accessToken }) {
  if (
    typeof accessToken !== "string" ||
    !accessToken
  ) {
    throw new Error("Authentication is required");
  }

  const response = await fetch(
    `${API_URL}/auth/real/authorize`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify({})
    }
  );

  const data = await readJsonResponse(response);

  if (
    !response.ok ||
    data.ok !== true ||
    data.code !== "REAL_GRANT_ISSUED" ||
    data.scope !== "REAL_INVESTOR" ||
    typeof data.token !== "string" ||
    !/^[a-f0-9]{64}$/.test(data.token) ||
    typeof data.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(data.expiresAt)) ||
    Date.parse(data.expiresAt) <= Date.now()
  ) {
    throw Object.assign(
      new Error(data.error || "REAL authorization failed"),
      {
        code: data.code || "REAL_AUTHORIZATION_FAILED",
        status: response.status
      }
    );
  }

  return Object.freeze({
    token: data.token,
    scope: data.scope,
    expiresAt: data.expiresAt
  });
}
