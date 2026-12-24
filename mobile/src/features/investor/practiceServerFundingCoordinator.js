import {deployedPracticeRequested,assertDeployedInvestorWeb} from "../../config/deployedInvestorWebPolicy.js";
// Authenticated local-web Practice funding authority. The server alone mutates
// simulated balances and history. No local writer fallback and no REAL access.
import {PRACTICE_STATE_KEYS,restoreVerifiedPracticeState,commitMissingPracticeState,
  validatePracticeSnapshot} from "./practiceStateStartupRestoration.js";
import {FUNDING_SYNC_PENDING} from "./practiceFundingCacheReconciliation.js";
export const SERVER_FUNDING_INTENT="practiceServerFundingIntent";
const A="practiceStateAuthority", J="practiceStateRecoveryStarted";
const P="practicePortfolio", F="practiceFundingEvents";
const OMS_GUARDS=["practiceOmsCacheSyncPending","practiceOmsAuthority","practiceActiveBasketExecution.uat14b2c1"];
const keys=[...PRACTICE_STATE_KEYS,A,J,FUNDING_SYNC_PENDING,SERVER_FUNDING_INTENT,...OMS_GUARDS];
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const op=/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const sha=/^[a-f0-9]{64}$/;
const bad=new Set(["__proto__","constructor","prototype"]);
function require(ok,code){if(!ok){const e=new Error(code);e.code=code;throw e;}}
const record=x=>x!==null && typeof x==="object" && !Array.isArray(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function parse(raw){try{return JSON.parse(raw);}catch{require(false,"PRACTICE_SERVER_FUNDING_INVALID_RECORD");}}
function cents(n){
  require(typeof n==="number" && Number.isFinite(n) && n>=0 &&
    Number.isSafeInteger(Math.round(n*100)) && Math.abs(n*100-Math.round(n*100))<=1e-7,
    "INVALID_PRACTICE_FUNDING_AMOUNT");
  return Math.round(n*100);
}
function checkedInput({operationId,type,amount}={}){
  require(typeof operationId==="string" && op.test(operationId) && !bad.has(operationId),"INVALID_PRACTICE_OPERATION_ID");
  require(["PRACTICE_DEPOSIT","PRACTICE_WITHDRAWAL"].includes(type),"INVALID_PRACTICE_FUNDING_TYPE");
  require(cents(amount)>0,"INVALID_PRACTICE_FUNDING_AMOUNT");
  return {operationId,type,amount};
}
function checkedIntent(raw,owner){
  if(raw===null)return null;
  const i=parse(raw);
  require(record(i) && Object.keys(i).length===8 && i.ownerId===owner && i.productScope==="PRACTICE" &&
    i.intentVersion===1 && Number.isSafeInteger(i.expectedRevision) && i.expectedRevision>=1 &&
    typeof i.expectedSha256==="string" && sha.test(i.expectedSha256),"PRACTICE_SERVER_FUNDING_INTENT_INVALID");
  checkedInput(i);
  return i;
}
function localApiBase(value){
  if(deployedPracticeRequested())return assertDeployedInvestorWeb(value,"PRACTICE");
  let u;try{u=new URL(value);}catch{require(false,"PRACTICE_SERVER_FUNDING_LOCAL_ONLY");}
  require(u.protocol==="http:" && ["127.0.0.1","localhost","[::1]"].includes(u.hostname) &&
    u.port==="4000" && !u.username && !u.password && !u.search && !u.hash && u.pathname==="/",
    "PRACTICE_SERVER_FUNDING_LOCAL_ONLY");
  return u.origin;
}
async function checkState(state,owner,digestUtf8){
  require(record(state) && state.ownerId===owner && state.productScope==="PRACTICE" &&
    state.snapshotVersion===1 && ["LOCAL_UAT_LEGACY_BASELINE","SERVER_INITIALIZED"].includes(state.source) &&
    Number.isSafeInteger(state.stateRevision) && state.stateRevision>=1 &&
    typeof state.sha256==="string" && sha.test(state.sha256),"PRACTICE_SERVER_FUNDING_STATE_INVALID");
  const snapshot=validatePracticeSnapshot(owner,state.snapshot);
  const digest=await digestUtf8(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,snapshot}));
  require(digest===state.sha256,"PRACTICE_SERVER_FUNDING_DIGEST_MISMATCH");
  return {...state,snapshot,portfolio:parse(snapshot[P]),events:snapshot[F]===null?[]:parse(snapshot[F])};
}
function completion(state,intent){
  const p=state.portfolio;
  const operations=p.practiceOperations||{};
  const matches=state.events.filter(e=>e?.id==="practice-funding-"+intent.operationId||e?.operationId===intent.operationId);
  if(!Object.hasOwn(operations,intent.operationId)){
    require(matches.length===0,"PRACTICE_SERVER_FUNDING_EVIDENCE_CONFLICT");
    return null;
  }
  const marker=operations[intent.operationId];
  const fingerprint=intent.type+":"+cents(intent.amount);
  require(state.stateRevision>intent.expectedRevision && record(marker) && marker.kind==="PRACTICE_FUNDING" &&
    marker.type===intent.type && marker.fingerprint===fingerprint && marker.amount===intent.amount &&
    typeof marker.appliedAt==="string" && Number.isFinite(Date.parse(marker.appliedAt)) &&
    matches.length===1,"PRACTICE_SERVER_FUNDING_EVIDENCE_CONFLICT");
  const before=cents(marker.previousAvailableCash),after=cents(marker.availableCashAfter);
  require(after===before+(intent.type==="PRACTICE_DEPOSIT"?1:-1)*cents(intent.amount),
    "PRACTICE_SERVER_FUNDING_EVIDENCE_CONFLICT");
  const event={id:"practice-funding-"+intent.operationId,operationId:intent.operationId,
    operationFingerprint:fingerprint,type:intent.type,amount:intent.amount,
    previousAvailableCash:marker.previousAvailableCash,availableCashAfter:marker.availableCashAfter,
    source:"GATECEP_PRACTICE_FUNDS",isPractice:true,affectsRealCash:false,createdAt:marker.appliedAt};
  require(same(matches[0],event),"PRACTICE_SERVER_FUNDING_EVIDENCE_CONFLICT");
  return {operationId:intent.operationId,availableCash:p.availableCash,event,verified:true};
}
export function createServerPracticeFundingCoordinator({apiUrl,readSession,getStorage,withLock,
  fetchImpl,digestUtf8,assertLocalWeb,beforeFunding,requirePracticeMode=()=>false}){
  async function run(owner,work,expectedToken){
    // Browser tab-level and same-origin cross-tab serialization. No session token
    // is retained or stored in the pending intent.
    const apiBase=localApiBase(apiUrl);
    assertLocalWeb();
    require(typeof owner==="string" && uuid.test(owner),"PRACTICE_SERVER_FUNDING_OWNER_REQUIRED");
    const session=await readSession();
    const scoped=requirePracticeMode()===true;
    const validMode=s=>!scoped||(s?.role==="USER"&&s?.productMode==="PRACTICE");
    require(session?.ownerId===owner && typeof session.token==="string" && session.token &&
      (expectedToken===undefined||expectedToken===session.token)&&validMode(session),
      "PRACTICE_SERVER_FUNDING_SESSION_CHANGED");
    const token=session.token;
    async function assertSession(){
      assertLocalWeb();
      const current=await readSession();
      require(current?.ownerId===owner && current.token===token&&validMode(current)&&requirePracticeMode()===scoped,"PRACTICE_SERVER_FUNDING_SESSION_CHANGED");
    }
    if(typeof beforeFunding==="function"){
      await assertSession();
      await beforeFunding(owner);
      await assertSession();
    }
    return withLock("gatecep-practice-server-funding:"+owner,async()=>{
      await assertSession();
      const storage=getStorage(),prefix="gatecep:"+owner+":";
      require(storage && typeof storage.getItem==="function" && typeof storage.setItem==="function" &&
        typeof storage.removeItem==="function","PRACTICE_STATE_WEB_STORAGE_REQUIRED");
      const read=()=>Object.fromEntries(keys.map(k=>[k,storage.getItem(prefix+k)]));
      const exact=(a,b)=>keys.every(k=>a[k]===b[k]);
      const url=apiBase+"/investor-dna/"+encodeURIComponent(owner)+"/practice-state";
      async function request(command){
        await assertSession();
        const response=await fetchImpl(command?url+"/funding":url,{
          method:command?"POST":"GET",cache:"no-store",redirect:"error",
          headers:{Authorization:"Bearer "+token,...(command?{"Content-Type":"application/json"}:{})},
          ...(command?{body:JSON.stringify(command)}:{})
        });
        const data=await response.json();
        await assertSession();
        return {status:response.status,ok:response.ok,data};
      }
      async function synced(){
        const raw=read();
        require(raw.practiceOmsCacheSyncPending===null,"PRACTICE_OMS_CACHE_RECOVERY_REQUIRED");
        require(scoped||raw.practiceOmsAuthority===null,"PRACTICE_OMS_ACTIVATION_REQUIRED");
        require(raw[A]!==null,"PRACTICE_SERVER_FUNDING_AUTHORITY_REQUIRED");
        require(raw.practicePendingFundingIntent===null,"PRACTICE_SERVER_FUNDING_LEGACY_INTENT_HELD");
        checkedIntent(raw[SERVER_FUNDING_INTENT],owner);
        const reply=await request();
        require(reply.status===200 && reply.ok && reply.data?.ok===true,"PRACTICE_SERVER_FUNDING_STATE_UNAVAILABLE");
        const state=await checkState(reply.data.state,owner,digestUtf8);
        await restoreVerifiedPracticeState({ownerId:owner,token,apiBase,raw,
          fetchImpl:async()=>({status:reply.status,ok:reply.ok,json:async()=>reply.data}),
          assertSession,readSnapshot:async()=>read(),digestUtf8,
          commitMissing:plan=>commitMissingPracticeState(storage,plan)});
        await assertSession();
        const latest=read(),m=parse(latest[A]);
        require(record(m)&&m.ownerId===owner&&m.productScope==="PRACTICE"&&
          m.stateRevision===state.stateRevision&&m.sha256===state.sha256&&
          latest[FUNDING_SYNC_PENDING]===null&&
          PRACTICE_STATE_KEYS.every(k=>latest[k]===state.snapshot[k]) &&
          latest[SERVER_FUNDING_INTENT]===raw[SERVER_FUNDING_INTENT],
          "PRACTICE_SERVER_FUNDING_CACHE_MISMATCH");
        return {state,raw:latest,intent:checkedIntent(latest[SERVER_FUNDING_INTENT],owner)};
      }
      async function clear(current){
        await assertSession();
        require(exact(read(),current.raw)&&current.intent!==null,"PRACTICE_SERVER_FUNDING_LOCAL_CONFLICT");
        storage.removeItem(prefix+SERVER_FUNDING_INTENT);
        const expected={...current.raw,[SERVER_FUNDING_INTENT]:null};
        require(exact(read(),expected),"PRACTICE_SERVER_FUNDING_LOCAL_CONFLICT");
      }
      async function post(current,i){
        const original=current.raw[SERVER_FUNDING_INTENT];
        await assertSession();
        require(exact(read(),current.raw)&&original!==null&&same(checkedIntent(original,owner),i),
          "PRACTICE_SERVER_FUNDING_LOCAL_CONFLICT");
        const command={operationId:i.operationId,type:i.type,amount:i.amount,
          expectedRevision:i.expectedRevision,expectedSha256:i.expectedSha256};
        const reply=await request(command);
        if(reply.status===409 && reply.data?.ok===false &&
          ["PRACTICE_STATE_STALE_REVISION","INSUFFICIENT_PRACTICE_CASH"].includes(reply.data.code)){
          const observed=await synced();
          require(observed.raw[SERVER_FUNDING_INTENT]===original,"PRACTICE_SERVER_FUNDING_LOCAL_CONFLICT");
          const done=completion(observed.state,i);
          if(done){await clear(observed);return {...done,alreadyApplied:true};}
          if((reply.data.code==="PRACTICE_STATE_STALE_REVISION" && observed.state.stateRevision>i.expectedRevision)||
            (reply.data.code==="INSUFFICIENT_PRACTICE_CASH" && observed.state.stateRevision===i.expectedRevision &&
              observed.state.sha256===i.expectedSha256)){
            await clear(observed);
          }
          require(false,reply.data.code);
        }
        require(reply.ok&&reply.status===200&&reply.data?.ok===true&&
          typeof reply.data.changed==="boolean"&&reply.data.result?.verified===true,
          "PRACTICE_SERVER_FUNDING_WRITE_UNCONFIRMED");
        const returned=await checkState(reply.data.state,owner,digestUtf8);
        const proof=completion(returned,i),r=reply.data.result;
        require(proof&&r.operationId===i.operationId&&same(r.event,proof.event)&&
          r.currentAvailableCash===returned.portfolio.availableCash&&r.availableCash===proof.event.availableCashAfter&&
          typeof r.alreadyApplied==="boolean"&&(!reply.data.changed||!r.alreadyApplied),
          "PRACTICE_SERVER_FUNDING_WRITE_UNCONFIRMED");
        // Independently read back PostgreSQL; only the verified GET may advance
        // the cache, never an optimistic response or a browser-local calculation.
        const observed=await synced();
        require(observed.raw[SERVER_FUNDING_INTENT]===original&&
          observed.state.stateRevision>=returned.stateRevision&&
          (observed.state.stateRevision!==returned.stateRevision||observed.state.sha256===returned.sha256),
          "PRACTICE_SERVER_FUNDING_WRITE_UNCONFIRMED");
        const done=completion(observed.state,i);
        require(done&&same(done.event,proof.event),"PRACTICE_SERVER_FUNDING_WRITE_UNCONFIRMED");
        await clear(observed);
        return {...done,alreadyApplied:r.alreadyApplied};
      }
      return work({synced,clear,post,read,storage,prefix,assertSession,exact});
    });
  }
  async function recover(owner,expectedToken){
    return run(owner,async c=>{
      const current=await c.synced();
      const {state,intent}=current;
      if(!intent)return {pending:false,availableCash:state.portfolio.availableCash,recoveredCount:0};
      const done=completion(state,intent);
      if(!done)return {pending:true,requiresRetry:true,intent,availableCash:state.portfolio.availableCash};
      await c.clear(current);
      return {pending:false,recovered:true,...done};
    },expectedToken);
  }
  async function submit(input){
    const {owner}=input||{};
    const cmd=checkedInput(input);
    return run(owner,async c=>{
      const current=await c.synced();
      require(!current.intent,"PRACTICE_PENDING_FUNDING_REQUIRES_RECOVERY");
      const {state}=current;
      require(!Object.hasOwn(state.portfolio.practiceOperations||{},cmd.operationId)&&
        !state.events.some(e=>e?.operationId===cmd.operationId||e?.id==="practice-funding-"+cmd.operationId),
        "PRACTICE_OPERATION_CONFLICT");
      if(cmd.type==="PRACTICE_WITHDRAWAL")require(cents(cmd.amount)<=cents(state.portfolio.availableCash),"INSUFFICIENT_PRACTICE_CASH");
      const intent={ownerId:owner,productScope:"PRACTICE",intentVersion:1,...cmd,
        expectedRevision:state.stateRevision,expectedSha256:state.sha256};
      await c.assertSession();
      require(c.exact(c.read(),current.raw),"PRACTICE_SERVER_FUNDING_LOCAL_CONFLICT");
      const raw=JSON.stringify(intent);
      c.storage.setItem(c.prefix+SERVER_FUNDING_INTENT,raw);
      const reserved={...current.raw,[SERVER_FUNDING_INTENT]:raw};
      require(c.exact(c.read(),reserved),"PRACTICE_SERVER_FUNDING_LOCAL_CONFLICT");
      return c.post({...current,raw:reserved,intent},intent);
    });
  }
  async function retry(owner){
    return run(owner,async c=>{
      const current=await c.synced(),i=current.intent;
      require(i,"PRACTICE_PENDING_FUNDING_NOT_FOUND");
      const done=completion(current.state,i);
      if(done){await c.clear(current);return {...done,alreadyApplied:true};}
      // If a different committed operation advanced the authority, the old
      // exact command can no longer execute. Do not silently rebase it.
      if(current.state.stateRevision>i.expectedRevision){
        await c.clear(current);
        require(false,"PRACTICE_STATE_STALE_REVISION");
      }
      require(current.state.stateRevision===i.expectedRevision&&
        current.state.sha256===i.expectedSha256,"PRACTICE_SERVER_FUNDING_INTENT_CONFLICT");
      return c.post(current,i);
    });
  }
  return Object.freeze({recover,submit,retry});
}
