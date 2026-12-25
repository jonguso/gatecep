import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";

import {
  loadAdminRealSubscription,
  mutateAdminRealSubscription,
  REAL_SUBSCRIPTION_PLAN_LABELS
} from "./api/realSubscriptionAdminApi.p9h29f";

import {
  adminExpiryToUtc,
  formatAdminExpiry,
  adminLocalTimeZone
} from "./realSubscriptionExpiryInput";

const ACTION_LABELS = {
  activate: "Activate",
  suspend: "Suspend",
  revoke: "Revoke",
  "update-expiry": "Change Expiry"
};

function subscriptionActionLabel(action, status) {
  if (action === "update-expiry" && status === "EXPIRED") {
    return "Renew Subscription";
  }

  return ACTION_LABELS[action];
}

function confirmChange(message) {
  if (
    typeof window !== "undefined" &&
    typeof window.confirm === "function"
  ) {
    return Promise.resolve(
      window.confirm(message)
    );
  }

  return new Promise(resolve => {
    let settled = false;

    const finish = value => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    Alert.alert(
      "Confirm REAL Subscription Change",
      message,
      [
        {
          text: "Cancel",
          style: "cancel",
          onPress: () => finish(false)
        },
        {
          text: "Confirm",
          onPress: () => finish(true)
        }
      ],
      {
        cancelable: true,
        onDismiss: () => finish(false)
      }
    );
  });
}

