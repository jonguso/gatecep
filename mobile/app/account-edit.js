import React, {
  useEffect,
  useRef,
  useState
} from "react";

import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";

import { router } from "expo-router";

import {
  parsePhoneNumberFromString
} from "libphonenumber-js/max";

import {
  MobileHeader,
  MobileScreen,
  StatusBanner
} from "../src/components/mobile/MobileUI";

import {
  useAuth
} from "../src/features/auth/hooks/useAuth";

import {
  getCurrentUser
} from "../src/features/auth/api/authApi";

import {
  updateAccountContacts
} from "../src/features/auth/api/accountContactApi";

import {
  clearRealGrant
} from "../src/features/auth/realGrantSession.uat01j3";

import {
  clearProductMode
} from "../src/features/auth/realProductModeSession.uat01k1";

const ERRORS = {
  INVALID_EMAIL:
    "Enter a valid email address.",

  INVALID_PHONE_NUMBER:
    "Enter a valid international phone number.",

  PASSWORD_REQUIRED:
    "Enter your current password.",

  PASSWORD_INVALID:
    "Your current password is incorrect.",

  PASSWORD_REAUTH_LOCKED:
    "Too many incorrect password attempts. Try again later.",

  CONTACT_ALREADY_REGISTERED:
    "The email address or phone number is already registered.",

  CONTACT_UPDATE_UNAUTHORIZED:
    "Your session is no longer authorized. Please sign in again.",

  CONTACT_EDIT_DISABLED:
    "Account editing is temporarily unavailable.",

  CONTACT_UPDATE_UNAVAILABLE:
    "Unable to confirm the account update. Reopen My Profile before trying again."
};

export default function AccountEdit() {
  const { user, accessToken } = useAuth();

  return (
    <AccountEditor
      key={JSON.stringify([
        user?.id || null,
        accessToken || null
      ])}
      userId={user?.id}
      accessToken={accessToken}
    />
  );
}

