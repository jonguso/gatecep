import React, { useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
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
import {
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString
} from "libphonenumber-js/max";

const countryNames = new Intl.DisplayNames(
  ["en"],
  { type: "region" }
);

const COUNTRIES = getCountries()
  .map((code) => ({
    code,
    name: countryNames.of(code) || code,
    dial: getCountryCallingCode(code)
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

const DEFAULT_COUNTRY =
  COUNTRIES.find((item) => item.code === "KE");

function normalizePhone(country, input) {
  const parsed = parsePhoneNumberFromString(
    String(input || "").trim(),
    country.code
  );

  if (!parsed || !parsed.isValid()) {
    return null;
  }

  if (parsed.country !== country.code) {
    return null;
  }

  return parsed.number;
}

function Field({ label, value, onChangeText, ...props }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor="#64748b"
        selectionColor="#c084fc"
        value={value}
        onChangeText={onChangeText}
        style={styles.input}
        {...props}
      />
    </View>
  );
}

export default function RegisterScreen() {
  const { register, loginRegisteredInvestor } = useAuth();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState(DEFAULT_COUNTRY);
  const [countrySearch, setCountrySearch] = useState("");
  const [countryOpen, setCountryOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const submissionInFlight = useRef(false);

  const normalizedUsername = username.trim().toLowerCase();
  const phoneNumber = normalizePhone(country, phone);

  const canSubmit =
    firstName.trim().length > 0 &&
    lastName.trim().length > 0 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
    Boolean(phoneNumber) &&
    /^[a-z0-9_-]{3,50}$/.test(normalizedUsername) &&
    password.length >= 8 &&
    password.length <= 128 &&
    !loading;

  const filteredCountries = COUNTRIES.filter((item) => {
    const query = countrySearch.trim().toLowerCase();
    return (
      item.name.toLowerCase().includes(query) ||
      item.code.toLowerCase().includes(query) ||
      `+${item.dial}`.includes(query)
    );
  });

  async function handleRegister() {
    if (!canSubmit || submissionInFlight.current) return;

    submissionInFlight.current = true;

    try {
      setLoading(true);

      const registration = await register({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim().toLowerCase(),
        phoneNumber,
        username: normalizedUsername,
        password
      });

      try {
        await loginRegisteredInvestor(
          { username: normalizedUsername, password },
          registration?.user
        );
      } catch {
        Alert.alert(
          "Account Created",
          "Your account was created, but automatic sign-in " +
          "could not be completed. Please sign in."
        );
        router.replace("/login");
        return;
      }

      router.replace("/");
    } catch (error) {
      Alert.alert(
        "Registration Failed",
        error?.message || "Unable to register"
      );
    } finally {
      submissionInFlight.current = false;
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.eyebrow}>GATECEP 5.0</Text>
          <Text style={styles.title}>Create your account</Text>
          <Text style={styles.subtitle}>
            Set up your investor account to access
            your portfolio and Coach G.
          </Text>

          <View style={styles.formCard}>
            <Field
              label="First name"
              placeholder="First name"
              autoCapitalize="words"
              value={firstName}
              onChangeText={setFirstName}
            />
            <Field
              label="Last name"
              placeholder="Last name"
              autoCapitalize="words"
              value={lastName}
              onChangeText={setLastName}
            />
            <Field
              label="Email address"
              placeholder="name@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              value={email}
              onChangeText={setEmail}
            />

            <Text style={styles.label}>Phone number</Text>
            <View style={styles.phoneRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Select country dialing code"
                style={styles.countryButton}
                onPress={() => setCountryOpen(true)}
              >
                <Text style={styles.countryText}>
                  {country.code} +{country.dial} ▾
                </Text>
              </Pressable>
              <TextInput
                accessibilityLabel="Phone number"
                placeholder="712345678"
                placeholderTextColor="#64748b"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
                style={styles.phoneInput}
              />
            </View>

            <Field
              label="Username"
              placeholder="Choose a username"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              value={username}
              onChangeText={setUsername}
            />

            <Text style={styles.label}>Password</Text>
            <View style={styles.passwordRow}>
              <TextInput
                accessibilityLabel="Password"
                placeholder="At least 8 characters"
                placeholderTextColor="#64748b"
                secureTextEntry={!passwordVisible}
                autoCapitalize="none"
                autoComplete="new-password"
                value={password}
                onChangeText={setPassword}
                onSubmitEditing={handleRegister}
                style={styles.passwordInput}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  passwordVisible ? "Hide password" : "Show password"
                }
                style={styles.showButton}
                onPress={() => setPasswordVisible(!passwordVisible)}
              >
                <Text style={styles.showText}>
                  {passwordVisible ? "Hide" : "Show"}
                </Text>
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              style={[
                styles.primary,
                !canSubmit && styles.disabled
              ]}
              disabled={!canSubmit}
              onPress={handleRegister}
            >
              <Text style={styles.primaryText}>
                {loading ? "Creating account…" : "Create Account"}
              </Text>
            </Pressable>
          </View>

          <Pressable
            style={styles.secondary}
            onPress={() => router.replace("/login")}
          >
            <Text style={styles.secondaryText}>
              Already have an account? Sign in
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={countryOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setCountryOpen(false)}
      >
        <SafeAreaView style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              Select country dialing code
            </Text>
            <TextInput
              accessibilityLabel="Search countries"
              placeholder="Search country or dialing code"
              placeholderTextColor="#64748b"
              value={countrySearch}
              onChangeText={setCountrySearch}
              style={styles.input}
            />
            <ScrollView keyboardShouldPersistTaps="handled">
              {filteredCountries.map((item) => (
                <Pressable
                  key={item.code}
                  accessibilityRole="button"
                  style={styles.countryOption}
                  onPress={() => {
                    setCountry(item);
                    setCountryOpen(false);
                    setCountrySearch("");
                  }}
                >
                  <Text style={styles.countryText}>
                    {item.name} (+{item.dial})
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            <Pressable
              style={styles.secondary}
              onPress={() => setCountryOpen(false)}
            >
              <Text style={styles.secondaryText}>Cancel</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#020617" },
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 22,
    paddingVertical: 28,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center"
  },
  eyebrow: {
    color: "#c084fc",
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 1.2
  },
  title: {
    color: "#f8fafc",
    fontSize: 30,
    fontWeight: "900",
    marginTop: 7
  },
  subtitle: {
    color: "#94a3b8",
    lineHeight: 21,
    marginTop: 8,
    marginBottom: 22
  },
  formCard: {
    backgroundColor: "#0f172a",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 20,
    padding: 17
  },
  field: { marginBottom: 14 },
  label: {
    color: "#cbd5e1",
    fontSize: 12,
    fontWeight: "800",
    marginBottom: 7,
    marginTop: 3
  },
  input: {
    minHeight: 52,
    backgroundColor: "#020617",
    borderColor: "#475569",
    borderWidth: 1,
    color: "#f8fafc",
    fontSize: 16,
    paddingHorizontal: 14,
    borderRadius: 14
  },
  phoneRow: {
    flexDirection: "row",
    marginBottom: 15,
    gap: 8
  },
  countryButton: {
    minHeight: 52,
    backgroundColor: "#020617",
    borderColor: "#475569",
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    justifyContent: "center"
  },
  countryText: {
    color: "#f8fafc",
    fontSize: 14
  },
  phoneInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 52,
    backgroundColor: "#020617",
    borderColor: "#475569",
    borderWidth: 1,
    borderRadius: 14,
    color: "#f8fafc",
    fontSize: 16,
    paddingHorizontal: 12
  },
  passwordRow: {
    minHeight: 52,
    backgroundColor: "#020617",
    borderColor: "#475569",
    borderWidth: 1,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center"
  },
  passwordInput: {
    flex: 1,
    color: "#f8fafc",
    fontSize: 16,
    paddingHorizontal: 14,
    paddingVertical: 13
  },
  showButton: {
    minWidth: 60,
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center"
  },
  showText: {
    color: "#67e8f9",
    fontWeight: "900",
    fontSize: 12
  },
  primary: {
    backgroundColor: "#9333ea",
    minHeight: 52,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 20
  },
  disabled: { opacity: 0.45 },
  primaryText: {
    color: "white",
    fontWeight: "900"
  },
  secondary: {
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 13
  },
  secondaryText: {
    color: "#94a3b8",
    textAlign: "center"
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "#020617",
    justifyContent: "center",
    padding: 18
  },
  modalCard: {
    flex: 1,
    maxHeight: 650,
    backgroundColor: "#0f172a",
    borderRadius: 20,
    padding: 18
  },
  modalTitle: {
    color: "#f8fafc",
    fontSize: 20,
    fontWeight: "900",
    marginBottom: 15
  },
  countryOption: {
    paddingVertical: 15,
    borderBottomColor: "#334155",
    borderBottomWidth: 1
  }
});
