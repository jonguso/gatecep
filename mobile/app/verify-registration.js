import React, { useEffect, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { useAuth } from "../src/features/auth/hooks/useAuth";
import { getCurrentUser } from "../src/features/auth/api/authApi";
import { startRegistrationVerification, requestRegistrationOtp, verifyRegistrationOtp } from "../src/features/auth/api/authApi";

// Verification credentials and token are held only in component memory, never in URL or persistent storage.
export default function VerifyRegistrationScreen() {
  const { user, accessToken } = useAuth();

  const ownerKey = JSON.stringify([
    user?.id || null,
    accessToken || null
  ]);

  return (
    <AccountVerification
      key={ownerKey}
      user={user}
      accessToken={accessToken}
    />
  );
}

function AccountVerification({ user, accessToken }) {
  const [account, setAccount] = useState(null);
  const [accountStatus, setAccountStatus] = useState("loading");
  const mounted = useRef(true);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    mounted.current = true;

    async function loadAccount() {
      try {
        if (!accessToken || !user?.id) {
          throw new Error("Sign in before verifying your contacts.");
        }

        const identity = await getCurrentUser(accessToken);

        if (
          identity?.id !== user.id ||
          identity?.role !== "USER" ||
          identity?.status !== "ACTIVE" ||
          !identity?.username
        ) {
          throw new Error("Account verification is unavailable.");
        }

        if (active) {
          setAccount(identity);
          setAccountStatus("ready");
        }
      } catch {
        if (active) {
          setAccount(null);
          setAccountStatus("unavailable");
        }
      }
    }

    loadAccount();

    return () => {
      active = false;
      mounted.current = false;
    };
  }, [user?.id, accessToken]);

  const username = account?.username || "";
  const [password, setPassword] = useState("");
  const [token, setToken] = useState(null);
  const [emailChallenge, setEmailChallenge] = useState(null);
  const [smsChallenge, setSmsChallenge] = useState(null);
  const [emailCode, setEmailCode] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [emailDone, setEmailDone] = useState(false);
  const [smsDone, setSmsDone] = useState(false);
  const [smsConsent, setSmsConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const errorMessage = error => error?.message || "Verification could not be completed. Please try again.";

  async function run(work) {
    if (inFlight.current || accountStatus !== "ready") return;

    inFlight.current = true;
    setBusy(true);

    try {
      await work();
    } catch (error) {
      if (mounted.current) {
        Alert.alert("Verification", errorMessage(error));
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function resetSession() {
    setSmsConsent(false);
    setToken(null); setEmailChallenge(null); setSmsChallenge(null);
    setEmailCode(""); setSmsCode(""); setEmailDone(false); setSmsDone(false); setComplete(false);
  }
  async function begin() {
    await run(async () => {
      resetSession();

      const identity = await getCurrentUser(accessToken);

      if (
        !mounted.current ||
        identity?.id !== user?.id ||
        identity?.username !== username ||
        identity?.role !== "USER" ||
        identity?.status !== "ACTIVE"
      ) {
        throw new Error("Account identity could not be confirmed.");
      }

      const result = await startRegistrationVerification({
        username: identity.username,
        password,
        accessToken
      });

      if (!mounted.current) return;
      if (!result.verificationToken) throw new Error("Verification session was not issued.");
      setEmailDone(Boolean(identity.emailVerifiedAt));
      setSmsDone(Boolean(identity.phoneVerifiedAt));
      setToken(result.verificationToken);
      setPassword("");
    });
  }
  async function request(channel) {
    if (channel === "SMS" && smsConsent !== true) return;
    await run(async () => {
      if (channel === "SMS") setSmsConsent(false);
      const result = await requestRegistrationOtp({ verificationToken: token, channel, smsConsent });
      if (!mounted.current) return;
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
      if (!mounted.current) return;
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
        Alert.alert("Contacts verified", "Both channels are verified. Return to My Profile.");
      }
    });
  }
  async function openLegal(url) {
    try { await Linking.openURL(url); }
    catch { Alert.alert("GateCEP", "Unable to open the information page."); }
  }
  function Action({ label, onPress, disabled }) {
    return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled || busy} style={[styles.button, (disabled || busy) && styles.disabled]}><Text style={styles.buttonText}>{label}</Text></Pressable>;
  }
  return <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Verify your contacts</Text>
        <Text style={styles.subtitle}>Verify your registered email and phone before accessing REAL. Practice remains available.</Text>
        {accountStatus === "loading" && <Text style={styles.subtitle}>Loading account...</Text>}
        {accountStatus === "unavailable" && <Text style={styles.subtitle}>Account unavailable. Return to My Profile or sign in again.</Text>}
        {accountStatus === "ready" && !token && !complete && <View style={styles.card}>
          <Text style={styles.label}>Username</Text>
          <Text style={styles.label}>{username}</Text>
          <Text style={styles.label}>Password</Text>
          <TextInput accessibilityLabel="Verification password" secureTextEntry value={password} onChangeText={setPassword} style={styles.input} placeholder="Password" placeholderTextColor="#94a3b8" />
          <Action label="Start verification" onPress={begin} disabled={!username.trim() || !password} />
        </View>}
        {accountStatus === "ready" && token && !complete && <View style={styles.card}>
          <Text style={styles.label}>Email {emailDone ? "✓ Verified" : "— Not yet verified"}</Text>
          {!emailDone && <Action label={emailChallenge ? "Resend email code" : "Send email code"} onPress={() => request("EMAIL")} />}
          {emailChallenge && !emailDone && <>
            <TextInput accessibilityLabel="Email verification code" keyboardType="number-pad" maxLength={6} value={emailCode} onChangeText={setEmailCode} style={styles.input} placeholder="Six-digit email code" placeholderTextColor="#94a3b8" />
            <Action label="Verify email" onPress={() => confirm("EMAIL")} disabled={!/^\d{6}$/.test(emailCode)} />
          </>}
          <Text style={styles.label}>Phone {smsDone ? "✓ Verified" : "— Not yet verified"}</Text>
          {!smsDone && <>
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: smsConsent, disabled: busy }} disabled={busy} onPress={() => setSmsConsent(value => !value)} style={styles.consentRow}>
              <View style={[styles.consentBox, smsConsent && styles.consentChecked]}><Text style={styles.consentMark}>{smsConsent ? "✓" : ""}</Text></View>
              <Text style={styles.consentText}>I agree to receive GateCEP SMS messages containing one-time account verification codes at my registered phone number.</Text>
            </Pressable>
            <Text style={styles.consentDisclosure}>Message frequency varies with verification requests. Message and data rates may apply. Reply STOP to opt out, START to resume, or HELP for assistance. For assistance, contact support@nse.gatecep.com. SMS verification is optional for Practice and required for REAL access.</Text>
            <View style={styles.legalRow}>
              <Pressable accessibilityRole="link" onPress={() => openLegal("https://nse.gatecep.com/privacy-policy/")}><Text style={styles.legalLink}>Privacy Policy</Text></Pressable>
              <Pressable accessibilityRole="link" onPress={() => openLegal("https://nse.gatecep.com/terms-and-conditions/")}><Text style={styles.legalLink}>Terms &amp; Conditions</Text></Pressable>
            </View>
            <Action label={smsChallenge ? "Resend SMS code" : "Send SMS code"} onPress={() => request("SMS")} disabled={!smsConsent} />
          </>}
          {smsChallenge && !smsDone && <>
            <TextInput accessibilityLabel="SMS verification code" keyboardType="number-pad" maxLength={6} value={smsCode} onChangeText={setSmsCode} style={styles.input} placeholder="Six-digit SMS code" placeholderTextColor="#94a3b8" />
            <Action label="Verify phone" onPress={() => confirm("SMS")} disabled={!/^\d{6}$/.test(smsCode)} />
          </>}
          <Action label="Restart verification session" onPress={resetSession} />
        </View>}
        {complete && <Text style={styles.subtitle}>Verification complete. Return to My Profile to refresh your account status.</Text>}
        {!complete && <Text style={styles.subtitle}>
          You may complete verification later. Both contacts must be verified before accessing REAL.
        </Text>}
        <Action
          label={complete ? "Return to My Profile" : "Verify later"}
          onPress={() => router.replace(user?.id ? "/my-profile" : "/login")}
        />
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
  consentRow: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 10 },
  consentBox: { width: 24, height: 24, borderWidth: 1, borderColor: "#94a3b8", borderRadius: 4, alignItems: "center", justifyContent: "center" },
  consentChecked: { backgroundColor: "#08A9E6", borderColor: "#08A9E6" },
  consentMark: { color: "#020617", fontWeight: "900" },
  consentText: { flex: 1, color: "#f8fafc", lineHeight: 21 },
  consentDisclosure: { color: "#cbd5e1", lineHeight: 20, marginBottom: 10 },
  legalRow: { flexDirection: "row", flexWrap: "wrap", gap: 16 },
  legalLink: { color: "#38bdf8", textDecorationLine: "underline", paddingVertical: 6 },
  buttonText: { color: "white", fontWeight: "800" }, disabled: { opacity: 0.45 }
});
