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

  async function submit() {
    if (busy || !password) return;

    setBusy(true);
    setError("");
    clearRealGrant();

    try {
      const accessToken = await getStoredAccessToken();

      if (!accessToken) {
        throw new Error("Session expired. Please sign in again.");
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
          subscription authorization and password reauthentication are completed.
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
