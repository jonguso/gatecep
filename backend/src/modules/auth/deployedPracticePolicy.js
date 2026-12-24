// Independent PRACTICE authorization; no REAL entitlement or grant is needed.
// Reuse 03A1's tested network/connected-database predicates, not its REAL gate.
import {assertDeployedPlanningAddresses,assertDeployedPlanningTarget} from "./deployedInvestorPlanningPolicy.js";

export const deployedPractice = env => env.PRACTICE_DEPLOYED_PERSISTENCE_ENABLED==="true";
export function practiceFailure(code) {
  const error=new Error(code);error.code=code;throw error;
}
const targetError="PRACTICE_DEPLOYED_TARGET_REQUIRED";
const nonempty=value=>typeof value==="string"&&value.trim().length>0;
export function assertDeployedPracticeEnabled(env,pool) {
  const project=env.RAILWAY_PROJECT_ID,environment=env.RAILWAY_ENVIRONMENT_ID;
  if(!deployedPractice(env)||env.NODE_ENV!=="production"||env.UAT_RELEASE!=="AUTHORIZED"||
    env.REAL_LOCAL_UAT_ENABLED==="true"||env.VERCEL!=null||
    !nonempty(project)||!nonempty(environment)||project!==env.GATECEP_UAT_PROJECT_ID||
    environment!==env.GATECEP_UAT_ENVIRONMENT_ID||env.PGSERVICE||env.PGSERVICEFILE||env.PGHOSTADDR)
    practiceFailure(targetError);
  if(!pool)return;
  const configured=env.DATABASE_URL;
  if(!nonempty(configured)||pool.options?.connectionString!==configured)practiceFailure(targetError);
  let url;
  try{url=new URL(configured);}catch{practiceFailure(targetError);}
  if(!["postgres:","postgresql:"].includes(url.protocol)||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.railway\.internal$/.test(url.hostname)||
    (url.port!==""&&url.port!=="5432")||url.pathname!=="/railway"||url.search||url.hash||
    !url.username||!url.password)practiceFailure(targetError);
  return url.hostname;
}
export function checkDeployedPracticeAddresses(addresses) {
  try{assertDeployedPlanningAddresses(addresses);}catch{practiceFailure(targetError);}
}
export function checkDeployedPracticeTarget(rows,addresses,write) {
  try{assertDeployedPlanningTarget(rows,addresses,write);}catch{practiceFailure(targetError);}
}
// Called only with owner record read under the transaction's owner lock (writes).
// UTC session timezone is set by the callers, including for legacy timestamp columns.
// Never choose a cutoff automatically. A missing server row for an older account
// is not consent to discard or replace assets in its original device.
export function assertNewPracticeOwner(env,auth,now=Date.now()) {
  const cutoff=env.PRACTICE_DEPLOYED_STARTER_NOT_BEFORE;
  if(env.PRACTICE_DEPLOYED_STARTER_ENABLED!=="true"||typeof cutoff!=="string"||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(cutoff)||
    !Number.isFinite(Date.parse(cutoff))||new Date(cutoff).toISOString()!==cutoff||
    Date.parse(cutoff)>now)practiceFailure("PRACTICE_DEPLOYED_STARTER_HELD");
  const raw=auth?.account_created_at;
  const created=raw instanceof Date?raw.getTime():typeof raw==="string"?Date.parse(raw):NaN;
  if(!Number.isFinite(created)||created<Date.parse(cutoff)||created>now)
    practiceFailure("PRACTICE_LEGACY_RECOVERY_REQUIRED");
}
// Both checks must remain true up to COMMIT or disclosure. No mode switch mid-transaction.
export function recheckPracticeRuntime(env,pool,deployed,host,checkLocal) {
  if(deployed!==deployedPractice(env)||checkLocal(env,pool)!==host)practiceFailure(targetError);
}
