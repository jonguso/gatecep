import React, { useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { startRegistrationVerification, requestRegistrationOtp, verifyRegistrationOtp } from "../src/features/auth/api/authApi";

// Verification credentials and token are held only in component memory, never in URL or persistent storage.
export default function VerifyRegistrationScreen() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState(null);
  const [emailChallenge, setEmailChallenge] = useState(null);
  const [smsChallenge, setSmsChallenge] = useState(null);
  const [emailCode, setEmailCode] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [emailDone, setEmailDone] = useState(false);
  const [smsDone, setSmsDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const errorMessage = error => error?.message || "Verification could not be completed. Please try again.";

  async function run(work) {
    if (busy) return;
    setBusy(true);
    try { await work(); }
    catch (error) { Alert.alert("Verification", errorMessage(error)); }
    finally { setBusy(false); }
  }
  function resetSession() {
    setToken(null); setEmailChallenge(null); setSmsChallenge(null);
    setEmailCode(""); setSmsCode(""); setEmailDone(false); setSmsDone(false); setComplete(false);
  }
  async function begin() {
    await run(async () => {
      resetSession();
      const result = await startRegistrationVerification({ username: username.trim().toLowerCase(), password });
      if (!result.verificationToken) throw new Error("Verification session was not issued.");
      setToken(result.verificationToken);
      setPassword("");
    });
  }
  async function request(channel) {
    await run(async () => {
      const result = await requestRegistrationOtp({ verificationToken: token, channel });
      if (result.alreadyVerified) {
        setEmailDone(result.emailVerified === true);
        setSmsDone(result.phoneVerified === true);
        if (result.complete === true) {
          setComplete(true);
          setToken(null);
          setEmailChallenge(null);
          setSmsChallenge(null);
        }
        return;
      }
      if (!result.challengeId) throw new Error("OTP challenge was not issued.");
      if (channel === "EMAIL") { setEmailChallenge(result.challengeId); setEmailCode(""); }
      else { setSmsChallenge(result.challengeId); setSmsCode(""); }
      Alert.alert("Code requested", `Check your registered ${channel === "EMAIL" ? "email" : "phone"} for the six-digit code.`);
    });
  }
  async function confirm(channel) {
    await run(async () => {
      const result = await verifyRegistrationOtp({
        verificationToken: token, channel,
        challengeId: channel === "EMAIL" ? emailChallenge : smsChallenge,
        code: channel === "EMAIL" ? emailCode : smsCode
      });
      if (result.alreadyVerified) {
        setEmailDone(result.emailVerified === true);
        setSmsDone(result.phoneVerified === true);
        if (result.complete === true) {
          setComplete(true);
          setToken(null);
          setEmailChallenge(null);
          setSmsChallenge(null);
        }
        return;
      }
      setEmailDone(result.emailVerified === true);
      setSmsDone(result.phoneVerified === true);
      if (result.complete) {
        setComplete(true); setToken(null); setEmailChallenge(null); setSmsChallenge(null);
        Alert.alert("Registration verified", "Both channels verified. Sign in to Practice.");
      }
    });
  }
  function Action({ label, onPress, disabled }) {
    return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled || busy} style={[styles.button, (disabled || busy) && styles.disabled]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
  }
  return <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Verify your registration</Text>
        <Text style={styles.subtitle}>Email and phone verification are required once, before your first Practice login.</Text>
        {!token && !complete && <View style={styles.card}>
          <Text style={styles.label}>Username</Text>
          <TextInput accessibilityLabel="Verification username" autoCapitalize="none" autoCorrect={false} value={username} onChangeText={setUsername} style={styles.input} placeholder="Username" placeholderTextColor="#94a3b8" />
          <Text style={styles.label}>Password</Text>
          <TextInput accessibilityLabel="Verification password" secureTextEntry value={password} onChangeText={setPassword} style={styles.input} placeholder="Password" placeholderTextColor="#94a3b8" />
          <Action label="Start verification" onPress={begin} disabled={!username.trim() || !password} />
        </View>}
        {token && !complete && <View style={styles.card}>
          <Text style={styles.label}>Email {emailDone ? "✓ Verified" : "— Not yet verified"}</Text>
          {!emailDone && <Action label={emailChallenge ? "Resend email code" : "Send email code"} onPress={() => request("EMAIL")} />}
          {emailChallenge && !emailDone && <>
            <TextInput accessibilityLabel="Email verification code" keyboardType="number-pad" maxLength={6} value={emailCode} onChangeText={setEmailCode} style={styles.input} placeholder="Six-digit email code" placeholderTextColor="#94a3b8" />
            <Action label="Verify email" onPress={() => confirm("EMAIL")} disabled={!/^\d{6}$/.test(emailCode)} />
          </>}
          <Text style={styles.label}>Phone {smsDone ? "✓ Verified" : "— Not yet verified"}</Text>
          {!smsDone && <Action label={smsChallenge ? "Resend SMS code" : "Send SMS code"} onPress={() => request("SMS")} />}
          {smsChallenge && !smsDone && <>
            <TextInput accessibilityLabel="SMS verification code" keyboardType="number-pad" maxLength={6} value={smsCode} onChangeText={setSmsCode} style={styles.input} placeholder="Six-digit SMS code" placeholderTextColor="#94a3b8" />
            <Action label="Verify phone" onPress={() => confirm("SMS")} disabled={!/^\d{6}$/.test(smsCode)} />
          </>}
          <Action label="Restart verification session" onPress={resetSession} />
        </View>}
        {complete && <Text style={styles.subtitle}>Verification complete. You may now sign in to Practice.</Text>}
        {!complete && <Text style={styles.subtitle}>
          Complete both email and phone verification before signing in.
        </Text>}
        {complete && <Action label="Go to sign in" onPress={() => router.replace("/login")} />}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#020617" }, flex: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 22, paddingVertical: 28, maxWidth: 520, width: "100%", alignSelf: "center", justifyContent: "center" },
  title: { color: "#f8fafc", fontSize: 28, fontWeight: "900" },
  subtitle: { color: "#94a3b8", lineHeight: 22, marginVertical: 15 },
  card: { padding: 17, borderRadius: 18, backgroundColor: "#0f172a", borderColor: "#334155", borderWidth: 1 },
  label: { color: "#cbd5e1", fontWeight: "800", marginTop: 15, marginBottom: 8 },
  input: { minHeight: 50, color: "#f8fafc", borderColor: "#475569", borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, marginBottom: 8 },
  button: { backgroundColor: "#08A9E6", padding: 16, borderRadius: 12, alignItems: "center", marginTop: 12 },
  buttonText: { color: "white", fontWeight: "800" }, disabled: { opacity: 0.45 }
});
