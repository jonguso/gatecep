// Local opt-in only. Existing investor DNA router supplies authRequired + USER.
import {pool} from "../../database/db.js";
import {createLocalPracticeOmsReader,createLocalPracticeOmsCommander,createPracticeOmsHandlers} from "./localPracticeOms.http.js";
export const {getPracticeOms,postPracticeOmsCommand}=createPracticeOmsHandlers({
  read:createLocalPracticeOmsReader({pool}),mutate:createLocalPracticeOmsCommander({pool})
});