export default function RealSubscriptionAdminEditor({
  accessToken,
  entry
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [record, setRecord] = useState(null);
  const [action, setAction] = useState("");
  const [reason, setReason] = useState("");
  const [planCode, setPlanCode] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [expiryTime, setExpiryTime] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  if (
    entry?.role !== "USER" ||
    entry?.status !== "ACTIVE"
  ) {
    return null;
  }

  async function load() {
    const result = await loadAdminRealSubscription({
      accessToken,
      targetUserId: entry.id
    });

    setRecord(result);
    return result;
  }

  async function toggle() {
    if (busy) return;

    if (open) {
      setOpen(false);
      setRecord(null);
      setAction("");
      setPlanCode("");
      setExpiryDate("");
      setExpiryTime("");
      return;
    }

    setBusy(true);
    setError("");
    setFeedback("");
    setRecord(null);

    try {
      await load();
      setOpen(true);
    } catch (failure) {
      setError(
        failure.message || "Subscription lookup failed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (busy || !record || !action) return;

    const cleanReason = reason.trim();
    const needsExpiry =
      action === "activate" ||
      action === "update-expiry";

    if (
      cleanReason.length < 8 ||
      cleanReason.length > 500
    ) {
      setError("Reason must contain 8–500 characters.");
      return;
    }

    if (needsExpiry && !Object.hasOwn(REAL_SUBSCRIPTION_PLAN_LABELS, planCode)) {
      setError("Choose a subscription term.");
      return;
    }

    let expiresAt;
    if (needsExpiry && planCode === "TRIAL") {
      try {
        expiresAt = adminExpiryToUtc(expiryDate, expiryTime);
      } catch (failure) {
        setError(failure.message || "Select a valid future expiration.");
        return;
      }
    }

    const message = [
      "Investor: " + (entry.username || entry.id),
      "Current status: " + record.status,
      "Action: " + subscriptionActionLabel(action, record.status),
      ...(needsExpiry ? [
        "Term: " + REAL_SUBSCRIPTION_PLAN_LABELS[planCode],
        ...(planCode === "TRIAL"
          ? ["Requested expiry: " + formatAdminExpiry(expiresAt)]
          : [record.status === "ACTIVE"
              ? "The server calculates expiry from the existing period start; only a longer term is allowed."
              : "The server calculates expiry from the start of the new period."]),
        "Administrative UAT entitlement only — no payment collected."
      ] : []),
      "Reason: " + cleanReason,
      "",
      "Confirm this administrative change?"
    ].join("\n");

    setBusy(true);
    setError("");
    setFeedback("");

    try {
      if (!(await confirmChange(message))) return;
      await mutateAdminRealSubscription({
        accessToken,
        targetUserId: entry.id,
        action,
        reason: cleanReason,
        ...(needsExpiry && planCode === "TRIAL" ? { expiresAt } : {}),
        ...(needsExpiry && record.plansSupported ? { planCode } : {})
      });

      setAction("");
      setPlanCode("");
      setReason("");
      setExpiryDate("");
      setExpiryTime("");
      setRecord(null);

      try {
        await load();
        setFeedback("Subscription updated.");
      } catch {
        setFeedback(
          "Operation accepted; refresh status before another change."
        );
      }
    } catch (failure) {
      setRecord(null);
      setError(
        (failure.message || "Operation failed.") +
        " Reload status before retrying."
      );
    } finally {
      setBusy(false);
    }
  }

  const allowed =
    record?.authorizationSource === "VERIFIED_PAYMENT"
      ? []
      : record?.status === "NONE"
      ? ["activate"]
      : record?.status === "ACTIVE"
        ? ["suspend", "revoke", "update-expiry"]
        : record?.status === "EXPIRED"
          ? ["update-expiry"]
          : [];

  const needsExpiry =
    action === "activate" ||
    action === "update-expiry";

  const availablePlans = Object.entries(REAL_SUBSCRIPTION_PLAN_LABELS)
    .filter(([code]) => code === "TRIAL"
      ? !record?.planCode || record.planCode === "TRIAL"
      : record?.plansSupported === true);

  return (
    <View style={styles.container}>
      <Pressable
        accessibilityRole="button"
        testID={`admin-subscription-open-${entry.id}`}
        disabled={busy}
        onPress={toggle}
        style={styles.button}
      >
        <Text style={styles.buttonText}>
          {open
            ? "Close REAL Subscription"
            : "Manage REAL Subscription"}
        </Text>
      </Pressable>

      {busy ? <ActivityIndicator /> : null}

      {error ? (
        <Text style={styles.error}>{error}</Text>
      ) : null}

      {feedback ? (
        <Text style={styles.feedback}>{feedback}</Text>
      ) : null}

      {open && record ? (
        <View style={styles.panel}>
          <Text style={styles.title}>
            REAL Investor Subscription
          </Text>

          <Text style={styles.detail}>
            Status: {record.status}
          </Text>

          <Text style={styles.detail}>
            Expiration: {formatAdminExpiry(record.expiresAt)}
          </Text>

          {record.status !== "NONE" ? (
            <>
              <Text style={styles.detail}>
                Term: {REAL_SUBSCRIPTION_PLAN_LABELS[record.planCode] || "Legacy — plan not recorded"}
              </Text>
              <Text style={styles.detail}>
                Authorization: {record.authorizationSource === "VERIFIED_PAYMENT"
                  ? "Verified payment"
                  : record.authorizationSource === "ADMIN_UAT"
                    ? "Administrative UAT (not paid)"
                    : "Not available"}
              </Text>
            </>
          ) : null}

          <View style={styles.actions}>
            {allowed.map(value => (
              <Pressable
                key={value}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => {
                  setAction(value);
                  setPlanCode(record.plansSupported ? "" : "TRIAL");
                  setReason("");
                  setExpiryDate("");
                  setExpiryTime("");
                  setError("");
                }}
                style={styles.button}
              >
                <Text style={styles.buttonText}>
                  {subscriptionActionLabel(value, record.status)}
                </Text>
              </Pressable>
            ))}
          </View>

          {allowed.length === 0 ? (
            <Text style={styles.detail}>
              No transition is offered for this status.
            </Text>
          ) : null}

          {action ? (
            <View>
              {needsExpiry ? (
                <>
                  <Text style={styles.label}>Subscription term</Text>
                  <View style={styles.actions}>
                    {availablePlans.map(([code, label]) => (
                      <Pressable
                        key={code}
                        accessibilityRole="button"
                        accessibilityState={{ selected: planCode === code }}
                        testID={`admin-subscription-plan-${code}`}
                        disabled={busy}
                        onPress={() => {
                          setPlanCode(code);
                          setExpiryDate("");
                          setExpiryTime("");
                          setError("");
                        }}
                        style={[styles.button, planCode === code && styles.selectedPlan]}
                      >
                        <Text style={styles.buttonText}>{label}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Text style={styles.detail}>Administrative UAT only. No payment is collected.</Text>
                  {planCode && planCode !== "TRIAL" ? (
                    <Text style={styles.detail}>
                      {record.status === "ACTIVE"
                        ? "A longer term is calculated from the original period start."
                        : "The selected calendar term starts when the server activates the subscription."}
                    </Text>
                  ) : null}
                </>
              ) : null}
              {needsExpiry && planCode === "TRIAL" ? (
                <>
                  <Text style={styles.label}>Expiration date</Text>
                  {Platform.OS === "web" ? (
                    <input
                      type="date"
                      aria-label="Expiration date"
                      data-testid="admin-subscription-expiry-date"
                      value={expiryDate}
                      onChange={event => setExpiryDate(event.target.value)}
                      disabled={busy}
                      style={webExpiryInputStyle}
                    />
                  ) : (
                    <TextInput
                      accessibilityLabel="Expiration date"
                      testID="admin-subscription-expiry-date"
                      value={expiryDate}
                      onChangeText={setExpiryDate}
                      editable={!busy}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor="#64748b"
                      style={styles.input}
                    />
                  )}
                  <Text style={styles.label}>Expiration time</Text>
                  {Platform.OS === "web" ? (
                    <input
                      type="time"
                      step="60"
                      aria-label="Expiration time"
                      data-testid="admin-subscription-expiry-time"
                      value={expiryTime}
                      onChange={event => setExpiryTime(event.target.value)}
                      disabled={busy}
                      style={webExpiryInputStyle}
                    />
                  ) : (
                    <TextInput
                      accessibilityLabel="Expiration time"
                      testID="admin-subscription-expiry-time"
                      value={expiryTime}
                      onChangeText={setExpiryTime}
                      editable={!busy}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder="18:00 or 6:00 PM"
                      placeholderTextColor="#64748b"
                      style={styles.input}
                    />
                  )}
                  <Text style={styles.detail}>
                    Device local time ({adminLocalTimeZone()}). GateCEP converts it to UTC.
                  </Text>
                  <Text style={styles.detail}>
                    {record.status === "EXPIRED"
                      ? "Renewal begins a new subscription period of up to 30 days."
                      : "Trial expiration cannot exceed 30 days from the period start."}
                  </Text>
                </>
              ) : null}

              <Text style={styles.label}>
                Administrative reason
              </Text>
              <TextInput
                testID="admin-subscription-reason"
                value={reason}
                onChangeText={setReason}
                editable={!busy}
                multiline
                placeholder="Reason for this action"
                placeholderTextColor="#64748b"
                style={styles.input}
              />

              <Pressable
                accessibilityRole="button"
                testID="admin-subscription-confirm"
                disabled={busy}
                onPress={submit}
                style={styles.primary}
              >
                <Text style={styles.buttonText}>
                  Review & Confirm
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

// HTML inputs retain the browser's native calendar and time chooser.
// Native mobile uses the standard React Native inputs above.
const webExpiryInputStyle = {
  colorScheme: "dark",
  backgroundColor: "#111827",
  border: "1px solid #475569",
  borderRadius: 10,
  color: "#ffffff",
  padding: "10px 11px",
  minHeight: 44,
  width: "100%",
  minWidth: 0,
  boxSizing: "border-box",
  fontFamily: "inherit",
  fontSize: 14
};

const styles = StyleSheet.create({
  container: {
    marginTop: 12,
    gap: 10
  },
  panel: {
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 12,
    padding: 14,
    gap: 10
  },
  title: {
    color: "#ffffff",
    fontWeight: "900",
    fontSize: 15
  },
  detail: {
    color: "#cbd5e1",
    fontSize: 12,
    marginTop: 6
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 12
  },
  button: {
    minHeight: 42,
    borderWidth: 1,
    borderColor: "#475569",
    borderRadius: 10,
    paddingHorizontal: 12,
    justifyContent: "center",
    alignSelf: "flex-start"
  },
  selectedPlan: { borderColor: "#22d3ee", backgroundColor: "#164e63" },
  primary: {
    minHeight: 44,
    backgroundColor: "#0891b2",
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: "center",
    alignSelf: "flex-start",
    marginTop: 12
  },
  buttonText: {
    color: "#ffffff",
    fontWeight: "800"
  },
  label: {
    color: "#cbd5e1",
    fontWeight: "800",
    marginTop: 12,
    marginBottom: 6
  },
  input: {
    borderWidth: 1,
    borderColor: "#475569",
    borderRadius: 10,
    color: "#ffffff",
    padding: 11,
    minHeight: 44
  },
  error: {
    color: "#fca5a5",
    fontSize: 12
  },
  feedback: {
    color: "#86efac",
    fontSize: 12
  }
});
