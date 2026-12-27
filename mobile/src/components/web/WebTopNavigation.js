import React from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions
} from "react-native";
import { router, usePathname } from "expo-router";

import { useMarketProductContext } from "../../features/auth/hooks/useMarketProductContext";
import { useAuth } from "../../features/auth/hooks/useAuth";
import { getStoredAccessToken } from "../../features/auth/storage/authStorage";
import { readRealGrant, clearRealGrant } from "../../features/auth/realGrantSession.uat01j3";
import { readProductMode, selectProductMode } from "../../features/auth/realProductModeSession.uat01k1";
import { requestFloatingCoachGOpen } from "../../features/trading/floatingCoachGActivationService";

export const WEB_SHELL_MIN_WIDTH = 1100;

const PRIMARY_NAV = [
  { label: "Portfolio", route: "/(tabs)/dashboard", matches: ["/dashboard", "/(tabs)/dashboard"] },
  { label: "Log in to REAL", route: "/real-password-reauth", matches: ["/real-password-reauth"] },
  { label: "Markets", route: "/(tabs)/markets", matches: ["/markets", "/(tabs)/markets"] },
  { label: "Trading", route: "/(tabs)/trading", matches: ["/trading", "/(tabs)/trading"] },
  { label: "Performance", route: "/performance", matches: ["/performance"] },
  { label: "Calendar", route: "/(tabs)/calendar", matches: ["/calendar", "/(tabs)/calendar"] },
  { label: "News", route: "/(tabs)/news", matches: ["/news", "/(tabs)/news"] }
];

const HIDDEN_PATHS = new Set(["/", "/login", "/register"]);
// Keep the same existing route exclusions for both launcher surfaces.
const FLOATING_COACH_HIDDEN_PATHS = new Set(["/", "/login", "/register", "/menu", "/trade", "/first-trade", "/portfolio-simulator", "/practice-decision", "/demo", "/coach", "/coach-insights"]);
export function shouldHideFloatingCoachG(pathname) {
  const path = String(pathname || "");
  return FLOATING_COACH_HIDDEN_PATHS.has(path) || path.startsWith("/onboarding");
}

function isActive(pathname, item) {
  const path = String(pathname || "");
  return item.matches.some((match) => path === match || path.startsWith(`${match}/`));
}

// Navigation reflects authorization; it never grants access or extends a session.
function hasActiveRealNavigation(accessToken) {
  return typeof accessToken === "string" && !!accessToken &&
    readProductMode(accessToken) === "REAL" && !!readRealGrant(accessToken);
}

