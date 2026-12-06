import React from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";
import { router } from "expo-router";

export default function RealNavigationPreview() {
  if (!__DEV__) {
    router.replace("/(tabs)/portfolio");
    return null;
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
    >
      <Text style={styles.eyebrow}>
        GATECEP — LOCAL NAVIGATION CHECK
      </Text>

      <Text style={styles.title}>
        REAL Portfolio Navigation
      </Text>

      <Text style={styles.body}>
        The REAL entry route is reachable from
        the existing Portfolio tab.
      </Text>

      <View style={styles.panel}>
        <Text style={styles.heading}>
          Navigation checkpoint
        </Text>

        <Text style={styles.body}>
          This is not an authenticated REAL session.
          No REAL holdings, cash, broker accounts,
          or transaction history have been loaded.
        </Text>

        <Text style={styles.body}>
          Backend REAL access holds remain active.
          Subscription authorization and MFA must
          be connected before REAL portfolio data
          becomes accessible.
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Inspect guarded REAL dashboard"
        style={[styles.button, { marginBottom: 12 }]}
        onPress={() => router.push("/real-password-reauth")}
      >
        <Text style={styles.buttonText}>
          Inspect Guarded REAL Dashboard
        </Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Return to Practice dashboard"
        style={styles.button}
        onPress={() =>
          router.replace("/(tabs)/dashboard")
        }
      >
        <Text style={styles.buttonText}>
          Return to Practice
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#020617"
  },
  content: {
    flexGrow: 1,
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
    fontSize: 26,
    fontWeight: "800",
    marginBottom: 16
  },
  body: {
    color: "#cbd5e1",
    fontSize: 15,
    lineHeight: 24,
    marginBottom: 16
  },
  panel: {
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 14,
    padding: 18,
    marginBottom: 24
  },
  heading: {
    color: "#f8fafc",
    fontSize: 18,
    fontWeight: "800",
    marginBottom: 12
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
