import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  View
} from "react-native";
import { router } from "expo-router";

import {
  userGetItem,
  userSetItem
} from "../../src/services/auth/userStorage";
import { addUserBroker } from "../../src/features/brokers/api/userBrokerApi";

export default function ConnectBroker() {
  const [status, setStatus] = useState("Connecting broker profile...");

  useEffect(() => {
    connect();
  }, []);

  async function connect() {
    try {
      /*
       * Registration is handled by Broker Profile.
       * Never infer cloud registration from a local profile.
       */
      setStatus("Opening broker registration...");

      router.replace("/broker-profile");
    } catch (error) {
      Alert.alert(
        "Broker Registration",
        error.message
      );
    }
  }

  return (
    <View style={styles.screen}>
      <ActivityIndicator size="large" color="#67e8f9" />
      <Text style={styles.text}>{status}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#020617",
    justifyContent: "center",
    alignItems: "center",
    padding: 24
  },
  text: {
    color: "#cbd5e1",
    marginTop: 16,
    fontWeight: "800"
  }
});