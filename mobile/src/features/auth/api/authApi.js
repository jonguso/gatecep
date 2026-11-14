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
      throw new Error(data.error || "Login failed");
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
