// DEFECT-003F/006F: local UAT authority for the existing Practice DNA API.
// The original authenticated USER router and owner checks remain unchanged.
import { pool } from "../../database/db.js";
import { createPersistentPracticeInvestorDNA } from "./investorDNA.persistentPractice.candidate.js";
import { createLocalPracticeDNAQuery, createPracticeDNAHandlers } from "./localPracticeDNA.http.js";

const service = createPersistentPracticeInvestorDNA({
  query: createLocalPracticeDNAQuery({pool})
});
const handlers = createPracticeDNAHandlers({service});

export const create = handlers.create;
export const get = handlers.get;
export const update = handlers.update;
