import React, { useEffect, useState } from "react";

import {
  ActivityIndicator,
  Pressable,
  Text,
  View
} from "react-native";

import { router } from "expo-router";

import {
  useAuth
} from "../src/features/auth/hooks/useAuth";

import {
  loadAdminOverview
} from "../src/features/admin/api/adminApi";

import {
  restorePracticeStartup,
  verifyPracticeStartupSession,
  verifyPracticeOmsStartupSession
} from "../src/features/investor/practiceStartupRuntime";

import {
  getCurrentUserId
} from "../src/auth/authStore";
import {
  hydrateAuthenticatedInvestorTransactionHistory
} from "../src/features/transactions/canonicalInvestorTransactionHistoryHydrationService";


function delay(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

async function hydrateInvestorHistoryBeforeDashboard() {
  try {
    const result =
      await hydrateAuthenticatedInvestorTransactionHistory();

    console.log(
      "STARTUP CANONICAL TRANSACTION HISTORY HYDRATION:",
      {
        ok: result?.ok === true,
        brokerLinkCount:
          Number(result?.brokerLinkCount || 0),
        hydratedCount:
          Number(result?.hydratedCount || 0),
        unavailableCount:
          Number(result?.unavailableCount || 0),
        failedCount:
          Number(result?.failedCount || 0)
      }
    );

    return result;
  } catch (error) {
    /*
     * Canonical transaction history is server authority,
     * while the investor's local history is a derived cache.
     *
     * A temporary hydration/network failure must not turn
     * authenticated investor startup into a login failure.
     * R44I/R44E also do not clear local history when canonical
     * authority is unavailable.
     */
    console.warn(
      "Canonical transaction history hydration deferred:",
      error
    );

    return {
      ok: false,
      deferred: true,
      error:
        error instanceof Error
          ? error.message
          : String(error || "Unknown hydration error")
    };
  }
}

/*
 * Authentication and namespace restoration happen asynchronously.
 *
 * Wait briefly for gatecepCurrentUserId before reading
 * user-scoped investor data.
 */
async function waitForUserNamespace({
  attempts = 20,
  interval = 100
} = {}) {
  for (
    let attempt = 0;
    attempt < attempts;
    attempt += 1
  ) {
    const userId =
      await getCurrentUserId();

    if (userId) {
      return userId;
    }

    await delay(interval);
  }

  return null;
}

export default function Index() {
  const [startupError, setStartupError] = useState(null);
  const [retryVersion, setRetryVersion] = useState(0);
  const [firstTimePrompt, setFirstTimePrompt] = useState(null);
  const [firstTimeConsent, setFirstTimeConsent] = useState(null);
  const {
    loading,
    isAuthenticated,
    user,
    accessToken
  } = useAuth();

  useEffect(() => {
    let cancelled = false;

    setStartupError(null);
    setFirstTimePrompt(null);

    async function routeUser() {
      if (loading) {
        return;
      }

      if (!isAuthenticated) {
        if (!cancelled) {
          router.replace("/login");
        }

        return;
      }

      /*
       * ADMIN-NAV-001B
       *
       * Administrative landing is determined only by
       * the protected server Admin overview.
       *
       * Local/cached role data is never authoritative.
       */
      if (accessToken) {
        try {
          const adminOverview =
            await loadAdminOverview(accessToken);

          const serverVerifiedAdmin =
            adminOverview?.admin === true &&
            String(
              adminOverview?.user?.role || ""
            )
              .trim()
              .toUpperCase() === "ADMIN";

          if (serverVerifiedAdmin) {
            if (!cancelled) {
              router.replace("/admin");
            }

            return;
          }
        } catch (adminAccessError) {
          /*
           * 401 means the authenticated server session
           * is no longer valid.
           *
           * 403 is an authenticated non-Admin account
           * and therefore continues through the normal
           * investor restoration flow.
           *
           * Network/5xx failures never promote a user
           * from local or cached role information.
           */
          if (adminAccessError?.status === 401) {
            if (!cancelled) {
              router.replace("/login");
            }

            return;
          }
        }
      }

      try {
        /*
         * Do not read user-scoped storage until the
         * authenticated namespace is available.
         */
        const namespaceUserId =
          await waitForUserNamespace();

        if (cancelled) {
          return;
        }

        console.log(
          "STARTUP AUTH USER:",
          user?.id || null
        );

        console.log(
          "STARTUP NAMESPACE USER ID:",
          namespaceUserId
        );

        if (!namespaceUserId) {
          throw new Error(
            "Authenticated user namespace was not restored."
          );
        }

        /*
         * Protect against reading another user's or guest
         * namespace during startup.
         */
        if (
          user?.id &&
          namespaceUserId !== user.id
        ) {
          throw new Error(
            `Namespace mismatch: expected ${user.id}, received ${namespaceUserId}`
          );
        }

        if (!user?.id || namespaceUserId !== user.id) {
          throw new Error("PRACTICE_STARTUP_SESSION_CHANGED");
        }
        const session = {
          ownerId: user.id,
          token: accessToken,
          isCancelled: () => cancelled
        };
        const result = await restorePracticeStartup(session, {
          firstName: user.firstName,
          lastName: user.lastName,
          confirmFirstTime:
            firstTimeConsent?.ownerId === user.id &&
            firstTimeConsent?.token === accessToken
        });
        if (cancelled) return;
        await verifyPracticeStartupSession(session);
        if (cancelled) return;

        if (result.status === "FIRST_TIME_CONFIRMATION_REQUIRED") {
          setFirstTimePrompt({ ownerId: user.id, token: accessToken });
          return;
        }
        if (result.status === "FIRST_TIME_CONFIRMED") {
          router.replace("/new-investor");
          return;
        }
        if (result.status === "FIRST_TIME_STARTER_REQUIRED") {
          router.replace("/starter-plan");
          return;
        }
        // Neither a restored DNA record nor a missing local cache proves
        // that the virtual starter portfolio was never created.
        if (result.status !== "DASHBOARD_READY") {
          throw new Error(result.status);
        }

        if (result.source === "PRACTICE_OMS") {
          // Practice-only startup does not request REAL broker history.
          await verifyPracticeOmsStartupSession(session);
        } else {
          await hydrateInvestorHistoryBeforeDashboard();
          await verifyPracticeStartupSession(session);
        }
        if (cancelled) return;
        router.replace("/(tabs)/dashboard");
      } catch (error) {
        console.error(
          "Unable to restore GateCEP investor journey:",
          error
        );

        /*
         * R75F — Preserve authenticated identity.
         * Restoration errors require retry, not logout.
         */
        if (!cancelled) {
          const messages = {
            AUTHENTICATED_INVESTOR_NAME_REQUIRED: "Your account is missing required registration names. Please contact GateCEP support.",
            PRACTICE_PORTFOLIO_RESTORATION_REQUIRED: "Your Practice DNA has been recovered, but your existing Practice portfolio is not available on this device. Please use the device where you created it. No replacement portfolio has been created.",
            PRACTICE_OMS_FIRST_TIME_HELD: "First-time Practice creation is not enabled for this environment. Your existing records are unchanged.",
            PRACTICE_LEGACY_RECOVERY_REQUIRED: "This account predates the server-backed Practice setup. No replacement portfolio has been created. Please contact GateCEP support.",
            PRACTICE_STARTER_PARTIAL_STATE: "The server found incomplete Practice records. No replacement portfolio has been created.",
            DEPLOYED_INVESTOR_SECURE_WEB_REQUIRED: "Open GateCEP on its approved secure website to continue. Existing records are unchanged.",
            PRACTICE_DEPLOYED_WEB_STORAGE_REQUIRED: "This browser cannot safely restore Practice records. Use a supported secure browser and retry.",
            PRACTICE_OMS_CONTEXT_REQUIRED: "Your verified Practice context is incomplete. Please retry restoration.",
            PRACTICE_STATE_RESTORED_CONTEXT_HELD: "Your original Practice portfolio and history have been recovered from the server. No replacement portfolio has been created. Practice dashboard access on this device is held until investor context and persistent updates are ready.",
            PRACTICE_STATE_LOCAL_CONFLICT: "This device and the server contain different Practice records. No conflicting records have been overwritten. Please preserve this browser and contact GateCEP support.",
            PRACTICE_STATE_AUTHORITY_MISSING: "Your previously verified Practice portfolio is no longer confirmed by the server. Your cached records are preserved.",
            PRACTICE_STATE_AUTHORITY_CONFLICT: "The previous Practice snapshot and current server authority differ. Your existing records are preserved. Please contact GateCEP support.",
            PRACTICE_STATE_UNAVAILABLE: "The server could not confirm your Practice portfolio. Please retry. No replacement portfolio has been created.",
            PRACTICE_STATE_DIGEST_MISMATCH: "The recovered Practice records failed their integrity check. No portfolio changes have been made.",
            PRACTICE_STATE_WEB_STORAGE_REQUIRED: "This local recovery step requires a supported web browser. No replacement portfolio has been created.",
            PRACTICE_DNA_CONTEXT_RESTORATION_REQUIRED: "Your Practice DNA has been recovered. Your local investor context requires restoration before continuing.",
            PRACTICE_DNA_RECOVERY_REQUIRED: "We found evidence of a previous Practice journey but could not confirm its DNA. Please return to the original device or contact GateCEP support.",
            PRACTICE_DNA_CONFLICT: "The server and this device have different Practice DNA records. Your existing records are preserved. Please contact GateCEP support.",
            PRACTICE_DNA_AUTHORITY_MISSING: "Your previous Practice DNA is no longer confirmed by the server. Your cached records are preserved. Please retry or contact GateCEP support."
          };
          setStartupError(messages[error?.code || error?.message] ||
            "Unable to restore your investor journey. Please retry.");
        }
      }
    }

    routeUser();

    return () => {
      cancelled = true;
    };
  }, [
    loading,
    isAuthenticated,
    user?.id,
    accessToken,
    retryVersion,
    firstTimeConsent
  ]);

  if (firstTimePrompt?.ownerId === user?.id && firstTimePrompt?.token === accessToken && isAuthenticated) {
    return (
      <View style={styles.screen}>
        <Text style={styles.message}>
          No Practice DNA is confirmed for this account yet.
          If you have already completed onboarding or created a Practice
          portfolio, return to the original device first.
        </Text>
        <Pressable
          accessibilityRole="button"
          style={styles.retryButton}
          onPress={() => {
            setFirstTimeConsent(firstTimePrompt);
            setFirstTimePrompt(null);
          }}
        >
          <Text style={styles.retryText}>Start first-time onboarding</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={styles.retryButton}
          onPress={() => {
            setFirstTimeConsent(null);
            setFirstTimePrompt(null);
            setRetryVersion(value => value + 1);
          }}
        >
          <Text style={styles.retryText}>Retry restoration</Text>
        </Pressable>
      </View>
    );
  }

  if (startupError) {
    return (
      <View style={styles.screen}>
        <Text style={styles.message}>
          {startupError}
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry GateCEP startup"
          style={styles.retryButton}
          onPress={() => {
            setStartupError(null);
            setFirstTimeConsent(null);
            setRetryVersion(value => value + 1);
          }}
        >
          <Text style={styles.retryText}>
            Retry
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <ActivityIndicator
        size="large"
        color="#67e8f9"
      />

      <Text style={styles.message}>
        Preparing your GateCEP journey...
      </Text>
    </View>
  );
}

// PC-030M20AV3AQ — Final Responsive UAT Closure: startup loading route verified responsive; no UI logic changed
const styles = {
  screen: {
    flex: 1,
    backgroundColor: "#020617",
    justifyContent: "center",
    alignItems: "center"
  },

  message: {
    color: "#94a3b8",
    marginTop: 12,
    textAlign: "center",
    paddingHorizontal: 24
  },

  retryButton: {
    marginTop: 24,
    minWidth: 150,
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: "#08A9E6",
    justifyContent: "center",
    alignItems: "center"
  },

  retryText: {
    color: "#ffffff",
    fontWeight: "700",
    fontSize: 15
  }
};
