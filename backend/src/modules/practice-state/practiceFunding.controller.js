// Narrow authenticated funding command composition. Disabled by default.
import { pool } from "../../database/db.js";
import { createLocalPracticeStateTransaction } from "./localPracticeStateTransaction.candidate.js";
import { createLocalPracticeAccountStateReader } from "./localPracticeAccountState.http.js";
import { createPracticeFundingCommand } from "./practiceFundingCommand.js";
import { assertLocalFundingEnabled, createPracticeFundingPostHandler } from "./localPracticeFunding.http.js";

const fund=createPracticeFundingCommand({
  mutate:createLocalPracticeStateTransaction({pool}),
  read:createLocalPracticeAccountStateReader({pool}),
  assertEnabled:()=>assertLocalFundingEnabled()
});

export const postPracticeFunding=createPracticeFundingPostHandler({fund});
