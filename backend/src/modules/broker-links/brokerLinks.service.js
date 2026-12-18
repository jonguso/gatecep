import {
  getUserBrokerLinks
} from "./brokerLinks.repository.js";

import {
  registerInvestorBroker
} from "./brokerRegistration.transaction.js";

import { isRealBrokerEligible } from "./realBrokerEligibility.policy.js";

export async function getBrokerLinks(userId) {
  const links = await getUserBrokerLinks(userId);
  return links.filter(link => isRealBrokerEligible(link.broker));
}

export async function addBrokerLink(userId, payload) {
  return await registerInvestorBroker({
    userId,
    broker: payload?.broker,
    clientNumber: payload?.clientNumber,
    cdsNumber: payload?.cdsNumber
  });
}