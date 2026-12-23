// Mounted only after the global REAL auth and grant boundary and exact local route gate.
import { pool } from "../../database/db.js";
import { createLocalRealDNAService, createRealDNAHandlers } from "./localRealDNA.http.js";
const service=createLocalRealDNAService({pool});
export const {getRealDNA,postRealDNA}=createRealDNAHandlers({service});
