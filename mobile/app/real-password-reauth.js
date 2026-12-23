import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import { realEntryRoute } from "../src/features/investor-dna/realEntrySetupRuntime";

import { getStoredAccessToken } from
  "../src/features/auth/storage/authStorage";
import {
  getCurrentUser,
  verifyRealEntryPassword,
  authorizeRealEntry
} from "../src/features/auth/api/authApi";
import {
  clearRealGrant,
  saveRealGrant
} from "../src/features/auth/realGrantSession.uat01j3";
import {
  selectProductMode
} from "../src/features/auth/realProductModeSession.uat01k1";

// A dismissed or unfocused dialog cannot commit an in-flight authorization.
function createEntryLifecycle() {
  let active = false;
  let submitting = false;
  let entered = false;
  let sequence = 0;

  return {
    open() {
      active = true;
      submitting = false;
      entered = false;
      sequence += 1;
    },
    begin() {
      if (!active || submitting || entered) return null;
      submitting = true;
      return ++sequence;
    },
    isCurrent(ticket) {
      return active && submitting && ticket === sequence;
    },
    complete(ticket) {
      if (!this.isCurrent(ticket)) return false;
      entered = true;
      return true;
    },
    fail(ticket) {
      if (this.isCurrent(ticket)) entered = false;
    },
    finish(ticket) {
      if (this.isCurrent(ticket)) submitting = false;
    },
    close() {
      if (!active) return false;
      active = false;
      submitting = false;
      sequence += 1;
      return !entered;
    }
  };
}

// Retain the existing authenticated contact check, password checkpoint,
// and server-issued grant. Cancellation never manufactures authorization.
async function requestRealEntry({
  password,
  isCurrent,
  onContactVerificationRequired,
  onPasswordVerified
}) {
  const accessToken = await getStoredAccessToken();
  if (!isCurrent()) return null;
  if (!accessToken) {
    throw new Error("Session expired. Please sign in again.");
  }

  const identity = await getCurrentUser(accessToken);
  if (!isCurrent()) return null;
  const identityToken = await getStoredAccessToken();
  if (!isCurrent()) return null;

  if (
    !identity?.id ||
    identity.role !== "USER" ||
    identity.status !== "ACTIVE" ||
    identityToken !== accessToken
  ) {
    throw new Error("Session expired. Please sign in again.");
  }

  if (!identity.emailVerifiedAt || !identity.phoneVerifiedAt) {
    onContactVerificationRequired();
    throw new Error(
      "Verify your registered email and phone in My Profile before accessing REAL. You can continue using PRACTICE."
    );
  }

  const result = await verifyRealEntryPassword({ accessToken, password });
  if (!isCurrent()) return null;
  if (
    result.code !== "PASSWORD_CHECKPOINT_VERIFIED" ||
    result.realAccessGranted !== false
  ) {
    throw new Error("Unexpected authorization response");
  }

  onPasswordVerified();
  const checkpointToken = await getStoredAccessToken();
  if (!isCurrent()) return null;
  if (checkpointToken !== accessToken) {
    throw new Error("Authenticated session changed");
  }

  const grant = await authorizeRealEntry({ accessToken });
  if (!isCurrent()) return null;
  const currentToken = await getStoredAccessToken();
  if (!isCurrent()) return null;
  if (currentToken !== accessToken) {
    throw new Error("Authenticated session changed");
  }

  return { grant, accessToken };
}

function lockRealAccess() {
  clearRealGrant();
  selectProductMode("PRACTICE");
}

