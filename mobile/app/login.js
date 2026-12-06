import React, { useState } from "react";
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";

import { useAuth } from "../src/features/auth/hooks/useAuth";

export default function LoginScreen() {
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);

  const canSubmit = username.trim().length > 0 && password.length > 0 && !loading;

  async function handleLogin() {
    if (!canSubmit) return;

    try {
      setLoading(true);
      await login({ username: username.trim().toLowerCase(), password });
      router.replace("/");
    } catch (error) {
      if (error?.code === "REGISTRATION_VERIFICATION_REQUIRED") {
        Alert.alert("Verification required", "Verify both your email and phone before signing in.", [
          { text: "Later", style: "cancel" },
          { text: "Verify now", onPress: () => router.push("/verify-registration") }
        ]);
      } else {
        Alert.alert("Login Failed", error?.message || "Unable to login");
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.brandMark}>
            <Image
              source={require("../assets/gatecep-brand-master.png")}
              style={styles.brandLogo}
              resizeMode="contain"
              accessibilityLabel="GateCEP logo"
            />
          </View>
          <Text style={styles.eyebrow}>GATECEP 5.0</Text>
          <Text style={styles.title}>Welcome back</Text>
          <Text style={styles.subtitle}>Sign in to Practice. REAL access requires a separate secure verification.</Text>

          <View style={styles.formCard}>
            <Text style={styles.label}>Username</Text>
            <TextInput
              accessibilityLabel="Username"
              placeholder="Enter your username"
              placeholderTextColor="#64748b"
              selectionColor="#08A9E6"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              textContentType="username"
              keyboardType="default"
              returnKeyType="next"
              value={username}
              onChangeText={setUsername}
              style={styles.input}
            />

            <Text style={styles.label}>Password</Text>
            <View style={styles.passwordRow}>
              <TextInput
                accessibilityLabel="Password"
                placeholder="Enter your password"
                placeholderTextColor="#64748b"
                selectionColor="#08A9E6"
                secureTextEntry={!passwordVisible}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="current-password"
                textContentType="password"
                returnKeyType="done"
                value={password}
                onChangeText={setPassword}
                onSubmitEditing={handleLogin}
                style={styles.passwordInput}
              />
              <Pressable accessibilityRole="button" accessibilityLabel={passwordVisible ? "Hide password" : "Show password"} style={styles.showButton} onPress={() => setPasswordVisible((value) => !value)}>
                <Text style={styles.showText}>{passwordVisible ? "Hide" : "Show"}</Text>
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              style={[styles.primary, !canSubmit && styles.disabled]}
              onPress={handleLogin}
              disabled={!canSubmit}
            >
              <Text style={styles.primaryText}>{loading ? "Signing in…" : "Sign In"}</Text>
            </Pressable>
          </View>

          <Pressable style={styles.secondary} onPress={() => router.push("/verify-registration")}>
            <Text style={styles.secondaryText}>Already registered? Complete email and phone verification</Text>
          </Pressable>
          <Pressable style={styles.secondary} onPress={() => router.push("/register")}>
            <Text style={styles.secondaryText}>New to GateCEP? <Text style={styles.secondaryStrong}>Create an account</Text></Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// PC-030M20AV3AQ — Final Responsive UAT Closure: login already uses centered maxWidth 520 responsive form
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#020617" },
  flex: { flex: 1 },
  content: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 22, paddingVertical: 28, width: "100%", maxWidth: 520, alignSelf: "center" },
  brandMark: { width: 104, height: 104, borderRadius: 24, backgroundColor: "#071426", borderColor: "#075985", borderWidth: 1, alignItems: "center", justifyContent: "center", marginBottom: 18, overflow: "hidden" },
  brandLogo: { width: 94, height: 94 },
  eyebrow: { color: "#38bdf8", fontSize: 11, fontWeight: "900", letterSpacing: 1.2 },
  title: { color: "#f8fafc", fontSize: 31, fontWeight: "900", marginTop: 7 },
  subtitle: { color: "#94a3b8", fontSize: 14, lineHeight: 21, marginTop: 8, marginBottom: 22 },
  formCard: { backgroundColor: "#0f172a", borderColor: "#334155", borderWidth: 1, borderRadius: 20, padding: 17 },
  label: { color: "#cbd5e1", fontSize: 12, fontWeight: "800", marginBottom: 7, marginTop: 3 },
  input: { minHeight: 52, backgroundColor: "#020617", borderColor: "#475569", borderWidth: 1, color: "#f8fafc", fontSize: 16, paddingHorizontal: 14, borderRadius: 14, marginBottom: 15 },
  passwordRow: { minHeight: 52, backgroundColor: "#020617", borderColor: "#475569", borderWidth: 1, borderRadius: 14, flexDirection: "row", alignItems: "center" },
  passwordInput: { flex: 1, color: "#f8fafc", fontSize: 16, paddingHorizontal: 14, paddingVertical: 13 },
  showButton: { minWidth: 60, minHeight: 50, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  showText: { color: "#67e8f9", fontWeight: "900", fontSize: 12 },
  primary: { backgroundColor: "#08A9E6", minHeight: 52, borderRadius: 15, alignItems: "center", justifyContent: "center", marginTop: 20 },
  disabled: { opacity: 0.45 },
  primaryText: { color: "white", fontSize: 15, fontWeight: "900" },
  secondary: { minHeight: 50, alignItems: "center", justifyContent: "center", marginTop: 13, paddingHorizontal: 10 },
  secondaryText: { color: "#94a3b8", textAlign: "center" },
  secondaryStrong: { color: "#67e8f9", fontWeight: "900" }
});
