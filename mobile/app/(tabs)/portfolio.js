import React from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View
} from "react-native";
import { router } from "expo-router";
import { clearRealGrant } from
  "../../src/features/auth/realGrantSession.uat01j3";

export default function PortfolioEntry() {
  return (
    <View style={styles.screen}>
      <Text style={styles.eyebrow}>
        GATECEP REAL PORTFOLIO
      </Text>

      <Text style={styles.title}>
        Secure Portfolio Access
      </Text>

      <Text style={styles.body}>
        Your REAL investment portfolio is separate
        from Practice.
      </Text>

      <Text style={styles.body}>
        REAL access requires an active subscription,
        password reauthentication and authorization
        for your REAL investor session.
      </Text>

      <Text style={styles.notice}>
        REAL entry requires password reauthentication.
        REAL portfolio data remains unavailable
        until your REAL session is authorized.
      </Text>

      <Pressable
          accessibilityRole="button"
          accessibilityLabel="Enter REAL Portfolio"
          style={[styles.button, { marginBottom: 12 }]}
          onPress={() => router.push("/real-password-reauth")}
        >
          <Text style={styles.buttonText}>
            Enter REAL Portfolio
          </Text>
        </Pressable>

        {__DEV__ ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Inspect REAL navigation locally"
          style={[styles.button, { marginBottom: 12 }]}
          onPress={() =>
            router.push("/real-navigation-preview")
          }
        >
          <Text style={styles.buttonText}>
            Inspect REAL Navigation (Local)
          </Text>
        </Pressable>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Return to Practice"
        style={styles.button}
        onPress={() => {
          clearRealGrant();
          router.replace("/(tabs)/dashboard");
        }}
      >
        <Text style={styles.buttonText}>
          Return to Practice
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#020617",
    padding: 24,
    justifyContent: "center"
  },
  eyebrow: {
    color: "#67e8f9",
    fontSize: 12,
    fontWeight: "800",
    marginBottom: 12
  },
  title: {
    color: "#f8fafc",
    fontSize: 27,
    fontWeight: "800",
    marginBottom: 16
  },
  body: {
    color: "#cbd5e1",
    fontSize: 15,
    lineHeight: 23,
    marginBottom: 14
  },
  notice: {
    color: "#fbbf24",
    fontSize: 14,
    marginTop: 12,
    marginBottom: 24
  },
  button: {
    backgroundColor: "#0891b2",
    padding: 16,
    borderRadius: 12,
    alignItems: "center"
  },
  buttonText: {
    color: "#ffffff",
    fontWeight: "800"
  }
});