function createRealNavigationObserver({ pathname, onStatus }) {
  let active = true;
  let refreshing = false;
  let pressing = false;
  let timer = null;

  async function refresh() {
    if (!active || refreshing || pressing) return;
    refreshing = true;
    try {
      const token = await getStoredAccessToken();
      if (active && !pressing) onStatus(hasActiveRealNavigation(token));
    } catch {
      if (active && !pressing) onStatus(false);
    } finally {
      refreshing = false;
    }
  }

  async function press(returnToPractice) {
    if (!active || pressing) return;
    pressing = true;
    try {
      if (returnToPractice) {
        clearRealGrant();
        selectProductMode("PRACTICE");
        onStatus(false);
        router.replace("/(tabs)/dashboard");
        return;
      }

      // A grant may have arrived since the last observation. Do not open
      // another password checkpoint when this session is already authorized.
      let token = null;
      try {
        token = await getStoredAccessToken();
      } catch {
        // The existing password route remains responsible for sign-in/access checks.
      }
      if (!active) return;
      if (hasActiveRealNavigation(token)) {
        onStatus(true);
        return;
      }
      onStatus(false);
      if (pathname !== "/real-password-reauth") {
        router.push("/real-password-reauth");
      }
    } finally {
      pressing = false;
    }
  }

  function start() {
    if (!active || timer !== null) return;
    void refresh();
    timer = setInterval(refresh, 1000);
  }

  function dispose() {
    active = false;
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  return { refresh, press, start, dispose };
}

export function useWideWebShell() {
  const { width } = useWindowDimensions();
  return Platform.OS === "web" && width >= WEB_SHELL_MIN_WIDTH;
}

export default function WebTopNavigation() {
  const pathname = usePathname();
  const { user, loading } = useAuth();
  const context = useMarketProductContext();
  const wideWeb = useWideWebShell();
  const ownerId = user?.id ?? null;
  const visible = wideWeb && !loading && !!user &&
    !HIDDEN_PATHS.has(String(pathname || ""));
  const [realOwner, setRealOwner] = React.useState(null);
  const observerRef = React.useRef(null);

  React.useEffect(() => {
    if (!visible || !ownerId) {
      setRealOwner(null);
      return;
    }

    const observer = createRealNavigationObserver({
      pathname,
      onStatus: authorized => setRealOwner(authorized ? ownerId : null)
    });
    observerRef.current = { observer, pathname, ownerId };
    observer.start();

    return () => {
      observer.dispose();
      if (observerRef.current?.observer === observer) observerRef.current = null;
    };
  }, [visible, ownerId, pathname]);

  const realActive = visible && context.scope === "REAL";
  const onRealPress = () => {
    const scope = observerRef.current;
    if (!scope || scope.ownerId !== ownerId || scope.pathname !== pathname) return;
    if (!context.isCurrent()) return;
    void scope.observer.press(realActive);
  };

  if (!visible) {
    return null;
  }

  return (
    <View style={styles.shell}>
      <View style={styles.inner}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="GateCEP Portfolio"
          onPress={() => router.replace("/(tabs)/dashboard")}
          style={styles.brand}
        >
          <Text style={styles.brandName}>GateCEP</Text>
          <Text style={styles.brandDetail}>Investor</Text>
        </Pressable>

        <View accessibilityRole="navigation" style={styles.nav}>
          {PRIMARY_NAV.map((item) => {
            const active = isActive(pathname, item);
            const realItem = item.route === "/real-password-reauth";
            const label = realItem && realActive ? "Return to Practice" : realItem && context.scope === "REAL_LOCKED" ? "Reauthenticate REAL" : item.label;
            return (
              <Pressable
                key={item.route}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected: active }}
                onPress={realItem ? onRealPress : () => router.push(item.route)}
                style={({ pressed }) => [
                  styles.navItem,
                  active && styles.navItemActive,
                  pressed && styles.navItemPressed
                ]}
              >
                <Text style={[styles.navText, active && styles.navTextActive]}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open GateCEP menu"
            onPress={() => router.push("/menu")}
            style={({ pressed }) => [
              styles.moreButton,
              pressed && styles.buttonPressed
            ]}
          >
            <Text style={styles.moreText}>More</Text>
          </Pressable>

          {!shouldHideFloatingCoachG(pathname) ? <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Coach G"
            onPress={() => requestFloatingCoachGOpen({ source: "WEB_TOP_NAVIGATION" })}
            style={({ pressed }) => [
              styles.coachButton,
              pressed && styles.buttonPressed
            ]}
          >
            <Text style={styles.coachText}>G</Text>
          </Pressable> : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    height: 64,
    backgroundColor: "#0f172a",
    borderBottomColor: "#1e293b",
    borderBottomWidth: 1,
    zIndex: 900
  },
  inner: {
    flex: 1,
    width: "100%",
    maxWidth: 1440,
    alignSelf: "center",
    paddingHorizontal: 24,
    flexDirection: "row",
    alignItems: "center",
    gap: 20
  },
  brand: {
    minWidth: 128,
    justifyContent: "center"
  },
  brandName: {
    color: "#ffffff",
    fontSize: 19,
    fontWeight: "900"
  },
  brandDetail: {
    color: "#67e8f9",
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 1.2,
    textTransform: "uppercase",
    marginTop: 1
  },
  nav: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 4
  },
  navItem: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center"
  },
  navItemActive: {
    backgroundColor: "rgba(34,211,238,.10)",
    borderColor: "rgba(34,211,238,.28)",
    borderWidth: 1
  },
  navItemPressed: {
    backgroundColor: "#1e293b"
  },
  navText: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "800"
  },
  navTextActive: {
    color: "#67e8f9"
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9
  },
  moreButton: {
    minHeight: 38,
    paddingHorizontal: 13,
    borderRadius: 11,
    borderColor: "#334155",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center"
  },
  moreText: {
    color: "#cbd5e1",
    fontSize: 12,
    fontWeight: "900"
  },
  coachButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#22d3ee",
    borderColor: "#a5f3fc",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center"
  },
  coachText: {
    color: "#020617",
    fontSize: 20,
    fontWeight: "900"
  },
  buttonPressed: {
    opacity: 0.78
  }
});
