// Authenticated read-only REAL Coach transport. Product selection is not authority.
function failure(message, code, status) {
  const error = new Error(message);
  error.code = code;
  if (status !== undefined) error.status = status;
  return error;
}
const realRequired = () => failure("Open REAL through Portfolio and complete password reauthentication before asking Coach G.", "REAL_STEP_UP_REQUIRED");

export function createRealCoachAskTransport({ apiUrl, fetchImpl, getStoredAccessToken, readProductMode, readRealGrant, clearRealGrant }) {
  return async function ask({ accessToken, question, screenContext = {} }) {
    const text = typeof question === "string" ? question.trim() : "";
    if (!text) throw failure("A Coach G question is required.", "COACH_QUESTION_REQUIRED", 400);
    if (text.length > 500) throw failure("Keep Coach G questions under 500 characters.", "COACH_QUESTION_TOO_LONG", 400);
    const stored = await getStoredAccessToken();
    if (!accessToken || stored !== accessToken || readProductMode(stored) !== "REAL") throw realRequired();
    const realGrant = readRealGrant(stored);
    if (!realGrant) throw realRequired();
    let response;
    try {
      response = await fetchImpl(`${apiUrl}/coach/ask`, {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}`, "X-Real-Grant": realGrant, "Cache-Control": "no-store" },
        body: JSON.stringify({ question: text, screenContext })
      });
    } catch { throw failure("Coach G could not connect to the service. Try again.", "COACH_NETWORK_UNAVAILABLE"); }
    let data = {};
    try { data = JSON.parse(await response.text()); } catch { /* never expose an untrusted response body */ }
    const currentToken = await getStoredAccessToken();
    if (currentToken !== accessToken || readProductMode(currentToken) !== "REAL" || readRealGrant(currentToken) !== realGrant) throw realRequired();
    if (response.status === 401 || response.status === 403) {
      // No stale response may revoke a new login or a different REAL grant.
      clearRealGrant();
      throw failure("REAL authorization was denied or expired. Reauthenticate through Portfolio before asking Coach G.", "REAL_STEP_UP_REQUIRED", response.status);
    }
    if (response.status === 503 && data?.code === "REAL_LOCAL_UAT_ROUTE_HELD") {
      throw failure("REAL Coach G is currently held by the UAT route policy.", "REAL_LOCAL_UAT_ROUTE_HELD", 503);
    }
    if (response.status === 400) throw failure("Coach G could not accept this question or decision context. Review the inputs.", "COACH_QUESTION_INVALID", 400);
    if (!response.ok || data?.ok !== true || data?.readOnly !== true || data?.source !== "AUTHENTICATED_REAL_CONTEXT") {
      throw failure("Coach G is temporarily unavailable. Try again.", "COACH_RESPONSE_UNAVAILABLE", response.status);
    }
    return data;
  };
}
