import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  getStoredUser,
  getStoredAccessToken
} from "../auth/storage/authStorage";

import {
  readProductMode
} from "../auth/realProductModeSession.uat01k1";

import {
  readRealGrant,
  getRealGrantExpiry
} from "../auth/realGrantSession.uat01j3";

import {
  listRiskProfiles
} from "./riskProfiles";

const REAL_RISK_CONFIG_KEY =
  "realPortfolioRiskConfiguration.uat01r8p31h1";

const DEFAULT_PROFILE = "BALANCED";

function profileFor(code) {
  return listRiskProfiles().find(
    profile => profile.code === code
  ) || null;
}

function configurationFor(profile) {
  return {
    productMode: "REAL",
    profileCode: profile.code,
    profileLabel: profile.label,
    limits: { ...profile.limits },
    updatedAt: new Date().toISOString()
  };
}

async function authorizedIdentity() {
  const token = await getStoredAccessToken();
  const user = await getStoredUser();

  const userId = String(user?.id || "")
    .trim()
    .toLowerCase();

  if (
    !token ||
    !userId ||
    !/^[a-z0-9_-]+(?:[a-z0-9_-]*[a-z0-9])?$/.test(userId) ||
    readProductMode(token) !== "REAL" ||
    !readRealGrant(token) ||
    !Number.isFinite(getRealGrantExpiry(token)) ||
    getRealGrantExpiry(token) <= Date.now()
  ) {
    throw new Error("REAL_STEP_UP_REQUIRED");
  }

  return {
    token,
    userId,
    grant: readRealGrant(token),
    expiry: getRealGrantExpiry(token)
  };
}

async function assertSameIdentity(identity) {
  const current = await authorizedIdentity();

  if (
    current.token !== identity.token ||
    current.userId !== identity.userId ||
    current.grant !== identity.grant ||
    current.expiry !== identity.expiry
  ) {
    throw new Error("REAL_STEP_UP_REQUIRED");
  }
}

function storageKey(identity) {
  return `gatecep:${identity.userId}:${REAL_RISK_CONFIG_KEY}`;
}

export async function readRealRiskConfiguration() {
  const identity = await authorizedIdentity();

  const stored = await AsyncStorage.getItem(
    storageKey(identity)
  );

  await assertSameIdentity(identity);

  if (stored !== null) {
    let parsed;

    try {
      parsed = JSON.parse(stored);
    } catch {
      throw new Error("REAL_RISK_CONFIGURATION_INVALID");
    }

    if (
      parsed?.productMode !== "REAL" ||
      !profileFor(parsed.profileCode)
    ) {
      throw new Error("REAL_RISK_CONFIGURATION_INVALID");
    }

    return parsed;
  }

  const profile = profileFor(DEFAULT_PROFILE);

  if (!profile) {
    throw new Error("REAL_RISK_DEFAULT_PROFILE_MISSING");
  }

  return configurationFor(profile);
}

export async function saveRealRiskProfile(profileCode) {
  const identity = await authorizedIdentity();
  const profile = profileFor(profileCode);

  if (!profile) {
    throw new Error("REAL_RISK_PROFILE_INVALID");
  }

  const configuration = configurationFor(profile);

  await assertSameIdentity(identity);

  await AsyncStorage.setItem(
    storageKey(identity),
    JSON.stringify(configuration)
  );

  await assertSameIdentity(identity);

  return configuration;
}
