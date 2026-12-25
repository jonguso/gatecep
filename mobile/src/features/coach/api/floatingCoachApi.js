import { API_URL } from "../../../config/apiConfig";

import { getStoredAccessToken } from "../../auth/storage/authStorage";
import { readRealGrant, clearRealGrant } from "../../auth/realGrantSession.uat01j3";
import { readProductMode } from "../../auth/realProductModeSession.uat01k1";
import { createRealCoachAskTransport } from "./realCoachAskTransport";

export const askFloatingCoachG = createRealCoachAskTransport({
  apiUrl: API_URL, fetchImpl: (...args) => fetch(...args),
  getStoredAccessToken, readProductMode, readRealGrant, clearRealGrant
});

export async function transcribeFloatingCoachG({ accessToken, uri, mimeType = "audio/m4a" }) {
  if (!accessToken) throw new Error("Sign in before speaking to Coach G.");
  if (!uri) throw new Error("No voice recording is available.");

  const audioResponse = await fetch(uri);
  const audioBlob = await audioResponse.blob();
  const form = new FormData();
  form.append("audio", audioBlob, mimeType.includes("webm") ? "coach-g-question.webm" : "coach-g-question.m4a");

  const response = await fetch(`${API_URL}/coach/voice/transcribe`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form
  });
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
  if (response.status === 401 || response.status === 403) throw new Error("Your session expired. Sign in again.");
  if (!response.ok || !data?.ok) throw new Error(data?.error || "Coach G could not transcribe that recording.");
  return data;
}
