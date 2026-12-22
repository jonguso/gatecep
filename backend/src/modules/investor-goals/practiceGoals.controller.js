// Existing authenticated investor DNA router supplies role and session guards.
import { pool } from "../../database/db.js";
import { createLocalPracticeGoalsService, createPracticeGoalsHandlers } from "./localPracticeGoals.http.js";

export const {getPracticeGoals,postPracticeGoal}=createPracticeGoalsHandlers({
  service:createLocalPracticeGoalsService({pool})
});
