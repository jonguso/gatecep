import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState
} from "react";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { clearRealGrant } from "../realGrantSession.uat01j3";
import {
  clearProductMode
} from "../realProductModeSession.uat01k1";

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

  // Only the newest authentication operation may publish
  // authentication state into React.
  const authOperationGeneration = useRef(0);

  function beginAuthOperation() {
    clearRealGrant();
    clearProductMode();
    authOperationGeneration.current += 1;
    return authOperationGeneration.current;
  }

  function isCurrentAuthOperation(generation) {
    return authOperationGeneration.current === generation;
  }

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
    const generation = beginAuthOperation();
    setLoading(true);

    try {
      await practiceAuthBridge.restore();

      const token = await getStoredAccessToken();
      const restoredUser = await getStoredUser();

      await recoverAuthenticatedBrokerCache();

      if (!isCurrentAuthOperation(generation)) {
        return;
      }

      setAccessToken(token);
      setUser(restoredUser);


    } catch (error) {
      if (!isCurrentAuthOperation(generation)) {
        return;
      }

      if (error?.isAuthenticationError) {
        await clearAuthSession();
        await clearUserSession();
        await clearUserScopedCaches();

        setAccessToken(null);
        setUser(null);
      } else {
        // Preserve stored credentials for later recovery,
        // but never authenticate from an unverified cache.
        setAccessToken(null);
        setUser(null);

        // Practice admission remains unavailable after
        // failed backend verification.
      }
    } finally {
      if (isCurrentAuthOperation(generation)) {
        setLoading(false);
      }
    }
  }

  async function login(credentials) {
    const generation = beginAuthOperation();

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

    if (!isCurrentAuthOperation(generation)) {
      return result;
    }

    setAccessToken(nextAccessToken);
    setUser(nextUser);



    return result;
  }

  async function register(payload) {
    return await registerUser(payload);
  }

  async function loginRegisteredInvestor(
    credentials,
    registeredUser
  ) {
    const generation = beginAuthOperation();

    const expectedId = String(
      registeredUser?.id || ""
    ).trim();

    const expectedRole = String(
      registeredUser?.role || ""
    ).trim().toUpperCase();

    if (!expectedId || expectedRole !== "USER") {
      throw new Error(
        "REGISTERED_INVESTOR_IDENTITY_REQUIRED"
      );
    }

    const previousUserId =
      await getStoredAuthUserId();

    const previousToken =
      await getStoredAccessToken();

    if (previousUserId || previousToken) {
      throw new Error(
        "REGISTRATION_REQUIRES_SIGNED_OUT_SESSION"
      );
    }

    let result;

    try {
      result = await practiceAuthBridge.login(
        credentials,
        {
          userId: expectedId,
          role: "USER"
        }
      );
    } catch (error) {
      if (
        practiceAuthBridge.status()?.state ===
        "RECOVERY_REQUIRED"
      ) {
        try {
          await practiceAuthBridge.recover();
        } catch (recoveryError) {
          console.warn(
            "Registration authentication recovery deferred:",
            recoveryError?.message || recoveryError
          );
        }
      }

      throw error;
    }

    if (!isCurrentAuthOperation(generation)) {
      return result;
    }

    setAccessToken(result.accessToken);
    setUser(result.user);

    try {
      await recoverAuthenticatedBrokerCache();
    } catch (error) {
      console.warn(
        "Broker cache restoration skipped after registration:",
        error?.message || error
      );
    }



    return result;
  }

  async function logout() {
    const generation = beginAuthOperation();

    await practiceAuthBridge.logout();

    await clearUserScopedCaches();

    if (!isCurrentAuthOperation(generation)) {
      return;
    }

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
        loginRegisteredInvestor,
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
