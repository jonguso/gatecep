import React, {
  useCallback,
  useRef,
  useState
} from "react";

import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";

import {
  router,
  useFocusEffect
} from "expo-router";

import {
  getStoredAccessToken
} from "../src/features/auth/storage/authStorage";

import {
  clearRealGrant,
  readRealGrant,
  getRealGrantExpiry
} from "../src/features/auth/realGrantSession.uat01j3";

import {
  getRealPortfolio,
  getRealCash,
  RealReadAuthorizationError
} from "../src/features/portfolio/api/realReadOnlyApi.uat01j3";

const EMPTY_FINANCIAL_STATE = null;

function money(value) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return "—";
  }

  const number = Number(value);

  if (!Number.isFinite(number)) {
    return "—";
  }

  return `KES ${number.toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function numberOrNull(value) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : null;
}

function Metric({ label, value }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>
        {label}
      </Text>

      <Text style={styles.metricValue}>
        {value}
      </Text>
    </View>
  );
}

export default function RealDashboard() {
  const requestGeneration = useRef(0);
  const [authorized, setAuthorized] = useState(false);
  const [checking, setChecking] = useState(true);
  const [loading, setLoading] = useState(false);
  const [financial, setFinancial] = useState(
    EMPTY_FINANCIAL_STATE
  );
  const [error, setError] = useState("");

  useFocusEffect(useCallback(() => {
    let active = true;
    let expiryTimer = null;
    let redirecting = false;

    const generation = ++requestGeneration.current;

    const isCurrent = () =>
      active &&
      requestGeneration.current === generation;

    setChecking(true);
    setAuthorized(false);
    setLoading(false);
    setFinancial(EMPTY_FINANCIAL_STATE);
    setError("");

    function redirectForReauthentication() {
      if (!isCurrent() || redirecting) return;

      redirecting = true;
      requestGeneration.current += 1;

      clearRealGrant();

      setAuthorized(false);
      setFinancial(EMPTY_FINANCIAL_STATE);
      setLoading(false);
      setChecking(false);
      setError("");

      if (expiryTimer !== null) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }

      router.replace("/real-password-reauth");
    }

    async function checkAndLoad() {
      try {
        const accessToken =
          await getStoredAccessToken();

        if (!isCurrent()) return;

        const grant =
          readRealGrant(accessToken);

        const expiry =
          getRealGrantExpiry(accessToken);

        if (!grant || !expiry) {
          redirectForReauthentication();
          return;
        }

        const remaining = expiry - Date.now();

        if (remaining <= 0) {
          redirectForReauthentication();
          return;
        }

        setAuthorized(true);
        setChecking(false);
        setLoading(true);

        expiryTimer = setTimeout(() => {
          redirectForReauthentication();
        }, remaining);

        const [portfolio, cash] =
          await Promise.all([
            getRealPortfolio(),
            getRealCash()
          ]);

        if (!isCurrent()) return;

        const currentAccessToken =
          await getStoredAccessToken();

        if (
          currentAccessToken !== accessToken ||
          readRealGrant(currentAccessToken) !== grant
        ) {
          redirectForReauthentication();
          return;
        }

        const holdings =
          Array.isArray(portfolio?.holdings)
            ? portfolio.holdings
            : [];

        const summary =
          portfolio?.summary || {};

        const cashSummary =
          cash?.summary || {};

        const availableCash =
          numberOrNull(
            portfolio?.availableCash ??
            summary?.availableCash ??
            cashSummary?.totalCash
          );

        const portfolioValue =
          numberOrNull(
            summary?.totalValue ??
            portfolio?.totalValue
          );

        const investedValue =
          numberOrNull(
            summary?.investedValue
          );

        const profitLoss =
          numberOrNull(
            summary?.totalProfitLoss ??
            summary?.totalGain ??
            portfolio?.totalProfitLoss
          );

        setFinancial({
          holdings,
          holdingsCount: holdings.length,
          availableCash,
          portfolioValue,
          investedValue,
          profitLoss
        });

        setError("");
      } catch (caught) {
        if (!isCurrent()) return;

        setFinancial(EMPTY_FINANCIAL_STATE);

        if (
          caught instanceof RealReadAuthorizationError ||
          caught?.status === 401 ||
          caught?.status === 403
        ) {
          redirectForReauthentication();
          return;
        }

        setError(
          caught?.message ||
          "Unable to load REAL portfolio data."
        );
      } finally {
        if (isCurrent()) {
          setChecking(false);
          setLoading(false);
        }
      }
    }

    checkAndLoad();

    return () => {
      active = false;

      if (requestGeneration.current === generation) {
        requestGeneration.current += 1;
      }

      if (expiryTimer !== null) {
        clearTimeout(expiryTimer);
      }
    };
  }, []));

  function returnToPractice() {
    requestGeneration.current += 1;
    clearRealGrant();
    setAuthorized(false);
    setFinancial(EMPTY_FINANCIAL_STATE);
    setError("");

    router.replace("/(tabs)/dashboard");
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
    >
      <Text style={styles.title}>
        GateCEP REAL Dashboard
      </Text>

      {checking || loading ? (
        <ActivityIndicator
          color="#67e8f9"
          size="large"
        />
      ) : authorized && financial ? (
        <>
          <Text style={styles.subtitle}>
            Verified REAL investor portfolio
          </Text>

          <Metric
            label="Portfolio Value"
            value={money(financial.portfolioValue)}
          />

          <Metric
            label="Invested Value"
            value={money(financial.investedValue)}
          />

          <Metric
            label="Available Cash"
            value={money(financial.availableCash)}
          />

          <Metric
            label="Profit / Loss"
            value={money(financial.profitLoss)}
          />

          <Metric
            label="Holdings"
            value={String(financial.holdingsCount)}
          />

          <Text style={styles.sectionTitle}>
            REAL Holdings
          </Text>

          {financial.holdings.length === 0 ? (
            <Text style={styles.body}>
              No verified holdings are currently available.
            </Text>
          ) : (
            financial.holdings.map((holding, index) => (
              <View
                key={
                  String(
                    holding?.id ??
                    holding?.symbol ??
                    index
                  ) + "-" + index
                }
                style={styles.holding}
              >
                <Text style={styles.holdingSymbol}>
                  {String(holding?.symbol || "Unknown")}
                </Text>

                <Text style={styles.body}>
                  Quantity: {String(
                    holding?.quantity ?? 0
                  )}
                </Text>

                <Text style={styles.body}>
                  Market Value: {money(
                    holding?.marketValue
                  )}
                </Text>
              </View>
            ))
          )}
        </>
      ) : (
        <Text style={styles.body}>
          {error ||
            (authorized
              ? "REAL portfolio data is unavailable."
              : "REAL authorization is required.")}
        </Text>
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Return to Practice"
        style={styles.button}
        onPress={returnToPractice}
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
    padding: 24,
    paddingBottom: 48
  },
  title: {
    color: "#f8fafc",
    fontSize: 26,
    fontWeight: "800",
    marginBottom: 20
  },
  subtitle: {
    color: "#67e8f9",
    fontSize: 15,
    marginBottom: 20
  },
  metric: {
    backgroundColor: "#0f172a",
    borderRadius: 12,
    padding: 16,
    marginBottom: 12
  },
  metricLabel: {
    color: "#94a3b8",
    fontSize: 13,
    marginBottom: 6
  },
  metricValue: {
    color: "#f8fafc",
    fontSize: 20,
    fontWeight: "700"
  },
  sectionTitle: {
    color: "#f8fafc",
    fontSize: 20,
    fontWeight: "700",
    marginTop: 20,
    marginBottom: 14
  },
  holding: {
    backgroundColor: "#0f172a",
    padding: 16,
    borderRadius: 12,
    marginBottom: 10
  },
  holdingSymbol: {
    color: "#f8fafc",
    fontSize: 17,
    fontWeight: "700",
    marginBottom: 8
  },
  body: {
    color: "#cbd5e1",
    fontSize: 15,
    lineHeight: 24,
    marginBottom: 8
  },
  button: {
    backgroundColor: "#0891b2",
    padding: 16,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 24
  },
  buttonText: {
    color: "#ffffff",
    fontWeight: "800"
  }
});
