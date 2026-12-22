// Registered only behind the global REAL grant boundary and local exact-route gate.
import { pool } from "../../database/db.js";
import { createLocalRealGoalsService, createRealGoalsHandlers } from "./localRealGoals.http.js";
const service = createLocalRealGoalsService({ pool });
export const { getRealGoals, postRealGoal } = createRealGoalsHandlers({ service });
