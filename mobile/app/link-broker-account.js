import React, { useEffect } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";

/*
 * POSTPROD-MOBILE-008A-R6
 *
 * Compatibility route only.
 * Real broker registration is server-first through /broker-profile.
 * This screen must never create a local broker account.
 */
export default function LinkBrokerAccount() {
  useEffect(() => {
    router.replace("/broker-profile");
  }, []);

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color="#67e8f9" />
      <Text style={styles.message}>
        Opening secure broker registration...
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#020617",
    alignItems: "center",
    justifyContent: "center",
    padding: 24
  },
  message: {
    color: "#cbd5e1",
    marginTop: 16,
    textAlign: "center"
  }
});
