import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

// Natural document flow. No fixed-height detail region, nested scrolling,
// automatic navigation, or access to data beyond the owning screen.
export default function InvestorAnalyticsDisclosure({ title, summary, initiallyExpanded = false, children }) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  return (
    <View style={styles.container}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
        accessibilityLabel={title} onPress={() => setExpanded(value => !value)}
        style={styles.header}>
        <View style={styles.copy}>
          <Text style={styles.title}>{title}</Text>
          {summary ? <Text style={styles.summary}>{summary}</Text> : null}
        </View>
        <Text style={styles.indicator}>{expanded ? "−" : "+"}</Text>
      </Pressable>
      {expanded ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
}
const styles = StyleSheet.create({
  container: { borderWidth: 1, borderColor: "#334155", backgroundColor: "#101827",
    borderRadius: 15, marginTop: 12, overflow: "hidden" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    gap: 12, padding: 15, minHeight: 48 },
  copy: { flex: 1, minWidth: 0 },
  title: { color: "#e2e8f0", fontWeight: "800", fontSize: 15 },
  summary: { color: "#94a3b8", marginTop: 4, lineHeight: 18, fontSize: 12 },
  indicator: { color: "#67e8f9", fontSize: 22, fontWeight: "800" },
  body: { padding: 12, borderTopWidth: 1, borderTopColor: "#334155" }
});