export default function RealPasswordReauthScreen() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [visible, setVisible] = useState(false);
  const lifecycleRef = useRef(null);
  if (!lifecycleRef.current) lifecycleRef.current = createEntryLifecycle();
  const lifecycle = lifecycleRef.current;

  useFocusEffect(useCallback(() => {
    lifecycle.open();
    lockRealAccess();
    setPassword("");
    setError("");
    setBusy(false);
    setVerificationRequired(false);
    setVisible(true);

    return () => {
      if (lifecycle.close()) lockRealAccess();
      setVisible(false);
    };
  }, [lifecycle]));

  const dismiss = useCallback((route = "/(tabs)/dashboard") => {
    if (!lifecycle.close()) return;
    lockRealAccess();
    setPassword("");
    setError("");
    setBusy(false);
    setVerificationRequired(false);
    setVisible(false);
    router.replace(route);
  }, [lifecycle]);

  const returnToPractice = useCallback(() => dismiss(), [dismiss]);

  useEffect(() => {
    if (!visible || Platform.OS !== "web" || typeof document === "undefined") return;
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      returnToPractice();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [visible, returnToPractice]);

  async function submit() {
    if (!password) return;
    const ticket = lifecycle.begin();
    if (ticket === null) return;

    setBusy(true);
    setError("");
    setVerificationRequired(false);
    lockRealAccess();

    try {
      const authorization = await requestRealEntry({
        password,
        isCurrent: () => lifecycle.isCurrent(ticket),
        onContactVerificationRequired: () => setVerificationRequired(true),
        onPasswordVerified: () => setPassword("")
      });
      if (!authorization || !lifecycle.isCurrent(ticket)) return;
      const currentToken = await getStoredAccessToken();
      if (!lifecycle.isCurrent(ticket)) return;
      if (currentToken !== authorization.accessToken) {
        throw new Error("Authenticated session changed");
      }

      // No await between the final cancellation check and committing the grant.
      saveRealGrant(authorization);
      selectProductMode("REAL", authorization.accessToken);
      lifecycle.complete(ticket);
      setPassword("");
      setVisible(false);
      router.replace(realEntryRoute());
    } catch (failure) {
      if (!lifecycle.isCurrent(ticket)) return;
      lifecycle.fail(ticket);
      lockRealAccess();
      setPassword("");
      setVisible(true);
      setError(failure?.message || "Password verification unavailable");
    } finally {
      if (lifecycle.isCurrent(ticket)) {
        lifecycle.finish(ticket);
        setBusy(false);
      }
    }
  }

  return (
    <View style={styles.screen}>
      <Modal
        visible={visible}
        transparent
        animationType="fade"
        onRequestClose={returnToPractice}
        statusBarTranslucent
      >
        <ScrollView
          style={styles.screen}
          contentContainerStyle={styles.backdrop}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.dialog} accessibilityViewIsModal>
            <View style={styles.headingRow}>
              <Text style={styles.title}>Secure REAL Access</Text>
              <Pressable
                onPress={returnToPractice}
                accessibilityRole="button"
                accessibilityLabel="Close and return to Practice"
                hitSlop={8}
                style={styles.closeButton}
              >
                <Text style={styles.closeText}>×</Text>
              </Pressable>
            </View>
            <Text style={styles.description}>
              Confirm your account password to continue.
            </Text>
            <Text style={styles.label}>Account password</Text>
            <TextInput
              accessibilityLabel="Account password"
              placeholder="Account password"
              placeholderTextColor="#94a3b8"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              value={password}
              onChangeText={setPassword}
              editable={!busy}
              onSubmitEditing={submit}
              returnKeyType="go"
              style={styles.input}
            />
            {error ? (
              <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
            ) : null}

            {verificationRequired ? (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => dismiss("/my-profile")}
                style={styles.secondaryButton}
              >
                <Text style={styles.secondaryText}>Open My Profile to Verify Contacts</Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={submit}
              disabled={busy || !password}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || !password, busy }}
              style={[styles.primaryButton, (busy || !password) && styles.disabled]}
            >
              {busy ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.primaryText}>Verify Password</Text>
              )}
            </Pressable>
            <Pressable
              onPress={returnToPractice}
              accessibilityRole="button"
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryText}>Cancel and Return to Practice</Text>
            </Pressable>

            <Text style={styles.note}>
              REAL access requires verified email and phone, an active subscription and password reauthentication.
            </Text>
          </View>
        </ScrollView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#020617" },
  backdrop: { flexGrow: 1, padding: 20, justifyContent: "center", alignItems: "center", backgroundColor: "#020617" },
  dialog: { width: "100%", maxWidth: 480, padding: 24, borderRadius: 20, borderWidth: 1, borderColor: "#334155", backgroundColor: "#131828", gap: 14 },
  headingRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { flex: 1, fontSize: 25, fontWeight: "800", color: "#f8fafc" },
  closeButton: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: "#222b3b" },
  closeText: { fontSize: 28, lineHeight: 32, color: "#67e8f9" },
  description: { fontSize: 15, lineHeight: 22, color: "#cbd5e1" },
  label: { color: "#94a3b8", fontSize: 13 },
  input: { color: "#f8fafc", backgroundColor: "#020617", padding: 14, minHeight: 48, borderWidth: 1, borderColor: "#475569", borderRadius: 12 },
  error: { padding: 12, borderRadius: 10, backgroundColor: "#321d2a", color: "#fda4af", lineHeight: 20 },
  primaryButton: { minHeight: 48, justifyContent: "center", padding: 12, borderRadius: 12, backgroundColor: "#9333ea" },
  primaryText: { color: "#ffffff", fontWeight: "800", textAlign: "center" },
  secondaryButton: { minHeight: 44, justifyContent: "center", padding: 12, borderRadius: 12, backgroundColor: "#222b3b" },
  secondaryText: { color: "#67e8f9", fontWeight: "700", textAlign: "center" },
  disabled: { opacity: 0.5 },
  note: { borderTopWidth: 1, borderTopColor: "#334155", paddingTop: 12, color: "#94a3b8", fontSize: 12, lineHeight: 18 }
});
