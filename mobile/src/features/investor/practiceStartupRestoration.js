import {deployedPracticeRequested,assertDeployedInvestorWeb} from "../../config/deployedInvestorWebPolicy.js";
// Local UAT restoration: the server owns Practice DNA, not browser presence.
// Only verified missing PRACTICE cache records may be restored; no REAL or goal writes.
import { restoreVerifiedPracticeState } from "./practiceStateStartupRestoration.js";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const keys = [
  "investorProfile", "investorDNA", "wealthBlueprint", "practicePortfolio",
  "practiceSimulatedTrades", "practiceFundingEvents", "practicePendingFundingIntent",
  "practiceExecutionHistory", "practicePortfolioCreated", "practiceStateAuthority", "practiceStateRecoveryStarted", "practiceFundingCacheSyncPending", "practiceServerFundingIntent",
  "practiceCorporateActionProjections", "questionnaireCompleted",
  "onboardingCompleted", "practiceDnaAuthority", "practiceOmsAuthority", "practiceOmsCacheSyncPending",
  "practiceActiveBasketExecution.uat14b2c1", "activeBasketExecution"
];
const choices = {
  goal:["HOME_PURCHASE","FINANCIAL_FREEDOM","RETIREMENT","WEALTH_GROWTH","DIVIDEND_INCOME"],
  timeHorizon:["UNDER_1_YEAR","1_3_YEARS","3_5_YEARS","5_PLUS_YEARS","10_PLUS_YEARS"],
  marketDrop:["BUY_MORE","WAIT","UNSURE","SELL"],
  contribution:["MONTHLY","FLEXIBLE","QUARTERLY","ONE_TIME"],
  experience:["NONE","BEGINNER","INTERMEDIATE","ADVANCED"]
};
const inputKeys = [...Object.keys(choices),"amount"];
const compareKeys = [...inputKeys,"version","riskProfile","riskScore","confidenceScore","investorType","recommendedStrategy"];
const identityKeys = new Set(["firstName","lastName","createdAt","updatedAt","profile"]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}
const isRecord = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
const has = value => value !== null && value !== undefined;
const eq = (a,b) => compareKeys.every(key => a[key] === b[key]);

function parseRecord(raw) {
  if (!has(raw)) return null;
  try {
    const value = JSON.parse(raw);
    if (!isRecord(value)) fail("PRACTICE_LOCAL_RECORD_INVALID");
    return value;
  } catch {
    fail("PRACTICE_LOCAL_RECORD_INVALID");
  }
}

function questionnaire(dna, owner, legacy) {
  if (!isRecord(dna) || dna.userId !== owner || dna.id !== "DNA-"+owner ||
      (dna.productScope !== "PRACTICE" && !(legacy && !has(dna.productScope))) ||
      (has(dna.product_scope) && dna.product_scope!=="PRACTICE") ||
      dna.version !== "1.0.0") fail("PRACTICE_DNA_OWNER_SCOPE_UNVERIFIED");
  const payload = {};
  for (const [key,allowed] of Object.entries(choices)) {
    if (!allowed.includes(dna[key])) fail("PRACTICE_DNA_INVALID");
    payload[key] = dna[key];
  }
  if (!Number.isFinite(dna.amount) || dna.amount <= 0 ||
      !Number.isFinite(dna.riskScore) || dna.riskScore < 0 || dna.riskScore > 100 ||
      !Number.isFinite(dna.confidenceScore) || dna.confidenceScore < 0 || dna.confidenceScore > 100 ||
      !["CONSERVATIVE","BALANCED","GROWTH","AGGRESSIVE"].includes(dna.riskProfile) ||
      typeof dna.investorType !== "string" || !dna.investorType ||
      typeof dna.recommendedStrategy !== "string" || !dna.recommendedStrategy) fail("PRACTICE_DNA_INVALID");
  return {...payload,amount:dna.amount};
}

