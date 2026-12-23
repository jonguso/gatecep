import { realOnboardingEnabled, shouldResumeInitialRealSetup } from "../src/features/investor-dna/realEntrySetupRuntime";
import React, { useCallback, useRef, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View,
  useWindowDimensions
} from "react-native";
import { router, useFocusEffect } from "expo-router";

import { getUserBrokers } from "../src/features/brokers/api/userBrokerApi";
import { userGetItem, userSetItem, userRemoveItem } from "../src/services/auth/userStorage";
import { loadUnifiedPortfolio } from "../src/portfolio/unifiedPortfolioApi";
import { loadBrokerAccountEvidence } from "../src/features/broker-sync/brokerAccountEvidenceStore";
import { adoptVerifiedBrokerSnapshot, loadAuthoritativeBrokerSnapshotPreview } from "../src/features/broker-sync/brokerAuthoritativeSnapshotService";
import {
  resolveCanonicalBrokerId
} from "../src/services/brokers/brokerAccountStore";
import { buildBrokerAccountKey } from "../src/features/broker-sync/brokerEvidenceIdentityService";
import { hasConnectedRealBrokerAccount } from "../src/features/broker-sync/brokerCashEvidencePolicy";
import { loadBrokerLotHistoryEvidence } from "../src/features/trading/brokerLotHistoryEvidenceService";
import {
  resolveAndLoadCanonicalBrokerTransactionHistory
} from "../src/features/transactions/api/transactionHistoryApi";
import {
  hydrateCanonicalBrokerTransactionHistory
} from "../src/features/transactions/canonicalTransactionHistoryHydrationService";
import ActiveUserBanner from "../src/components/ActiveUserBanner";
import {
  CollapsibleSection,
  DeveloperIdentifier,
  JourneyStepper,
  MetricStrip,
  MobileHeader,
  MobileScreen,
  StatusBanner,
  StickyActionBar,
  ContainedPanel
} from "../src/components/mobile/MobileUI";

const STEPS = ["Verify", "Confirm", "Complete"];

const SELECTED_EVIDENCE_ACCOUNT_KEY =
  "portfolioSyncSelectedBrokerAccountId";

