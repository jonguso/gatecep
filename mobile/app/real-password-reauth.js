import React, { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View
} from "react-native";
import { router } from "expo-router";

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

export default function RealPasswordReauthScreen() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [verificationRequired, setVerificationRequired] =
    useState(false);

  async function submit() {
    if (busy || !password) return;

    setBusy(true);
    setError("");
    setVerificationRequired(false);
    clearRealGrant();

    try {
      const accessToken = await getStoredAccessToken();

      if (!accessToken) {
        throw new Error("Session expired. Please sign in again.");
      }

      // Read authoritative contact status for user guidance.
      // Backend REAL authorization remains mandatory.
      const identity = await getCurrentUser(accessToken);

      if (
        !identity?.id ||
        identity.role !== "USER" ||
        identity.status !== "ACTIVE" ||
        (await getStoredAccessToken()) !== accessToken
      ) {
        throw new Error(
          "Session expired. Please sign in again."
        );
      }

      if (
        !identity.emailVerifiedAt ||
        !identity.phoneVerifiedAt
      ) {
        setVerificationRequired(true);
        throw new Error(
          "Verify your registered email and phone in My Profile before accessing REAL. You can continue using PRACTICE."
        );
      }

      const result = await verifyRealEntryPassword({
        accessToken,
        password
      });

      if (
        result.code !== "PASSWORD_CHECKPOINT_VERIFIED" ||
        result.realAccessGranted !== false
      ) {
        throw new Error("Unexpected authorization response");
      }

      setPassword("");

      const grant = await authorizeRealEntry({
        accessToken
      });

      const currentToken = await getStoredAccessToken();

      if (currentToken !== accessToken) {
        throw new Error("Authenticated session changed");
      }

      saveRealGrant({ grant, accessToken });
      selectProductMode("REAL", accessToken);
      router.replace("/(tabs)/dashboard");
    } catch (failure) {
      clearRealGrant();
      setPassword("");
      setError(
        failure?.message || "Password verification unavailable"
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView
      contentContainerStyle={{
        flexGrow: 1,
        padding: 24,
        justifyContent: "center",
        backgroundColor: "#ffffff"
      }}
    >
      <View style={{ gap: 16 }}>
        <Text
          style={{
            fontSize: 26,
            fontWeight: "700"
          }}
        >
          Secure REAL Access
        </Text>

        <Text>
          Confirm your account password to continue.
        </Text>

        <Text>
          REAL portfolio access remains locked until
          your registered email and phone are verified,
          subscription authorization is active,
          and password reauthentication is completed.
        </Text>

        <TextInput
          accessibilityLabel="Account password"
          placeholder="Account password"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          value={password}
          onChangeText={setPassword}
          editable={!busy}
          onSubmitEditing={submit}
          style={{
            borderWidth: 1,
            borderColor: "#999999",
            borderRadius: 8,
            padding: 14
          }}
        />

        {error ? (
          <Text accessibilityRole="alert" style={{ color: "#b42318" }}>
            {error}
          </Text>
        ) : null}

        {verificationRequired ? (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => {
              clearRealGrant();
              selectProductMode("PRACTICE");
              setPassword("");
              router.replace("/my-profile");
            }}
            style={{
              padding: 15,
              borderRadius: 8,
              backgroundColor: "#183d72"
            }}
          >
            <Text style={{
              color: "#ffffff",
              textAlign: "center",
              fontWeight: "700"
            }}>
              Open My Profile to Verify Contacts
            </Text>
          </Pressable>
        ) : null}

        <Pressable
          onPress={submit}
          disabled={busy || !password}
          accessibilityRole="button"
          style={{
            padding: 15,
            borderRadius: 8,
            backgroundColor: "#183d72",
            opacity: busy || !password ? 0.5 : 1
          }}
        >
          {busy ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text
              style={{
                color: "#ffffff",
                textAlign: "center",
                fontWeight: "700"
              }}
            >
              Verify Password
            </Text>
          )}
        </Pressable>

        <Pressable
          onPress={() => {
            clearRealGrant();
            selectProductMode("PRACTICE");
            setPassword("");
            router.replace("/(tabs)/dashboard");
          }}
          disabled={busy}
          accessibilityRole="button"
        >
          <Text style={{ textAlign: "center" }}>
            Cancel and Return to Practice
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