export function validatePracticeDnaRecord(data, owner) {
  if (data?.ok !== true) fail("PRACTICE_DNA_UNAVAILABLE");
  questionnaire(data.dna,owner,false);
  const blueprint = data.wealthBlueprint;
  const allocation=blueprint?.allocation;
  if (!isRecord(blueprint) || blueprint.goal !== data.dna.goal ||
      blueprint.investorType !== data.dna.investorType ||
      blueprint.riskProfile !== data.dna.riskProfile ||
      blueprint.strategy !== data.dna.recommendedStrategy ||
      !isRecord(allocation) || !["equity","cash","income"].every(key =>
        Number.isFinite(allocation[key]) && allocation[key]>=0 && allocation[key]<=100) ||
      allocation.equity + allocation.cash + allocation.income !== 100) fail("PRACTICE_DNA_INVALID");
  return {dna:data.dna,wealthBlueprint:blueprint};
}

function localEvidence(raw, owner) {
  const profile=parseRecord(raw.investorProfile);
  const nested=profile?.profile;
  if (has(nested) && !isRecord(nested)) fail("PRACTICE_LOCAL_RECORD_INVALID");
  const direct=parseRecord(raw.investorDNA);
  const candidates=[direct,profile?.investorDNA,nested?.investorDNA,nested?.dna].filter(has);
  // Legacy Welcome Journey provenance can authorize first enrollment.
  // Without that evidence, an unclassified record can only be confirmed
  // against an existing authoritative server PRACTICE record.
  const legacy=nested?.customerPath==="DEMO_INVESTOR" && nested?.questionnaireCompleted===true &&
    isRecord(nested?.dna);
  const localDNA=candidates[0] || null;
  const requiresServerConfirmation=!legacy && candidates.some(candidate=>!has(candidate?.productScope));
  if (localDNA) {
    for (const candidate of candidates) {
      // Validate the shape, owner, ID, version and explicit scope before
      // fetching. Missing scope alone is deferred, never adopted here.
      questionnaire(candidate,owner,true);
      if (!eq(candidate,localDNA)) fail("PRACTICE_DNA_CONFLICT");
    }
    if (legacy && !eq(nested.dna,localDNA)) fail("PRACTICE_DNA_CONFLICT");
  }
  const portfolio=parseRecord(raw.practicePortfolio);
  if (portfolio) {
    for (const key of ["ownerId","owner_id","userId"]) {
      if (has(portfolio[key]) && portfolio[key]!==owner) fail("PRACTICE_PORTFOLIO_OWNER_UNVERIFIED");
    }
    if ((has(portfolio.productScope) && portfolio.productScope!=="PRACTICE") ||
        (has(portfolio.product_scope) && portfolio.product_scope!=="PRACTICE")) fail("PRACTICE_PORTFOLIO_OWNER_UNVERIFIED");
  }
  const activePortfolio=Boolean(portfolio && (
    portfolio.status==="ACTIVE" || (Array.isArray(portfolio.holdings) && portfolio.holdings.length>0)
  ));
  const profileEvidence=Boolean(profile && (
    Object.keys(profile).some(key=>!identityKeys.has(key)) ||
    (nested && Object.keys(nested).some(key=>key!=="firstName" && key!=="lastName"))
  ));
  const activityEvidence=["practiceSimulatedTrades","practiceFundingEvents","practiceCorporateActionProjections","practiceExecutionHistory"].some(key=>{
    if (!has(raw[key])) return false;
    try { const value=JSON.parse(raw[key]);
      if (key==="practiceExecutionHistory" && isRecord(value)) return Object.keys(value).length>0;
      return !Array.isArray(value) || value.length>0;
    }
    catch { return true; }
  });
  const flagEvidence=["questionnaireCompleted","onboardingCompleted","practicePortfolioCreated"].some(key=>
    has(raw[key]) && raw[key]!=="false");
  const previousEvidence=Boolean(localDNA || portfolio || profileEvidence || activityEvidence || flagEvidence ||
    ["wealthBlueprint","practicePendingFundingIntent","practiceDnaAuthority","practiceStateAuthority","practiceStateRecoveryStarted","practiceFundingCacheSyncPending","practiceServerFundingIntent"].some(key=>has(raw[key])));
  return {localDNA,activePortfolio,previousEvidence,profile,requiresServerConfirmation};
}

function localApiBase(value) {
  if(deployedPracticeRequested())return assertDeployedInvestorWeb(value,"PRACTICE");
  let url;
  try { url=new URL(value); } catch { fail("PRACTICE_DNA_LOCAL_API_REQUIRED"); }
  if (url.protocol!=="http:" || !["localhost","127.0.0.1","[::1]"].includes(url.hostname) ||
      url.port!=="4000" || url.username || url.password || url.search || url.hash ||
      (url.pathname!=="/" && url.pathname!=="")) fail("PRACTICE_DNA_LOCAL_API_REQUIRED");
  return url.origin;
}

