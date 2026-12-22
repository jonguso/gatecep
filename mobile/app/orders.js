import { persistentPracticeOmsEnabled } from "../src/services/trade/practiceOmsFrontendAdapter";
import React, { useCallback, useMemo, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { router, useFocusEffect } from "expo-router";

import ActiveUserBanner from "../src/components/ActiveUserBanner";
import {
  ContainedPanel,
  ResponsiveScreen,
  ResponsiveWorkingRegion
} from "../src/components/mobile/MobileUI";
import {
  cancelExecutionOrder,
  loadBasketExecution,
  markExecutionOrderFilled,
  routeExecutionOrderByMode,
  updateExecutionOrder
} from "../src/trade/basketExecutionStore";
import { ORDER_STATUS, isClosedOrder } from "../src/trade/orderLifecycle";
import { buildExecutionStatusReadModel } from "../src/services/trade/realExecutionStatusReadModel";

const TABS = ["Review", "Queued", "Routed", "Closed"];

export default function Orders() {
  const [execution, setExecution] = useState(null);
  const [tab, setTab] = useState("Queued");
  const [query, setQuery] = useState("");

  useFocusEffect(
    useCallback(() => {
      load();
    }, [])
  );

  async function load() {
    const saved = await loadBasketExecution();

    /*
     * PC-031B4M7C5D7F5J2C1:
     *
     * This screen is an OMS observer, not an execution
     * creation authority.
     *
     * An empty activeBasketExecution slot must remain empty.
     * In particular, do not recreate OMS REVIEW orders from
     * a previously persisted activeTradeBasket merely because
     * this screen is opened, focused, refreshed, or revisited.
     *
     * Fresh execution creation belongs to an explicit investor
     * workflow such as Coach G / Trade basket confirmation.
     */
    setExecution(saved);
  }

  const orders = execution?.orders || [];

  function statusViewFor(order) {
    return buildExecutionStatusReadModel(order, execution);
  }

  const visibleOrders = useMemo(() => {
    const search = query.trim().toLowerCase();

    return orders
      .filter((order) => {
        const statusView = statusViewFor(order);

        if (tab === "Review") {
          return [
            ORDER_STATUS.DRAFT,
            ORDER_STATUS.REVIEW,
            ORDER_STATUS.PENDING
          ].includes(statusView.rawStatus);
        }

        if (tab === "Queued") {
          return [
            "QUEUED",
            "ROUTING_FAILED"
          ].includes(statusView.phase);
        }

        if (tab === "Routed") {
          return [
            "BROKER_SELECTED",
            "ROUTED",
            "BROKER_RECEIVED",
            "PARTIAL_FILL",
            "RECONCILIATION_REQUIRED"
          ].includes(statusView.phase);
        }

        if (tab === "Closed") {
          return isClosedOrder(statusView.rawStatus);
        }

        return true;
      })
      .filter((order) => {
        if (!search) return true;

        const statusView = statusViewFor(order);

        return (
          String(order.symbol || "").toLowerCase().includes(search) ||
          String(order.name || "").toLowerCase().includes(search) ||
          String(order.brokerName || "").toLowerCase().includes(search) ||
          String(statusView.label || "").toLowerCase().includes(search) ||
          String(statusView.phase || "").toLowerCase().includes(search) ||
          String(statusView.rawStatus || "").toLowerCase().includes(search) ||
          String(statusView.brokerStatus || "").toLowerCase().includes(search)
        );
      });
  }, [orders, tab, query, execution]);

  const counts = {
    review: orders.filter((order) => {
      const statusView = statusViewFor(order);

      return [
        ORDER_STATUS.DRAFT,
        ORDER_STATUS.REVIEW,
        ORDER_STATUS.PENDING
      ].includes(statusView.rawStatus);
    }).length,

    queued: orders.filter((order) => {
      const statusView = statusViewFor(order);

      return [
        "QUEUED",
        "ROUTING_FAILED"
      ].includes(statusView.phase);
    }).length,

    routed: orders.filter((order) => {
      const statusView = statusViewFor(order);

      return [
        "BROKER_SELECTED",
        "ROUTED",
        "BROKER_RECEIVED",
        "PARTIAL_FILL",
        "RECONCILIATION_REQUIRED"
      ].includes(statusView.phase);
    }).length,

    closed: orders.filter((order) =>
      isClosedOrder(statusViewFor(order).rawStatus)
    ).length
  };

  async function sendToBroker(order) {
    try {
      const routed = await routeExecutionOrderByMode(order.id);
      setExecution(routed);
    } catch (error) {
      const code = error?.code || error?.message;

      Alert.alert(
        "Order Not Routed",
        code === "CONNECTED_REAL_BROKER_REQUIRED"
          ? "Connect or select a REAL broker account before routing this REAL order."
          : error?.message || "Broker routing failed."
      );
    }
  }

  async function fillOrder(order) {
    const statusView = statusViewFor(order);

    if (statusView.isReal) {
      Alert.alert(
        "Verified Broker Evidence Required",
        "REAL orders cannot be manually filled. GateCEP must receive genuine broker execution evidence before REAL holdings, cash, P&L or FIFO can change."
      );
      return;
    }

    if (persistentPracticeOmsEnabled()) {
      router.push("/orders-review");
      return;
    }

    Alert.alert(
      "Practice Fill",
      `Fill ${order.side} ${order.symbol} through GateCEP Broker in Practice?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Simulate Fill",
          onPress: async () => {
            const updated = await markExecutionOrderFilled(order.id, {
              symbol: order.symbol,
              side: order.side,
              quantity: order.quantity,
              price: order.price,
              filledAt: new Date().toISOString(),
              source: "GATECEP_BROKER_PRACTICE"
            });

            setExecution(updated);
          }
        }
      ]
    );
  }

  async function cancelOrder(order) {
    const updated = await cancelExecutionOrder(order.id);
    setExecution(updated);
  }

  async function updateOrder(order, patch) {
    const updated = await updateExecutionOrder(order.id, patch);
    setExecution(updated);
  }

  if (!execution || !orders.length) {
    return (
      <ResponsiveScreen mode="flow" testID="orders-empty-screen">
        <ResponsiveWorkingRegion style={styles.workingRegion}>
          <Text style={styles.title}>Orders</Text>
        <Text style={styles.subtitle}>No active orders found.</Text>

          <Pressable style={styles.primary} onPress={() => router.push("/trade-basket")}>
            <Text style={styles.primaryText}>Open Trade Basket</Text>
          </Pressable>
        </ResponsiveWorkingRegion>
      </ResponsiveScreen>
    );
  }

  return (
    <ResponsiveScreen mode="flow" testID="orders-screen">
      <ResponsiveWorkingRegion style={styles.workingRegion}>
        <View style={styles.headerRow}>
        <Text style={styles.title}>Orders</Text>

        <Pressable
          style={styles.dashboardButton}
          onPress={() => router.replace("/(tabs)/dashboard")}
        >
          <Text style={styles.dashboardButtonText}>Dashboard</Text>
        </Pressable>
      </View>

      <Text style={styles.subtitle}>
        Review Practice and REAL OMS orders. Practice fills may be simulated here; REAL completion requires genuine verified broker execution evidence.
      </Text>

      <ActiveUserBanner />

      <View style={styles.summaryCard}>
        <Metric label="Review" value={String(counts.review)} />
        <Metric label="Queued" value={String(counts.queued)} />
        <Metric label="Routed" value={String(counts.routed)} />
        <Metric label="Closed" value={String(counts.closed)} />
      </View>

      <View style={styles.tabs}>
        {TABS.map((item) => (
          <Pressable
            key={item}
            style={[styles.tab, tab === item && styles.tabActive]}
            onPress={() => setTab(item)}
          >
            <Text style={tab === item ? styles.tabTextActive : styles.tabText}>
              {item}
            </Text>
          </Pressable>
        ))}
      </View>

      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search symbol, broker, or company"
        placeholderTextColor="#64748b"
        style={styles.search}
      />

      <ContainedPanel
        title={`${tab} Orders`}
        subtitle={`${visibleOrders.length} matching order${visibleOrders.length === 1 ? "" : "s"}`}
        emptyMessage={`No orders found in ${tab}.`}
        minHeight={340}
        maxHeight={500}
        heightRatio={0.48}
        testID="orders-status-panel"
      >
      {visibleOrders.length === 0 ? null : (
        visibleOrders.map((order) => (
          <OrderCard
            key={order.id}
            order={order}
            statusView={statusViewFor(order)}
            tab={tab}
            onSendToBroker={() => sendToBroker(order)}
            onFill={() => fillOrder(order)}
            onCancel={() => cancelOrder(order)}
            onRecovery={() => router.push("/real-order-recovery")}
            onUpdate={(patch) => updateOrder(order, patch)}
          />
        ))
      )}
      </ContainedPanel>

      <Pressable style={styles.secondary} onPress={() => router.push("/orders-review")}>
        <Text style={styles.secondaryText}>Open Orders Review</Text>
      </Pressable>

        <Pressable style={styles.secondary} onPress={() => router.push("/basket-execution")}>
          <Text style={styles.secondaryText}>Open Basket Execution</Text>
        </Pressable>
      </ResponsiveWorkingRegion>
    </ResponsiveScreen>
  );
}

function OrderCard({
  order,
  statusView,
  onSendToBroker,
  onFill,
  onCancel,
  onRecovery,
  onUpdate
}) {
  const status = statusView.rawStatus;

  const canEdit = [
    ORDER_STATUS.DRAFT,
    ORDER_STATUS.REVIEW,
    ORDER_STATUS.PENDING
  ].includes(status);

  const canRoute = statusView.canRetryRouting;

  const canFill =
    !statusView.isReal &&
    [
      ORDER_STATUS.ROUTED,
      ORDER_STATUS.BROKER_RECEIVED,
      ORDER_STATUS.PARTIAL_FILL
    ].includes(status);

  const canCancel =
    !isClosedOrder(status) &&
    !(
      statusView.isReal &&
      statusView.recoveryRequired
    );

  const amount = Number(order.quantity || 0) * Number(order.price || 0);

  return (
    <View style={styles.orderCard}>
      <View style={styles.orderTop}>
        <View style={{ flex: 1 }}>
          <Text style={styles.symbol}>
            {order.side} {order.symbol}
          </Text>
          <Text style={styles.small}>
            {order.name || order.symbol} • {order.sector || "NSE"}
          </Text>
        </View>

        <Text style={statusStyle(status)}>
          {statusView.label}
        </Text>
      </View>

      <Text style={styles.reason}>
        {order.message || order.reason || statusView.explanation}
      </Text>

      <View style={styles.infoBox}>
        <Text style={styles.infoText}>Qty {order.quantity}</Text>
        <Text style={styles.infoText}>Price KES {money(order.price)}</Text>
        <Text style={styles.infoText}>Value KES {money(amount)}</Text>
        <Text style={styles.infoText}>
          Broker {order.brokerName || "Not routed"}
        </Text>

        {statusView.brokerStatus ? (
          <Text style={styles.infoText}>
            Broker Status {statusView.brokerStatus}
          </Text>
        ) : null}
      </View>

      {canEdit && (
        <View style={styles.editGrid}>
          <TextInput
            value={String(order.quantity || "")}
            keyboardType="numeric"
            placeholder="Qty"
            placeholderTextColor="#64748b"
            style={styles.input}
            onChangeText={(value) => {
              const quantity = cleanNumber(value);
              const gross = quantity * Number(order.price || 0);
              onUpdate({ quantity, gross, amount: gross });
            }}
          />

          <TextInput
            value={String(order.price || "")}
            keyboardType="numeric"
            placeholder="Price"
            placeholderTextColor="#64748b"
            style={styles.input}
            onChangeText={(value) => {
              const price = cleanNumber(value);
              const gross = Number(order.quantity || 0) * price;
              onUpdate({ price, gross, amount: gross });
            }}
          />
        </View>
      )}

      {canRoute && (
        <Pressable style={styles.primarySmall} onPress={onSendToBroker}>
          <Text style={styles.primaryText}>
            {statusView.isReal ? "Route to Broker" : "Route in Practice"}
          </Text>
        </Pressable>
      )}

      {canFill && (
        <Pressable style={styles.primarySmall} onPress={onFill}>
          <Text style={styles.primaryText}>Simulate Fill</Text>
        </Pressable>
      )}

      {statusView.recoveryRequired && (
        <Pressable style={styles.primarySmall} onPress={onRecovery}>
          <Text style={styles.primaryText}>
            Review REAL Recovery
          </Text>
        </Pressable>
      )}

      {canCancel && (
        <Pressable style={styles.cancelButton} onPress={onCancel}>
          <Text style={styles.cancelText}>Cancel Order</Text>
        </Pressable>
      )}
    </View>
  );
}

function Metric({ label, value }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

function cleanNumber(value) {
  const number = Number(
    String(value || "")
      .replaceAll(",", "")
      .replace(/[^\d.-]/g, "")
  );

  return Number.isFinite(number) ? number : 0;
}

function statusStyle(status) {
  if (status === ORDER_STATUS.FILLED) return styles.filled;
  if (status === ORDER_STATUS.QUEUED) return styles.queued;
  if (
    status === ORDER_STATUS.ROUTED ||
    status === ORDER_STATUS.BROKER_RECEIVED ||
    status === ORDER_STATUS.PARTIAL_FILL
  ) {
    return styles.routed;
  }
  if (status === ORDER_STATUS.CANCELLED) return styles.cancelled;
  if (status === ORDER_STATUS.REJECTED) return styles.failed;
  return styles.pending;
}

function money(value) {
  return Number(value || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

const styles = StyleSheet.create({
  // PC-032G8D2 — ResponsiveScreen owns the route shell.
  workingRegion: {
    width: "100%"
  },
  headerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12
  },
  title: { color: "white", fontSize: 34, fontWeight: "900", flex: 1 },
  subtitle: { color: "#94a3b8", marginTop: 10, lineHeight: 22 },
  dashboardButton: {
    backgroundColor: "#1e293b",
    borderColor: "#334155",
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 14
  },
  dashboardButtonText: { color: "#67e8f9", fontWeight: "900" },
  summaryCard: {
    marginTop: 20,
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 22,
    padding: 18,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10
  },
  metric: {
    width: "47%",
    backgroundColor: "#020617",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 16,
    padding: 14
  },
  metricLabel: { color: "#94a3b8", fontSize: 12 },
  metricValue: { color: "white", fontWeight: "900", marginTop: 6 },
  tabs: {
    marginTop: 18,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  tab: {
    flexGrow: 1,
    flexBasis: 110,
    backgroundColor: "#1e293b",
    borderColor: "#334155",
    borderWidth: 1,
    paddingVertical: 11,
    borderRadius: 999
  },
  tabActive: {
    backgroundColor: "rgba(147,51,234,.25)",
    borderColor: "#9333ea"
  },
  tabText: {
    color: "#cbd5e1",
    fontWeight: "800",
    fontSize: 11,
    textAlign: "center"
  },
  tabTextActive: {
    color: "white",
    fontWeight: "900",
    fontSize: 11,
    textAlign: "center"
  },
  search: {
    marginTop: 16,
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    color: "white",
    padding: 16,
    borderRadius: 16
  },
  card: {
    marginTop: 20,
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 22,
    padding: 18
  },
  body: { color: "#cbd5e1", lineHeight: 21 },
  orderCard: {
    marginTop: 18,
    backgroundColor: "#0f172a",
    borderColor: "#1e293b",
    borderWidth: 1,
    borderRadius: 22,
    padding: 18
  },
  orderTop: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 12
  },
  symbol: {
    color: "white",
    fontWeight: "900",
    fontSize: 18
  },
  small: {
    color: "#94a3b8",
    marginTop: 5
  },
  reason: {
    color: "#cbd5e1",
    marginTop: 12,
    lineHeight: 20
  },
  infoBox: {
    marginTop: 14,
    backgroundColor: "#020617",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 5
  },
  infoText: {
    color: "#cbd5e1",
    fontSize: 12
  },
  editGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 16
  },
  input: {
    flexGrow: 1,
    flexBasis: 140,
    backgroundColor: "#020617",
    borderColor: "#334155",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    color: "white"
  },
  primary: {
    marginTop: 22,
    backgroundColor: "#9333ea",
    padding: 18,
    borderRadius: 18
  },
  primarySmall: {
    marginTop: 16,
    backgroundColor: "#9333ea",
    padding: 14,
    borderRadius: 16
  },
  primaryText: {
    color: "white",
    textAlign: "center",
    fontWeight: "900"
  },
  secondary: {
    marginTop: 14,
    backgroundColor: "#1e293b",
    padding: 16,
    borderRadius: 18
  },
  secondaryText: {
    color: "#67e8f9",
    textAlign: "center",
    fontWeight: "900"
  },
  cancelButton: {
    marginTop: 12,
    backgroundColor: "rgba(239,68,68,.12)",
    borderColor: "rgba(239,68,68,.35)",
    borderWidth: 1,
    padding: 14,
    borderRadius: 16
  },
  cancelText: {
    color: "#fca5a5",
    textAlign: "center",
    fontWeight: "900"
  },
  pending: { color: "#fbbf24", fontWeight: "900", fontSize: 12 },
  queued: { color: "#67e8f9", fontWeight: "900", fontSize: 12 },
  routed: { color: "#c084fc", fontWeight: "900", fontSize: 12 },
  filled: { color: "#86efac", fontWeight: "900", fontSize: 12 },
  cancelled: { color: "#94a3b8", fontWeight: "900", fontSize: 12 },
  failed: { color: "#fca5a5", fontWeight: "900", fontSize: 12 }
});
