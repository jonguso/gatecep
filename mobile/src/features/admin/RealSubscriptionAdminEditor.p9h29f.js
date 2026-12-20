import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";

import {
  loadAdminRealSubscription,
  mutateAdminRealSubscription
} from "./api/realSubscriptionAdminApi.p9h29f";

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
  const [expiresAt, setExpiresAt] = useState("");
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

    if (needsExpiry) {
      const date = new Date(expiresAt);

      if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString() !== expiresAt
      ) {
        setError(
          "Use UTC format YYYY-MM-DDTHH:mm:ss.sssZ."
        );
        return;
      }
    }

    const message = [
      "Investor: " + (entry.username || entry.id),
      "Current status: " + record.status,
      "Action: " + subscriptionActionLabel(action, record.status),
      ...(needsExpiry
        ? ["Requested expiry: " + expiresAt]
        : []),
      "Reason: " + cleanReason,
      "",
      "Confirm this administrative change?"
    ].join("\n");

    if (!(await confirmChange(message))) return;

    setBusy(true);
    setError("");
    setFeedback("");

    try {
      await mutateAdminRealSubscription({
        accessToken,
        targetUserId: entry.id,
        action,
        reason: cleanReason,
        ...(needsExpiry ? { expiresAt } : {})
      });

      setAction("");
      setReason("");
      setExpiresAt("");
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
    record?.status === "NONE"
      ? ["activate"]
      : record?.status === "ACTIVE"
        ? ["suspend", "revoke", "update-expiry"]
        : record?.status === "EXPIRED"
          ? ["update-expiry"]
          : [];

  const needsExpiry =
    action === "activate" ||
    action === "update-expiry";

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
            Expiration: {record.expiresAt || "Not activated"}
          </Text>

          <View style={styles.actions}>
            {allowed.map(value => (
              <Pressable
                key={value}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => {
                  setAction(value);
                  setReason("");
                  setExpiresAt("");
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
                  <Text style={styles.label}>
                    Expiration (UTC ISO 8601)
                  </Text>
                  <TextInput
                    testID="admin-subscription-expiry"
                    value={expiresAt}
                    onChangeText={setExpiresAt}
                    editable={!busy}
                    autoCapitalize="none"
                    placeholder="2026-12-15T12:00:00.000Z"
                    placeholderTextColor="#64748b"
                    style={styles.input}
                  />
                  <Text style={styles.detail}>
                    {record.status === "EXPIRED"
                      ? "Renewal begins a new subscription period of up to 30 days."
                      : "Backend enforces the original 30-day subscription limit."}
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