export function createPracticeStartupRestorer({readExact,writeExact,fetchImpl,readSession,apiUrl,digestUtf8,commitMissing,omsEnabled=()=>false,restoreOmsAtStartup,verifyRestoredContext,starterEnabled=()=>false,readStarterStatus}) {
  async function assertSession({ownerId,token,isCancelled=()=>false}) {
    if (isCancelled() || typeof ownerId!=="string" || !UUID.test(ownerId) || typeof token!=="string" || !token) fail("PRACTICE_STARTUP_SESSION_CHANGED");
    const current=await readSession();
    if (isCancelled() || current?.ownerId!==ownerId || current?.token!==token) fail("PRACTICE_STARTUP_SESSION_CHANGED");
    return current;
  }

  async function resolve(session, {firstName,lastName,confirmFirstTime=false}={}) {
    const currentSession=await assertSession(session);
    const {ownerId,token}=session;
    const prefix="gatecep:"+ownerId+":";
    const apiBase=localApiBase(apiUrl);
    if (!String(firstName||"").trim() || !String(lastName||"").trim()) fail("AUTHENTICATED_INVESTOR_NAME_REQUIRED");
    async function snapshot() {
      const raw=Object.fromEntries(await Promise.all(keys.map(async key=>[key,await readExact(prefix+key)])));
      await assertSession(session);
      return raw;
    }
    const raw=await snapshot();
    const evidence=localEvidence(raw,ownerId);
    const combined=omsEnabled()===true;
    const starter=combined&&starterEnabled(ownerId)===true;
    // Deployed mode cannot reach any legacy browser DNA enrollment or
    // first-time identity seeding branch, even if a feature is misconfigured.
    if(deployedPracticeRequested()&&(!combined||!starter))fail("PRACTICE_OMS_ACTIVATION_REQUIRED");
    // Dedicated first setup cannot adopt legacy browser money or context.
    // Identity-only profiles and explicit false completion flags are harmless.
    async function requireEmptyStarterBrowser(){
      const falseFlags=new Set(["questionnaireCompleted","onboardingCompleted","practicePortfolioCreated"]);
      if(evidence.previousEvidence||keys.some(k=>k!=="investorProfile"&&has(raw[k])&&
        !(falseFlags.has(k)&&raw[k]==="false"))||has(await readExact(prefix+"ManualPortfolio")))
        fail("PRACTICE_DNA_RECOVERY_REQUIRED");
      const aliases=(currentSession.aliases||[]).filter(v=>typeof v==="string")
        .map(v=>v.trim().toLowerCase()).filter(v=>v&&v!==ownerId&&v!=="guest"&&v!=="demo"&&!v.includes(":"));
      for(const alias of new Set(aliases))
        for(const k of [...keys,"ManualPortfolio"])
          if(has(await readExact("gatecep:"+alias+":"+k)))fail("PRACTICE_DNA_RECOVERY_REQUIRED");
      const current=await snapshot();
      if(keys.some(k=>current[k]!==raw[k]))fail("PRACTICE_LOCAL_STATE_CHANGED");
    }
    async function starterStatus(){
      if(typeof readStarterStatus!=="function")fail("PRACTICE_STARTER_UNAVAILABLE");
      const status=await readStarterStatus(session);
      await assertSession(session);
      if(status?.ownerId!==ownerId||status.productScope!=="PRACTICE")fail("PRACTICE_STARTER_UNAVAILABLE");
      return status;
    }
    const omsEvidence=raw.practiceOmsAuthority!==null||raw.practiceOmsCacheSyncPending!==null;
    if(!combined&&omsEvidence)fail("PRACTICE_OMS_ACTIVATION_REQUIRED");

    async function request(method,payload) {
      await assertSession(session);
      const response=await fetchImpl(apiBase+"/investor-dna"+(method==="GET"?"/"+encodeURIComponent(ownerId):""),{
        method,redirect:"error",cache:"no-store",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
        ...(method==="POST"?{body:JSON.stringify(payload)}:{})
      });
      const data=await response.json();
      await assertSession(session);
      if (method==="GET" && response.status===404 && data?.ok===false && data.code==="PRACTICE_DNA_NOT_FOUND") return null;
      if (response.status===409 && data?.ok===false &&
          ["PRACTICE_LEGACY_RECOVERY_REQUIRED","PRACTICE_STARTER_PARTIAL_STATE"].includes(data.code))fail(data.code);
      if (!response.ok || (method==="GET"?response.status!==200:![200,201].includes(response.status))) fail("PRACTICE_DNA_UNAVAILABLE");
      return validatePracticeDnaRecord(data,ownerId);
    }

    let record=await request("GET");
    // An unclassified browser record without prior Welcome provenance
    // may be compared to an existing authenticated server record, but
    // must never initiate enrollment, even after first-time confirmation.
    if (!record && (omsEvidence || (combined && (raw["practiceActiveBasketExecution.uat14b2c1"]!==null || raw.activeBasketExecution!==null)))) fail("PRACTICE_DNA_AUTHORITY_MISSING");
    if (!record && evidence.requiresServerConfirmation) fail("PRACTICE_DNA_OWNER_SCOPE_UNVERIFIED");
    if (!record && combined && !starter) fail("PRACTICE_OMS_FIRST_TIME_HELD");
    if (!record && starter) {
      await requireEmptyStarterBrowser();
      const status=await starterStatus();
      if(status.status!=="WELCOME_REQUIRED")fail("PRACTICE_STARTER_UNAVAILABLE");
      await requireEmptyStarterBrowser();
      // Never seed shared profile or browser DNA in the persistent Practice flow.
      return {status:confirmFirstTime?"FIRST_TIME_CONFIRMED":"FIRST_TIME_CONFIRMATION_REQUIRED"};
    }
    if (!record && evidence.localDNA) {
      // An existing scoped server cache followed by a missing server row
      // is inconsistent, not authorization to recreate a record.
      if (has(raw.practiceDnaAuthority) || has(raw.practiceStateAuthority) || has(raw.practiceStateRecoveryStarted) || has(raw.practiceFundingCacheSyncPending) || has(raw.practiceServerFundingIntent)) fail("PRACTICE_DNA_AUTHORITY_MISSING");
      const current=await snapshot();
      if (keys.some(key=>current[key]!==raw[key])) fail("PRACTICE_LOCAL_STATE_CHANGED");
      record=await request("POST",questionnaire(evidence.localDNA,ownerId,true));
    }

    if (!record) {
      if (evidence.previousEvidence) fail("PRACTICE_DNA_RECOVERY_REQUIRED");
      // Username/email namespaces are not identity authority. Their mere
      // presence can prevent misclassifying an older account as first-time.
      const aliases=(currentSession.aliases||[]).filter(value=>typeof value==="string")
        .map(value=>value.trim().toLowerCase())
        .filter(value=>value && value!==ownerId && value!=="guest" && value!=="demo" && !value.includes(":"));
      for (const alias of new Set(aliases)) {
        for (const key of ["investorDNA","wealthBlueprint","investorProfile","practicePortfolio","onboardingCompleted"]) {
          if (has(await readExact("gatecep:"+alias+":"+key))) fail("PRACTICE_DNA_RECOVERY_REQUIRED");
        }
      }
      await assertSession(session);
      if (!confirmFirstTime) return {status:"FIRST_TIME_CONFIRMATION_REQUIRED"};
      const current=await snapshot();
      if (keys.some(key=>current[key]!==raw[key])) fail("PRACTICE_LOCAL_STATE_CHANGED");
      // Only a first-time, identity-only profile is changed here. Existing
      // goals/holdings/profiles are never merged into or overwritten by restoration.
      await assertSession(session);
      await writeExact(prefix+"investorProfile",JSON.stringify({
        ...(evidence.profile||{}),firstName:String(firstName).trim(),lastName:String(lastName).trim()
      }));
      await assertSession(session);
      return {status:"FIRST_TIME_CONFIRMED"};
    }
    // For unclassified historical records this exact comparison provides
    // server-backed confirmation, not scope relabeling or a local DNA write.
    // Every candidate was already checked against the same owner and
    // localDNA, including denial of any explicitly REAL scope.
    if (evidence.localDNA && !eq(evidence.localDNA,record.dna)) fail("PRACTICE_DNA_CONFLICT");
    const latest=await snapshot();
    if (keys.some(key=>latest[key]!==raw[key])) fail("PRACTICE_LOCAL_STATE_CHANGED");
    if(starter){
      const status=await starterStatus();
      if(status.status==="STARTER_REQUIRED"){
        await requireEmptyStarterBrowser();
        if(status.plan?.ownerId!==ownerId||status.plan.productScope!=="PRACTICE"||
          status.plan.dnaId!==record.dna.id||status.plan.dnaUpdatedAt!==record.dna.updatedAt)
          fail("PRACTICE_STARTER_PREVIEW_INVALID");
        return {status:"FIRST_TIME_STARTER_REQUIRED",plan:status.plan};
      }
      if(status.status!=="READY")fail("PRACTICE_STARTER_UNAVAILABLE");
    }
    let practiceState;
    if(combined){
      if(typeof restoreOmsAtStartup!=="function")fail("PRACTICE_OMS_STARTUP_REQUIRED");
      practiceState=await restoreOmsAtStartup(session);
      await assertSession(session);
      if(practiceState?.state?.ownerId!==ownerId||practiceState.state.productScope!=="PRACTICE"||
        practiceState?.oms?.ownerId!==ownerId||practiceState.oms.productScope!=="PRACTICE")
        fail("PRACTICE_OMS_STARTUP_REQUIRED");
      const after=await snapshot();
      const cacheKeys=new Set(["practicePortfolio","practiceSimulatedTrades","practiceFundingEvents",
        "practiceExecutionHistory","practicePendingFundingIntent","practiceCorporateActionProjections",
        "practiceStateAuthority","practiceStateRecoveryStarted","practiceFundingCacheSyncPending",
        "practiceServerFundingIntent","practiceOmsAuthority","practiceOmsCacheSyncPending","practiceActiveBasketExecution.uat14b2c1"]);
      if(keys.some(k=>!cacheKeys.has(k)&&after[k]!==raw[k]))
        fail("PRACTICE_LOCAL_STATE_CHANGED");
      if(Object.entries(practiceState.state.snapshot).some(([k,v])=>after[k]!==v)||
        after["practiceActiveBasketExecution.uat14b2c1"]!==practiceState.oms.executionRaw||
        after.practiceOmsCacheSyncPending!==null||after.practiceFundingCacheSyncPending!==null||
        after.practiceServerFundingIntent!==null)
        fail("PRACTICE_OMS_STARTUP_CACHE_MISMATCH");
    }else{
      practiceState=await restoreVerifiedPracticeState({
      ownerId,token,apiBase,raw,fetchImpl,assertSession:()=>assertSession(session),
      readSnapshot:snapshot,digestUtf8,commitMissing
    });
    }
    // Store only a product-scoped, read-through snapshot. Do not overwrite
    // the historical shared investorDNA/wealthBlueprint keys (REAL consumers
    // still reference them). Those consumers require separate scope alignment.
    await assertSession(session);
    await writeExact(prefix+"practiceDnaAuthority",JSON.stringify(record));
    await assertSession(session);
    if (combined && typeof verifyRestoredContext==="function") {
      // The runtime must prove the exact restored DNA, financial state and
      // OMS pair before the existing dashboard route is eligible.
      const context=await verifyRestoredContext(session,record,practiceState);
      await assertSession(session);
      if(context?.authority!=="SERVER_PRACTICE_OMS_CACHE"||context.ownerId!==ownerId||
        context.productScope!=="PRACTICE"||context.journey?.hasPracticePortfolio!==true||
        !eq(context.investorDNA||{},record.dna))
        fail("PRACTICE_OMS_CONTEXT_REQUIRED");
      return {status:"DASHBOARD_READY",source:"PRACTICE_OMS"};
    }
    if (combined || (practiceState && (practiceState.restoredOnDevice || !evidence.localDNA)))
      return {status:"PRACTICE_STATE_RESTORED_CONTEXT_HELD"};
    if (!evidence.activePortfolio) return {status:"PRACTICE_PORTFOLIO_RESTORATION_REQUIRED"};
    if (!evidence.localDNA) return {status:"PRACTICE_DNA_CONTEXT_RESTORATION_REQUIRED"};
    return {status:"DASHBOARD_READY"};
  }
  return Object.freeze({resolve,assertSession});
}
