// No generic portfolio replacement. Local UAT only, explicit opt-in.
import {deployedPractice,assertDeployedPracticeEnabled} from "../auth/deployedPracticePolicy.js";
import { validateFundingCommand } from "./practiceFundingCommand.js";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const invalid=new Set(["INVALID_PRACTICE_FUNDING_COMMAND","INVALID_PRACTICE_OPERATION_ID",
  "INVALID_PRACTICE_FUNDING_TYPE","INVALID_PRACTICE_FUNDING_AMOUNT","INVALID_PRACTICE_FUNDING_REVISION"]);
const conflicts=new Set(["PRACTICE_STATE_STALE_REVISION","PRACTICE_OPERATION_CONFLICT",
  "INSUFFICIENT_PRACTICE_CASH","DUPLICATE_PRACTICE_FUNDING_EVIDENCE",
  "PRACTICE_EVIDENCE_CONFLICT","PRACTICE_FUNDING_COMPLETION_NOT_VERIFIED",
  "PRACTICE_STATE_DNA_REQUIRED"]);
const unavailable=new Set(["PRACTICE_STATE_MUTATION_LOCAL_ONLY","PRACTICE_STATE_COMMIT_UNCONFIRMED",
  "PRACTICE_STATE_ROLLBACK_UNCONFIRMED"]);
export function assertLocalFundingEnabled(env=process.env) {
  if(deployedPractice(env))return assertDeployedPracticeEnabled(env);
  if (env.PRACTICE_LOCAL_STATE_MUTATION_ENABLED!=="true" ||
      env.NODE_ENV!=="development" || env.UAT_RELEASE!=="HOLD" ||
      env.REAL_DEPLOYED_UAT_ENABLED==="true" || env.RAILWAY_ENVIRONMENT!=null ||
      env.RAILWAY_PROJECT_ID!=null || env.RAILWAY_ENVIRONMENT_ID!=null ||
      env.VERCEL!=null || env.CI==="true" || env.PGSERVICE || env.PGSERVICEFILE || env.PGHOSTADDR) {
    const err=new Error("PRACTICE_STATE_MUTATION_LOCAL_ONLY");err.code=err.message;throw err;
  }
}

export function createPracticeFundingPostHandler({fund,env=process.env}={}) {
  if (typeof fund!=="function") throw new Error("PRACTICE_FUNDING_DEPENDENCIES_REQUIRED");
  return async function postPracticeFunding(req,res) {
    res.set("Cache-Control","private, no-store");
    res.set("Pragma","no-cache");
    const reject=(status,code)=>res.status(status).json({ok:false,code});
    if (req.method!=="POST") {res.set("Allow","POST");return reject(405,"PRACTICE_FUNDING_METHOD_NOT_ALLOWED");}
    const owner=req.user?.id;
    if (typeof owner!=="string" || !uuid.test(owner)) return reject(401,"PRACTICE_STATE_AUTHENTICATED_OWNER_REQUIRED");
    if (req.user?.role!=="USER" || req.params?.userId!==owner)
      return reject(403,"PRACTICE_STATE_OWNER_MISMATCH");
    if (Object.keys(req.query||{}).length) return reject(400,"PRACTICE_STATE_QUERY_NOT_ALLOWED");
    try {
      assertLocalFundingEnabled(env);
      const command=validateFundingCommand(req.body);
      const outcome=await fund(owner,command);
      if (!outcome || outcome.state?.ownerId!==owner || outcome.state?.productScope!=="PRACTICE" ||
          outcome.result?.verified!==true || outcome.result.operationId!==command.operationId ||
          outcome.result.event?.affectsRealCash!==false)
        return reject(503,"PRACTICE_FUNDING_UNAVAILABLE");
      return res.status(200).json({ok:true,...outcome});
    } catch (error) {
      const code=error?.code||error?.message;
      if (invalid.has(code)) return reject(400,code);
      if (conflicts.has(code)) return reject(409,code);
      if (code==="PRACTICE_STATE_ACTIVE_OWNER_REQUIRED") return reject(403,code);
      if (code==="PRACTICE_STATE_NOT_FOUND") return reject(404,code);
      if (unavailable.has(code)) return reject(503,code);
      return reject(503,"PRACTICE_FUNDING_UNAVAILABLE");
    }
  };
}
