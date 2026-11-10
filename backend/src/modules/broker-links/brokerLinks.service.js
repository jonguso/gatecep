import {
  getUserBrokerLinks
} from "./brokerLinks.repository.js";

import {
  registerInvestorBroker
} from "./brokerRegistration.transaction.js";

export async function getBrokerLinks(userId) {
  return await getUserBrokerLinks(userId);
}

export async function addBrokerLink(userId, payload) {
  return await registerInvestorBroker({
    userId,
    broker: payload?.broker,
    clientNumber: payload?.clientNumber,
    cdsNumber: payload?.cdsNumber
  });
}