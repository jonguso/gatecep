import { API_URL } from "../../../config/apiConfig";


export async function updateAccountContacts({
  accessToken,
  email,
  phoneNumber,
  password,
  expectedEmail,
  expectedPhoneNumber
}) {
  if (!accessToken) {
    throw new Error("CONTACT_UPDATE_UNAUTHORIZED");
  }

  const response = await fetch(`${API_URL}/users/me/contacts`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + accessToken
    },
    body: JSON.stringify({
      email,
      phoneNumber,
      password,
      expectedEmail,
      expectedPhoneNumber
    })
  });

  const data = await response.json().catch(() => null);

  if (!response.ok || data?.ok !== true) {
    const error = new Error(
      data?.error || "CONTACT_UPDATE_UNAVAILABLE"
    );

    error.code =
      data?.error || "CONTACT_UPDATE_UNAVAILABLE";

    throw error;
  }

  if (
    typeof data.emailChanged !== "boolean" ||
    typeof data.phoneChanged !== "boolean"
  ) {
    throw new Error("CONTACT_UPDATE_UNAVAILABLE");
  }

  return data;
}