// PC-030M20AV3D RESPONSIVE CALIBRATION
export default function PortfolioSyncCenter() {
  const { width: av3dWidth } = useWindowDimensions();
  const [state, setState] = useState({
    loading: true,
    saving: false,
    error: "",
    holdingsCount: 0,
    portfolioValue: 0,
    cash: 0,
    source: "",
    mirror: null,
    preview: null,
    connectedRealBroker: false,
    lotHistory: null,
    canonicalTransactionHistory: null
  });
  const [brokerAccounts, setBrokerAccounts] = useState([]);
  const [initialRealSetup, setInitialRealSetup] = useState(false);
  const initialRegistrationInFlight = useRef(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    setInitialRealSetup(false);
    if (realOnboardingEnabled()) {
      shouldResumeInitialRealSetup().then(pending => {
        if (active) setInitialRealSetup(pending === true);
      }).catch(() => {
        if (active) setInitialRealSetup(false);
      });
    }
    return () => { active = false; };
  }, []));
  const [selectedBrokerAccountId, setSelectedBrokerAccountId] = useState(null);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const confirmedSnapshotRef = useRef(null);
  const replacementInFlightRef = useRef(false);
  const replacementBlockedRef = useRef(false);
  const [activePanel, setActivePanel] = useState("evidence");

  useFocusEffect(useCallback(() => { load(); }, []));

  async function loadCanonicalTransactionHistoryState({
    account,
    brokerAccountKey
  } = {}) {
    if (
      !account ||
      !brokerAccountKey
    ) {
      return {
        lotHistory: null,
        canonicalTransactionHistory: {
          checked: false,
          authorityEstablished: false,
          canonicalCount: 0,
          error: ""
        }
      };
    }

    let localLotHistory =
      await loadBrokerLotHistoryEvidence({
        brokerAccountKey
      });

    try {
      const resolution =
        await resolveAndLoadCanonicalBrokerTransactionHistory({
          brokerAccount: account,
          brokerAccountKey
        });

      const canonical =
        resolution?.canonical || null;

      if (
        canonical?.authorityEstablished !== true
      ) {
        /*
         * Legacy/device-local evidence may remain physically present,
         * but it is not canonical READY evidence.
         */
        return {
          lotHistory:
            localLotHistory,
          canonicalTransactionHistory: {
            checked: true,
            authorityEstablished: false,
            canonicalCount: 0,
            currentGeneration: null,
            error: ""
          }
        };
      }

      await hydrateCanonicalBrokerTransactionHistory({
        brokerLinkId:
          resolution.brokerLink.brokerLinkId
      });

      /*
       * Re-read the derived local view only AFTER canonical hydration.
       * Established-empty authority therefore removes stale local
       * history through the existing canonical replacement primitive.
       */
      localLotHistory =
        await loadBrokerLotHistoryEvidence({
          brokerAccountKey
        });

      return {
        lotHistory:
          localLotHistory,
        canonicalTransactionHistory: {
          checked: true,
          authorityEstablished: true,
          canonicalCount:
            Number(canonical.count) || 0,
          currentGeneration:
            canonical.currentGeneration ?? null,
          error: ""
        }
      };
    } catch (error) {
      /*
       * Network/canonical-read failure must never promote local
       * transaction evidence to canonical READY.
       *
       * Preserve the local cache so temporary connectivity problems
       * do not destroy evidence.
       */
      return {
        lotHistory:
          localLotHistory,
        canonicalTransactionHistory: {
          checked: false,
          authorityEstablished: false,
          canonicalCount: 0,
          currentGeneration: null,
          error:
            error?.message ||
            "Unable to verify canonical Transaction History."
        }
      };
    }
  }

  async function load() {
    try {
      const [
        portfolio,
        cloudResult,
        storedSelectedBrokerAccountId
      ] = await Promise.all([
        loadUnifiedPortfolio(),
        getUserBrokers({ requireCloud: true }),
        userGetItem(SELECTED_EVIDENCE_ACCOUNT_KEY)
      ]);

      if (
        cloudResult?.source !== "CLOUD" ||
        !Array.isArray(cloudResult?.brokers)
      ) {
        throw new Error(
          "Authoritative REAL broker accounts are unavailable."
        );
      }

      const simulatedIds = new Set([
        "GDB",
        "GBD",
        "GATECEP_PRACTICE",
        "GATECEP_DEMO",
        "GATECEP_DEMO_BROKER",
        "GATECEP_BROKER",
        "SIM",
        "SIMULATION_BROKER"
      ]);

      const connectedAccounts =
        cloudResult.brokers
          .filter(item =>
            String(item?.status || "")
              .trim()
              .toUpperCase() === "ACTIVE"
          )
          .map(item => {
            const rawBroker = String(
              item?.broker ||
              item?.brokerName ||
              item?.name ||
              ""
            ).trim();

            const brokerId =
              resolveCanonicalBrokerId(rawBroker);

            const clientNumber = String(
              item?.clientNumber ||
              item?.accountNumber ||
              item?.tradingAccount ||
              ""
            ).trim();

            const serverBrokerLinkId =
              String(item?.id || "").trim();

            if (
              !brokerId ||
              simulatedIds.has(brokerId) ||
              !clientNumber ||
              !serverBrokerLinkId
            ) {
              return null;
            }

            return {
              id: "cloud:" +
                brokerId + ":" + clientNumber,
              brokerId,
              brokerName: rawBroker,
              broker: rawBroker,
              name: rawBroker,
              nickname: rawBroker,
              clientNumber,
              accountNumber: clientNumber,
              cdsNumber: String(
                item?.cdsNumber || ""
              ).trim(),
              connected: true,
              linked: true,
              status: "ACTIVE",
              defaultBroker: false,
              connectionMode:
                "AUTHENTICATED_CLOUD_LINK",
              apiMode: "SERVER_CANONICAL",
              serverBrokerLinkId,
              source: "CLOUD"
            };
          })
          .filter(Boolean);

      const selectedAccount =
        connectedAccounts.find(
          (account) => account.id === selectedBrokerAccountId
        ) ||
        connectedAccounts.find(
          (account) =>
            account.id === storedSelectedBrokerAccountId
        ) ||
        connectedAccounts.find(
          (account) => account.defaultBroker
        ) ||
        connectedAccounts[0] ||
        null;

      const selectedAccountKey = selectedAccount
        ? buildBrokerAccountKey({
            brokerId: selectedAccount.brokerId,
            clientAccount:
              selectedAccount.clientNumber ||
              selectedAccount.accountNumber,
            tradingAccount:
              selectedAccount.tradingAccount
          })
        : null;

      const [
        mirror,
        preview,
        transactionHistoryState
      ] = selectedAccountKey
        ? await Promise.all([
            loadBrokerAccountEvidence(
              selectedAccountKey
            ),
            loadAuthoritativeBrokerSnapshotPreview({
              brokerAccountKey:
                selectedAccountKey
            }),
            loadCanonicalTransactionHistoryState({
              account:
                selectedAccount,
              brokerAccountKey:
                selectedAccountKey
            })
          ])
        : [
            null,
            null,
            {
              lotHistory: null,
              canonicalTransactionHistory: null
            }
          ];

      const lotHistory =
        transactionHistoryState?.lotHistory ||
        null;

      const canonicalTransactionHistory =
        transactionHistoryState
          ?.canonicalTransactionHistory ||
        null;

      const holdings = portfolio?.holdings || [];

      const rawAuthoritativeCash =
        portfolio?.availableCash;

      if (
        !["number", "string"].includes(
          typeof rawAuthoritativeCash
        ) ||
        String(rawAuthoritativeCash).trim() === "" ||
        !Number.isFinite(Number(rawAuthoritativeCash))
      ) {
        throw new Error(
          "Authoritative REAL cash is unavailable."
        );
      }

      const authoritativeCash =
        Number(rawAuthoritativeCash);

      setBrokerAccounts(connectedAccounts);
      setSelectedBrokerAccountId(
        selectedAccount?.id || null
      );

      setState({
        loading: false,
        error: "",
        holdingsCount: holdings.length,
        portfolioValue: holdings.reduce((sum, item) => sum + Number(item.marketValue || item.value || 0), 0),
        cash: authoritativeCash,
        source: portfolio?.priceSource || portfolio?.source || "",
        mirror,
        preview,
        connectedRealBroker: hasConnectedRealBrokerAccount(connectedAccounts),
        lotHistory,
        canonicalTransactionHistory
      });
    } catch (error) {
      setState((current) => ({ ...current, loading: false, error: error?.message || "Unable to load the REAL synchronization state." }));
    }
  }

  const selectedBrokerAccount =
    brokerAccounts.find(
      (account) => account.id === selectedBrokerAccountId
    ) || null;

  const selectedBrokerAccountKey = selectedBrokerAccount
    ? buildBrokerAccountKey({
        brokerId: selectedBrokerAccount.brokerId,
        clientAccount:
          selectedBrokerAccount.clientNumber ||
          selectedBrokerAccount.accountNumber,
        tradingAccount:
          selectedBrokerAccount.tradingAccount
      })
    : null;

  const valuationReady = Boolean(state.mirror);
  const cashEvidenceReady = state.mirror?.cashEvidenceAvailable === true;
  const transactionHistoryReady =
    Boolean(selectedBrokerAccountKey) &&
    state.canonicalTransactionHistory
      ?.checked === true &&
    state.canonicalTransactionHistory
      ?.authorityEstablished === true &&
    Number(
      state.canonicalTransactionHistory
        ?.canonicalCount || 0
    ) > 0 &&
    state.lotHistory?.ready === true;
  const evidenceReady =
    valuationReady &&
    cashEvidenceReady;

  async function selectBrokerAccount(account) {
    const accountKey = buildBrokerAccountKey({
      brokerId: account.brokerId,
      clientAccount:
        account.clientNumber ||
        account.accountNumber,
      tradingAccount:
        account.tradingAccount
    });

    setSelectedBrokerAccountId(account.id);

    await userSetItem(
      SELECTED_EVIDENCE_ACCOUNT_KEY,
      account.id
    );

    try {
      const [
        mirror,
        preview,
        transactionHistoryState
      ] = await Promise.all([
        loadBrokerAccountEvidence(
          accountKey
        ),
        loadAuthoritativeBrokerSnapshotPreview({
          brokerAccountKey:
            accountKey
        }),
        loadCanonicalTransactionHistoryState({
          account,
          brokerAccountKey:
            accountKey
        })
      ]);

      setState((current) => ({
        ...current,
        mirror,
        preview,
        lotHistory:
          transactionHistoryState?.lotHistory ||
          null,
        canonicalTransactionHistory:
          transactionHistoryState
            ?.canonicalTransactionHistory ||
          null,
        error: ""
      }));
    } catch (error) {
      setState((current) => ({
        ...current,
        mirror: null,
        preview: null,
        lotHistory: null,
        canonicalTransactionHistory: null,
        error:
          error?.message ||
          "Unable to load evidence for the selected broker account."
      }));
    }
  }

  async function openInitialBrokerRegistration() {
    if (initialRegistrationInFlight.current) return;
    initialRegistrationInFlight.current = true;
    try {
      if (!realOnboardingEnabled() || !await shouldResumeInitialRealSetup()) {
        throw new Error("Open REAL account setup before registering your first broker.");
      }
      const cloud = await getUserBrokers({ requireCloud: true });
      // Check the same authorized setup session again after the cloud read.
      if (!await shouldResumeInitialRealSetup()) {
        throw new Error("REAL setup session changed. Log in to REAL again.");
      }
      if (cloud?.ok !== true || cloud.source !== "CLOUD" || !Array.isArray(cloud.brokers)) {
        throw new Error("Unable to verify your registered broker accounts.");
      }
      if (cloud.brokers.length !== 0) {
        throw new Error("A REAL broker is already registered. Return to setup and select the existing account.");
      }
      router.push({ pathname: "/broker-profile", params: { entry: "REAL_SETUP" } });
    } catch (error) {
      setState(current => ({
        ...current, error: error?.message || "Unable to verify first REAL broker setup."
      }));
    } finally {
      initialRegistrationInFlight.current = false;
    }
  }

  async function returnFromRealSyncCenter() {
    if (realOnboardingEnabled()) {
      try {
        if (await shouldResumeInitialRealSetup()) {
          router.replace("/real-entry-setup");
          return;
        }
      } catch {
        router.replace("/real-entry-setup");
        return;
      }
    }
    router.replace("/portfolio-hub");
  }

  function openValuationUpload() {
    if (!selectedBrokerAccountKey && realOnboardingEnabled() && brokerAccounts.length === 0) {
      void openInitialBrokerRegistration();
      return;
    }
    if (!selectedBrokerAccountKey) {
      setState((current) => ({
        ...current,
        error:
          "Select a connected broker account before uploading portfolio valuation evidence."
      }));
      return;
    }

    router.push({
      pathname: "/import-portfolio",
      params: {
        mode: "RECONCILE",
        brokerAccountKey: selectedBrokerAccountKey
      }
    });
  }

  function openCashUpload() {
    if (!selectedBrokerAccountKey) {
      setState((current) => ({
        ...current,
        error:
          "Select a connected broker account before uploading cash / ledger evidence."
      }));
      return;
    }

    router.push({
      pathname: "/(tabs)/funds",
      params: {
        mode: "RECONCILE",
        brokerAccountKey: selectedBrokerAccountKey
      }
    });
  }

  function openTransactionUpload() {
    if (!selectedBrokerAccountKey) {
      setState((current) => ({
        ...current,
        error:
          "Select a connected broker account before uploading transaction history."
      }));
      return;
    }

    router.push({
      pathname: "/transactions-upload",
      params: {
        mode: "RECONCILE",
        brokerAccountKey: selectedBrokerAccountKey
      }
    });
  }

  function continueJourney() {
    if (!valuationReady) {
      openValuationUpload();
      return;
    }

    if (!cashEvidenceReady) {
      openCashUpload();
      return;
    }

    confirmReplacement();
  }

  function confirmReplacement() {
    if (
      replacementBlockedRef.current ||
      replacementInFlightRef.current ||
      state.saving ||
      !state.preview?.next ||
      !selectedBrokerAccountKey ||
      !valuationReady ||
      !cashEvidenceReady
    ) return;

    confirmedSnapshotRef.current = {
      brokerAccountKey: selectedBrokerAccountKey,
      preview: JSON.parse(JSON.stringify(state.preview))
    };

    setConfirmVisible(true);
  }

  async function applyReplacement() {
    if (
      replacementInFlightRef.current ||
      replacementBlockedRef.current
    ) return;

    replacementInFlightRef.current = true;

    let committed = false;

    try {
      const confirmed = confirmedSnapshotRef.current;
      confirmedSnapshotRef.current = null;

      setConfirmVisible(false);

      setState(current => ({
        ...current,
        saving: true,
        error: ""
      }));

      if (
        !confirmed ||
        confirmed.brokerAccountKey !== selectedBrokerAccountKey
      ) {
        throw new Error(
          "The selected broker account changed. Review the snapshot again."
        );
      }

      const result = await adoptVerifiedBrokerSnapshot({
        brokerAccountKey: confirmed.brokerAccountKey,
        confirmedPreview: confirmed.preview
      });

      committed = result?.committed === true;

      if (!committed) {
        throw new Error(
          "The replacement outcome could not be confirmed."
        );
      }

      replacementBlockedRef.current = true;

      if (!result.refreshed) {
        setState(current => ({
          ...current,
          saving: false,
          preview: null,
          mirror: null,
          error: result.message
        }));

        return;
      }

      await userRemoveItem(
        SELECTED_EVIDENCE_ACCOUNT_KEY
      );

      if (realOnboardingEnabled() && await shouldResumeInitialRealSetup()) {
        router.replace("/real-entry-setup");
      } else {
        router.replace(
          "/portfolio-hub?brokerSnapshot=ADOPTED"
        );
      }
    } catch (error) {
      const uncertain =
        error?.code === "BROKER_SNAPSHOT_OUTCOME_UNKNOWN";

      if (committed || uncertain) {
        replacementBlockedRef.current = true;
      }

      setState(current => ({
        ...current,
        saving: false,
        ...(committed || uncertain
          ? { preview: null, mirror: null }
          : {}),
        error: committed
          ? "Broker replacement was committed. Refresh your REAL portfolio before continuing."
          : error?.message ||
            "Unable to adopt broker snapshot."
      }));
    } finally {
      replacementInFlightRef.current = false;
    }
  }

  const primaryLabel = !valuationReady
    ? "Upload Portfolio Valuation"
    : !cashEvidenceReady
    ? "Upload Cash / Ledger Evidence"
    : state.saving ? "Applying Broker Snapshot…" : "Confirm Broker Snapshot";

  return (
    <MobileScreen
      testID="portfolio-sync-mobile"
      footer={
        <StickyActionBar
          secondaryLabel="Portfolio"
          onSecondary={returnFromRealSyncCenter}
          primaryLabel={primaryLabel}
          onPrimary={continueJourney}
        />
      }
    >
      <DeveloperIdentifier>PC-030M3A</DeveloperIdentifier>
      <MobileHeader
        title="Sync & Reconcile"
        subtitle="Verify the broker account and review each evidence type before reconciling REAL portfolio data."
        onBack={returnFromRealSyncCenter}
        actionLabel="History"
        onAction={() => router.push("/broker-sync-history")}
      />
      <JourneyStepper steps={STEPS} activeIndex={evidenceReady ? 1 : 0} />
      {initialRealSetup && brokerAccounts.length === 0 ? (
        <ContainedPanel title="Connect your first REAL broker" subtitle="Register the account that owns your valuation and cash statement">
          <Text style={styles.body}>Upload both matching documents after registering your broker. Transaction / Order History is optional.</Text>
          <ActionButton label="Register REAL Broker" onPress={openInitialBrokerRegistration} />
        </ContainedPanel>
      ) : null}
      <ActiveUserBanner />

      {state.error ? <StatusBanner tone="danger" title="REAL data unavailable" message={state.error} /> : null}

      <MetricStrip items={[
        { label: "REAL Holdings", value: state.loading ? "…" : state.holdingsCount },
        { label: "REAL Portfolio", value: `KES ${money(state.portfolioValue)}` },
        { label: "REAL Cash", value: `KES ${money(state.cash)}` }
      ]} />

      <StatusBanner
        tone={evidenceReady ? "success" : "warning"}
        title={evidenceReady ? "Broker evidence complete" : "Broker evidence required"}
        message={evidenceReady
          ? "Portfolio valuation and cash statement are available. Confirm once to replace the REAL snapshot. Transaction History is optional append-only supporting evidence."
          : "Current portfolio valuation and cash/ledger statement are required. Transaction history is optional supporting evidence."}
      />

      <View style={styles.panelTabs}>
        {["evidence", "api", "manage", "preview"].map((item) => (
          <Pressable key={item} style={[styles.panelTab, activePanel === item && styles.panelTabActive]} onPress={() => setActivePanel(item)}>
            <Text style={[styles.panelTabText, activePanel === item && styles.panelTabTextActive]}>{item === "api" ? "Broker API" : item[0].toUpperCase() + item.slice(1)}</Text>
          </Pressable>
        ))}
      </View>

      {activePanel === "evidence" ? <ContainedPanel title="Broker Evidence" subtitle="Complete the two required records; transaction history is optional supporting evidence" testID="real-sync-evidence-panel">
        <View style={styles.accountSelector}>
          <Text style={styles.accountSelectorLabel}>
            Broker account for this evidence
          </Text>
          <Text style={styles.accountSelectorHint}>
            Select the broker account that owns the evidence below.
          </Text>

          {brokerAccounts.length ? (
            <View style={styles.accountSelectorOptions}>
              {brokerAccounts.map((account) => {
                const selected =
                  account.id === selectedBrokerAccountId;

                const accountNumber =
                  account.clientNumber ||
                  account.accountNumber ||
                  "Account number unavailable";

                return (
                  <Pressable
                    key={account.id}
                    testID={`sync-broker-account-${account.id}`}
                    style={[
                      styles.accountOption,
                      selected && styles.accountOptionSelected
                    ]}
                    onPress={() => selectBrokerAccount(account)}
                  >
                    <Text
                      style={[
                        styles.accountOptionTitle,
                        selected && styles.accountOptionTitleSelected
                      ]}
                    >
                      {account.nickname ||
                        account.brokerName ||
                        account.brokerId}
                    </Text>

                    <Text style={styles.accountOptionMeta}>
                      {account.brokerName || account.brokerId}
                      {" • "}
                      {accountNumber}
                    </Text>
                    <Text style={styles.accountOptionAction}>
                      {selected ? "SELECTED" : "SELECT"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Text style={styles.accountSelectorEmpty}>
              Connect a REAL broker account before uploading broker evidence.
            </Text>
          )}
        </View>

        <EvidenceRow
          compact={av3dWidth < 520}
          label="Portfolio Valuation"
          ready={valuationReady}
          value={valuationReady ? `${state.mirror.holdings?.length || 0} holdings • ${state.mirror.accountName || state.mirror.broker}` : "Required"}
          actionLabel={valuationReady ? "Replace" : "Upload"}
          onPress={openValuationUpload}
        />
        <EvidenceRow
          compact={av3dWidth < 520}
          label="Cash / Ledger Statement"
          ready={cashEvidenceReady}
          value={cashEvidenceReady ? `KES ${money(state.mirror.cashBalance)}` : valuationReady ? "Required to complete comparison" : "Upload valuation first"}
          actionLabel={cashEvidenceReady ? "Replace" : "Upload"}
          disabled={!valuationReady}
          onPress={openCashUpload}
        />
        <EvidenceRow
          compact={av3dWidth < 520}
          label="Transaction / Lot History"
          ready={transactionHistoryReady}
          requirement="OPTIONAL"
          value={
            transactionHistoryReady
              ? `${state.lotHistory.completedCount} completed executions • ${state.lotHistory.symbols.length} securities • ${selectedBrokerAccount?.nickname || selectedBrokerAccount?.brokerName || selectedBrokerAccount?.brokerId}`
              : selectedBrokerAccount
              ? "Optional supporting evidence for this broker account"
              : "Optional - select a broker account to upload"
          }
          actionLabel={
            transactionHistoryReady
              ? "Update This Account"
              : "Upload"
          }
          disabled={!selectedBrokerAccountKey}
          onPress={openTransactionUpload}
        />
      </ContainedPanel> : null}

      {activePanel === "api" ? <ContainedPanel title="Connected Broker API" subtitle="Optional when a live adapter is available" testID="real-sync-api-panel">
        <Text style={styles.body}>A live broker adapter can supply both valuation and cash evidence. Pending API profiles do not count as synchronized.</Text>
        <ActionButton label="Open Connected Broker Sync" onPress={() => router.push("/broker-sync")} />
      </ContainedPanel> : null}

      {activePanel === "manage" ? <ContainedPanel title="Manage Canonical REAL Data" subtitle="Initial portfolio, cash, and verified transaction evidence" testID="real-sync-manage-panel">
        <Text style={styles.body}>These actions change or establish GateCEP's REAL record. They are separate from read-only reconciliation evidence.</Text>
        {state.connectedRealBroker ? (
          <Text style={styles.protection}>A REAL broker is connected. Holdings and cash must now come through verified broker evidence or the live broker adapter.</Text>
        ) : (
          <>
            {realOnboardingEnabled() ? (
              <>
                <Text style={styles.body}>Register your first REAL broker, then upload the matching portfolio valuation and cash statement in this Sync Center.</Text>
                <ActionButton label="Create Initial REAL Portfolio" onPress={openInitialBrokerRegistration} />
                <ActionButton label="Set Initial REAL Cash" onPress={openInitialBrokerRegistration} />
              </>
            ) : (
              <>
                <ActionButton label="Create Initial REAL Portfolio" onPress={() => router.push("/broker-upload")} />
                <ActionButton label="Set Initial REAL Cash" onPress={() => router.push("/(tabs)/funds")} />
              </>
            )}
          </>
        )}
      </ContainedPanel> : null}

      {activePanel === "preview" ? <ContainedPanel title="Authoritative Replacement Preview" subtitle="No change occurs until explicit confirmation" emptyMessage="Complete verified valuation and cash evidence to create a replacement preview." testID="real-sync-preview-panel">
      {state.preview ? (
        <View>
          <Text style={styles.previewTitle}>Replacement preview</Text>
          <Text style={styles.body}>Current: {state.preview.current.holdingsCount} holdings • KES {money(state.preview.current.holdingsValue)} • cash KES {money(state.preview.current.cash)}</Text>
          <Text style={styles.body}>Broker: {state.preview.next.holdingsCount} holdings • KES {money(state.preview.next.holdingsValue)} • cash KES {money(state.preview.next.cash)}</Text>
          <Text style={styles.protection}>Daily prices change current value only. They never change broker quantity, cost basis, or cash.</Text>
        </View>
      ) : null}
      </ContainedPanel> : null}

      <Modal
        visible={confirmVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !state.saving && setConfirmVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard} testID="broker-snapshot-confirmation">
            <Text style={styles.modalTitle}>Use broker snapshot as REAL portfolio?</Text>
            <Text style={styles.modalBody}>
              {state.preview?.next?.holdingsCount || 0} holdings (KES {money(state.preview?.next?.holdingsValue)}) and KES {money(state.preview?.next?.cash)} cash will replace GateCEP's current REAL record.
            </Text>
            <Text style={styles.protection}>Broker quantities, cost basis, and cash become authoritative. Daily market prices may change valuation only.</Text>
            <View style={[styles.modalActions, av3dWidth < 480 && { flexDirection: "column" }]}>
              <Pressable
                style={[styles.modalButton, styles.cancelButton]}
                disabled={state.saving}
                onPress={() => setConfirmVisible(false)}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                testID="confirm-broker-snapshot-replacement"
                style={[styles.modalButton, styles.confirmButton, state.saving && styles.disabled]}
                disabled={state.saving}
                onPress={applyReplacement}
              >
                <Text style={styles.confirmText}>{state.saving ? "Applying…" : "Confirm Replacement"}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </MobileScreen>
  );
}

function EvidenceRow({ label, ready, value, actionLabel, onPress, disabled = false, compact = false, requirement = "REQUIRED" }) {
  return (
    <View style={[styles.evidenceRow, compact && { flexDirection: "column", alignItems: "stretch" }]}>
      <View style={styles.evidenceText}>
        <Text style={styles.evidenceLabel}>{label}</Text>
        {value ? <Text style={styles.evidenceValue}>{value}</Text> : null}
        <Text
          style={
            ready
              ? styles.ready
              : requirement === "OPTIONAL"
              ? styles.optional
              : styles.required
          }
        >
          {ready ? "READY" : requirement}
        </Text>
      </View>
      <Pressable style={[styles.smallButton, compact && { alignSelf: "stretch", alignItems: "center" }, disabled && styles.disabled]} disabled={disabled} onPress={onPress}>
        <Text style={styles.smallButtonText}>{actionLabel}</Text>
      </Pressable>
    </View>
  );
}

function ActionButton({ label, onPress }) {
  return (
    <Pressable style={styles.actionButton} onPress={onPress}>
      <Text style={styles.actionButtonText}>{label}</Text>
      <Text style={styles.arrow}>›</Text>
    </Pressable>
  );
}

function friendlyStatus(value) { return String(value || "").replaceAll("_", " "); }
function money(value) { return Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

const styles = StyleSheet.create({
  card: { marginTop: 14, backgroundColor: "#0f172a", borderColor: "#1e293b", borderWidth: 1, borderRadius: 18, overflow: "hidden" },
  panelTabs: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 },
  panelTab: { minHeight: 42, minWidth: "47%", flexGrow: 1, borderRadius: 13, backgroundColor: "#1e293b", alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  panelTabActive: { backgroundColor: "#9333ea" },
  panelTabText: { color: "#94a3b8", fontWeight: "900", fontSize: 12 },
  panelTabTextActive: { color: "white" },
  accountSelector: { padding: 15, borderBottomColor: "#1e293b", borderBottomWidth: 1 },
  accountSelectorLabel: { color: "white", fontWeight: "900", fontSize: 14, marginBottom: 10 },
  accountSelectorHint: { color: "#94a3b8", fontSize: 11, marginTop: 4, marginBottom: 10 },
  accountSelectorOptions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  accountOption: { minWidth: 150, flexGrow: 1, borderWidth: 1, borderColor: "#334155", backgroundColor: "#020617", borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12 },
  accountOptionSelected: { borderColor: "#9333ea", backgroundColor: "#1e1b4b" },
  accountOptionTitle: { color: "#cbd5e1", fontWeight: "900", fontSize: 12 },
  accountOptionTitleSelected: { color: "white" },
  accountOptionMeta: { color: "#94a3b8", fontSize: 11, marginTop: 3 },
  accountOptionAction: { color: "#67e8f9", fontWeight: "900", fontSize: 10, marginTop: 7 },
  accountSelectorEmpty: { color: "#fbbf24", lineHeight: 18, fontSize: 12 },
  evidenceRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 15, borderBottomColor: "#1e293b", borderBottomWidth: 1 },
  evidenceText: { flex: 1 },
  evidenceLabel: { color: "white", fontWeight: "900", fontSize: 15 },
  evidenceValue: { color: "#94a3b8", marginTop: 4, lineHeight: 18, fontSize: 12 },
  ready: { color: "#86efac", fontWeight: "900", fontSize: 10, marginTop: 6 },
  required: { color: "#fbbf24", fontWeight: "900", fontSize: 10, marginTop: 6 },
  optional: { color: "#94a3b8", fontWeight: "900", fontSize: 10, marginTop: 6 },
  smallButton: { backgroundColor: "#1e293b", borderRadius: 12, paddingVertical: 11, paddingHorizontal: 13 },
  smallButtonText: { color: "#67e8f9", fontWeight: "900", fontSize: 12 },
  disabled: { opacity: 0.4 },
  body: { color: "#cbd5e1", lineHeight: 20 },
  actionButton: { marginTop: 10, backgroundColor: "#020617", borderRadius: 14, padding: 14, flexDirection: "row", alignItems: "center" },
  actionButtonText: { color: "white", fontWeight: "900", flex: 1 },
  arrow: { color: "#c084fc", fontSize: 24, fontWeight: "900" }
  ,previewTitle: { color: "#67e8f9", fontSize: 17, fontWeight: "900", padding: 15, paddingBottom: 8 },
  protection: { color: "#fbbf24", lineHeight: 19, padding: 15, paddingTop: 8 }
  ,modalBackdrop: { flex: 1, backgroundColor: "rgba(2, 6, 23, 0.86)", alignItems: "center", justifyContent: "center", padding: 20 },
  modalCard: { width: "100%", maxWidth: 520, backgroundColor: "#0f172a", borderColor: "#7e22ce", borderWidth: 1, borderRadius: 20, padding: 20 },
  modalTitle: { color: "white", fontSize: 20, fontWeight: "900" },
  modalBody: { color: "#cbd5e1", lineHeight: 21, marginTop: 10 },
  modalActions: { flexDirection: "row", gap: 10, marginTop: 18 },
  modalButton: { flex: 1, minHeight: 48, borderRadius: 13, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  cancelButton: { backgroundColor: "#1e293b" },
  confirmButton: { backgroundColor: "#9333ea" },
  cancelText: { color: "#67e8f9", fontWeight: "900" },
  confirmText: { color: "white", fontWeight: "900", textAlign: "center" }
});