function AccountEditor({ userId, accessToken }) {
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const mounted = useRef(true);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;

    mounted.current = true;

    async function loadAccount() {
      try {
        if (!userId || !accessToken) {
          throw new Error(
            "CONTACT_UPDATE_UNAUTHORIZED"
          );
        }

        const identity =
          await getCurrentUser(accessToken);

        if (
          identity?.id !== userId ||
          identity?.role !== "USER" ||
          identity?.status !== "ACTIVE"
        ) {
          throw new Error(
            "CONTACT_UPDATE_UNAUTHORIZED"
          );
        }

        if (active) {
          setAccount(identity);
          setEmail(identity.email || "");
          setPhone(identity.phoneNumber || "");
        }
      } catch {
        if (active) {
          setError(
            "Unable to load your registered account."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadAccount();

    return () => {
      active = false;
      mounted.current = false;
    };
  }, [userId, accessToken]);

  function returnToProfile() {
    if (inFlight.current) return;

    setPassword("");
    router.replace("/my-profile");
  }

  async function save() {
    if (
      inFlight.current ||
      !account ||
      !accessToken ||
      success
    ) {
      return;
    }

    setError("");

    const normalizedEmail =
      email.trim().toLowerCase();

    if (
      normalizedEmail.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
        normalizedEmail
      )
    ) {
      setError(ERRORS.INVALID_EMAIL);
      return;
    }

    const rawPhone = phone.trim();

    // Require an explicit international dialing code.
    // Never silently infer the investor's country.
    const parsedPhone = rawPhone.startsWith("+")
      ? parsePhoneNumberFromString(rawPhone)
      : null;

    if (
      !parsedPhone?.isValid() ||
      parsedPhone.ext
    ) {
      setError(ERRORS.INVALID_PHONE_NUMBER);
      return;
    }

    const phoneNumber = parsedPhone.number;

    if (
      normalizedEmail === account.email &&
      phoneNumber === account.phoneNumber
    ) {
      setPassword("");
      setSuccess("No registered contacts were changed.");
      return;
    }

    if (!password || password.length > 128) {
      setError(ERRORS.PASSWORD_REQUIRED);
      return;
    }

    inFlight.current = true;
    setBusy(true);

    const currentPassword = password;

    setPassword("");

    try {
      const identity =
        await getCurrentUser(accessToken);

      if (
        !mounted.current ||
        identity?.id !== userId ||
        identity?.role !== "USER" ||
        identity?.status !== "ACTIVE"
      ) {
        throw new Error(
          "CONTACT_UPDATE_UNAUTHORIZED"
        );
      }

      // Do not overwrite contacts changed since this
      // editor loaded without asking the user to reload.
      if (
        identity.email !== account.email ||
        identity.phoneNumber !== account.phoneNumber
      ) {
        throw new Error("CONTACT_EDITOR_STALE");
      }

      // Clear local REAL authorization before submitting.
      // Server-side revocation remains authoritative.
      clearRealGrant();
      clearProductMode();

      const result = await updateAccountContacts({
        accessToken,
        email: normalizedEmail,
        phoneNumber,
        password: currentPassword,
        expectedEmail: account.email ?? null,
        expectedPhoneNumber: account.phoneNumber ?? null
      });

      if (!mounted.current) return;

      setSuccess(
        result.emailChanged || result.phoneChanged
          ? "Account updated. Return to My Profile to verify your changed contacts."
          : "No registered contacts were changed."
      );
    } catch (failure) {
      if (mounted.current) {
        const code =
          failure?.code || failure?.message;

        setError(
          code === "CONTACT_EDITOR_STALE"
            ? "Your registered contacts have changed. Return to My Profile and reopen Account Edit."
            : ERRORS[code] ||
              ERRORS.CONTACT_UPDATE_UNAVAILABLE
        );
      }
    } finally {
      inFlight.current = false;

      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  const editable =
    Boolean(account) &&
    !loading &&
    !busy &&
    !success;

  return (
    <MobileScreen testID="account-edit-screen">
      <MobileHeader
        title="Account Edit"
        subtitle="Registered account information"
        onBack={returnToProfile}
      />

      {loading ? (
        <ActivityIndicator
          size="large"
          color="#a855f7"
        />
      ) : null}

      {error ? (
        <StatusBanner
          tone="info"
          title="Account update"
          message={error}
        />
      ) : null}

      {success ? (
        <StatusBanner
          tone="info"
          title="Account information"
          message={success}
        />
      ) : null}

      {account && !success ? (
        <View style={styles.form}>
          <Text style={styles.label}>Username</Text>

          <Text style={styles.readOnly}>
            {account.username}
          </Text>

          <Text style={styles.label}>
            Registered email address
          </Text>

          <TextInput
            testID="account-edit-email"
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            editable={editable}
            maxLength={254}
          />

          <Text style={styles.hint}>
            {account.emailVerifiedAt
              ? "Current registered email is verified."
              : "Current registered email is not verified."}
          </Text>

          <Text style={styles.label}>
            Registered phone number
          </Text>

          <TextInput
            testID="account-edit-phone"
            style={styles.input}
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            autoCorrect={false}
            editable={editable}
            maxLength={32}
            placeholder="+254..."
            placeholderTextColor="#64748b"
          />

          <Text style={styles.hint}>
            Include your international country dialing code.
          </Text>

          <Text style={styles.hint}>
            {account.phoneVerifiedAt
              ? "Current registered phone is verified."
              : "Current registered phone is not verified."}
          </Text>

          <Text style={styles.label}>
            Current password
          </Text>

          <TextInput
            testID="account-edit-password"
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            editable={editable}
            maxLength={128}
            placeholder="Enter current password"
            placeholderTextColor="#64748b"
          />

          <Text style={styles.notice}>
            Changing a registered contact requires fresh
            verification of that contact in My Profile.
            PRACTICE remains available. REAL access
            requires both contacts to be verified.
          </Text>

          <Pressable
            testID="account-edit-save"
            disabled={!editable}
            onPress={save}
            style={[
              styles.button,
              !editable && styles.disabled
            ]}
          >
            <Text style={styles.buttonText}>
              {busy ? "Saving..." : "Save Changes"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <Pressable
        disabled={busy}
        onPress={returnToProfile}
        style={styles.secondary}
      >
        <Text style={styles.secondaryText}>
          {success ? "Return to My Profile" : "Cancel"}
        </Text>
      </Pressable>
    </MobileScreen>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: 10,
    paddingVertical: 12
  },

  label: {
    color: "#f8fafc",
    fontSize: 14,
    fontWeight: "700",
    marginTop: 10
  },

  readOnly: {
    color: "#94a3b8",
    backgroundColor: "#1e293b",
    borderRadius: 12,
    padding: 14
  },

  input: {
    color: "#f8fafc",
    backgroundColor: "#0f172a",
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 12,
    padding: 14,
    fontSize: 16
  },

  hint: {
    color: "#94a3b8",
    fontSize: 12
  },

  notice: {
    color: "#cbd5e1",
    backgroundColor: "#1e293b",
    borderRadius: 12,
    padding: 14,
    marginTop: 12,
    lineHeight: 21
  },

  button: {
    marginTop: 12,
    backgroundColor: "#9333ea",
    borderRadius: 16,
    padding: 14,
    alignItems: "center"
  },

  buttonText: {
    color: "#ffffff",
    fontWeight: "900"
  },

  disabled: {
    opacity: 0.5
  },

  secondary: {
    padding: 16,
    alignItems: "center"
  },

  secondaryText: {
    color: "#cbd5e1",
    fontWeight: "700"
  }
});
