// Read-only local UAT composition. The existing investor DNA router enforces
// authRequired and requireRole("USER") before invoking this handler.
import { pool } from "../../database/db.js";
import { createLocalPracticeAccountStateReader, createPracticeAccountStateGetHandler } from "./localPracticeAccountState.http.js";

export const getPracticeState=createPracticeAccountStateGetHandler({
  read:createLocalPracticeAccountStateReader({pool})
});
