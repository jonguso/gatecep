import React, {
  createContext,
  useContext,
  useEffect,
  useState
} from "react";

import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  getCurrentUser,
  loginUser,
  registerUser
} from "../api/authApi";

import {
  clearAuthSession,
  getStoredAccessToken,
  getStoredUser,
  getStoredAuthUserId,
  saveAuthSession
} from "../storage/authStorage";

import {
  saveSession,
  logout as clearUserSession
} from "../../../auth/authStore";

import {
  restorePortfolioFromCloud
} from "../../portfolio/loadUserPortfolio";



import {
  reconcileDefaultBrokerProfile
} from "../../../services/brokers/brokerAccountStore";

import {
  createTrustedPracticeAuthBridge
} from "../../investor/practiceAdmissionRuntime";

const AuthContext = createContext(null);

const practiceAuthBridge = createTrustedPracticeAuthBridge({
  requestLogin: loginUser,
  readStoredToken: getStoredAccessToken,
  verifyCurrentUser: getCurrentUser,
  commitSession: async ({ accessToken, user }) => {
    await saveAuthSession({ accessToken, user });
    await saveSession(user);
  },
  clearSession: async () => {
    await clearAuthSession();
    await clearUserSession();
  }
});

const USER_SCOPED_CACHE_KEYS = [
  "gatecepPortfolio",
  "gatecepImportedPortfolioDraft",
  "gatecepStatementUploaded",
  "availableCash",
  "LatestUpload",
  "latestUpload",
  "importedPortfolioDraft",
  "ImportedPortfolioDraft",
  "PendingPortfolioImport",
  "pendingPortfolioImport"
];

export function AuthProvider({ children }) {
  const [loading, setLoading] = useState(true);
  const [accessToken, setAccessToken] = useState(null);
  const [user, setUser] = useState(null);

  useEffect(() => {
    restoreSession();
  }, []);

  async function recoverAuthenticatedBrokerCache() {
    try {
      const result =
        await reconcileDefaultBrokerProfile();

      if (result?.status === "AMBIGUOUS_DEFAULT") {
        console.warn(
          "Broker cache recovery skipped: ambiguous canonical default."
        );
      }

      return result;
    } catch (error) {
      // Recovery failure must not invalidate authentication.
      console.warn(
        "Broker cache recovery skipped:",
        error?.message || error
      );

      return {
        status: "RECOVERY_SKIPPED",
        repaired: false
      };
    }
  }

  async function clearUserScopedCaches() {
    await AsyncStorage.multiRemove(
      USER_SCOPED_CACHE_KEYS
    );
  }

  async function restoreSession() {
    setLoading(true);

    try {
      await practiceAuthBridge.restore();

      const token = await getStoredAccessToken();
      const restoredUser = await getStoredUser();

      await recoverAuthenticatedBrokerCache();

      setAccessToken(token);
      setUser(restoredUser);

      try {
        await restorePortfolioFromCloud();
      } catch (error) {
        console.warn(
          "Portfolio restoration skipped:",
          error?.message || error
        );
      }
    } catch (error) {
      if (error?.isAuthenticationError) {
        await clearAuthSession();
        await clearUserSession();
        await clearUserScopedCaches();

        setAccessToken(null);
        setUser(null);
      } else {
        // Preserve the existing offline session fallback.
        const token = await getStoredAccessToken();
        const cachedUser = await getStoredUser();

        if (token && cachedUser) {
          setAccessToken(token);
          setUser(cachedUser);
        } else {
          setAccessToken(null);
          setUser(null);
        }

        // Practice admission remains unavailable after
        // failed backend verification.
      }
    } finally {
      setLoading(false);
    }
  }

  async function login(credentials) {
    const previousUserId =
      await getStoredAuthUserId();

    const result =
      await practiceAuthBridge.login(credentials);

    const nextAccessToken =
      result.accessToken;

    const nextUser =
      result.user;

    const nextUserId =
      nextUser?.id || nextUser?.userId;

    if (
      previousUserId &&
      previousUserId !== nextUserId
    ) {
      await clearUserScopedCaches();
    }

    await recoverAuthenticatedBrokerCache();

    setAccessToken(nextAccessToken);
    setUser(nextUser);

    try {
      await restorePortfolioFromCloud();
    } catch (error) {
      console.warn(
        "Portfolio restoration skipped after login:",
        error?.message || error
      );
    }

    return result;
  }

  async function register(payload) {
    return await registerUser(payload);
  }

  async function logout() {
    await practiceAuthBridge.logout();

    await clearUserScopedCaches();

    setAccessToken(null);
    setUser(null);
  }

  return (
    <AuthContext.Provider
      value={{
        loading,
        accessToken,
        user,
        isAuthenticated:
          Boolean(accessToken && user),
        login,
        register,
        logout,
        restoreSession
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const value =
    useContext(AuthContext);

  if (!value) {
    throw new Error(
      "useAuth must be used inside AuthProvider"
    );
  }

  return value;
}
