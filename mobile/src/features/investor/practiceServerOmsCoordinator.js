import {deployedPracticeRequested,assertDeployedInvestorWeb} from "../../config/deployedInvestorWebPolicy.js";
// Prepared local-web client for the authenticated Practice OMS. No local trade
// calculation, no automatic command replay, no legacy OMS fallback.
import {PRACTICE_STATE_KEYS,validatePracticeSnapshot} from "./practiceStateStartupRestoration.js";
import {FUNDING_SYNC_PENDING,prepareFundingCacheSync} from "./practiceFundingCacheReconciliation.js";
export const OMS_KEY="practiceActiveBasketExecution.uat14b2c1";
export const OMS_AUTHORITY="practiceOmsAuthority";
export const OMS_SYNC_PENDING="practiceOmsCacheSyncPending";
const STATE_AUTH="practiceStateAuthority", RECOVERY="practiceStateRecoveryStarted", LEGACY="activeBasketExecution";
const guards=[LEGACY,FUNDING_SYNC_PENDING,"practiceServerFundingIntent"];
const mutable=[...PRACTICE_STATE_KEYS,RECOVERY,STATE_AUTH,OMS_KEY,OMS_AUTHORITY];
const keys=[...mutable,...guards,OMS_SYNC_PENDING];
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{64}$/;
const id=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
const bad=new Set(["__proto__","constructor","prototype"]);
const statuses=new Set(["DRAFT","REVIEW","PENDING","QUEUED","ROUTED","BROKER_SELECTED","BROKER_RECEIVED","PARTIAL_FILL","FILLED","CANCELLED","REJECTED","EXPIRED"]);
const commands=new Set(["CREATE","EDIT","REPLACE_SECURITY","PREPARE","CONFIRM_PREPARED","QUEUE","ROUTE","CANCEL","DELETE","FILL","ARCHIVE","RELEASE"]);
const record=x=>x!==null&&typeof x==="object"&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const rev=x=>Number.isSafeInteger(x)&&x>=1;
function require(ok,code="PRACTICE_OMS_CACHE_CONFLICT"){if(!ok){const e=new Error(code);e.code=code;throw e;}}
function parse(x){try{return JSON.parse(x);}catch{require(false,"PRACTICE_OMS_INVALID_JSON");}}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const validId=x=>typeof x==="string"&&id.test(x)&&!bad.has(x);
function localApiBase(value){
  if(deployedPracticeRequested())return assertDeployedInvestorWeb(value,"PRACTICE");
  let u;try{u=new URL(value);}catch{require(false,"PRACTICE_OMS_LOCAL_ONLY");}
  require(u.protocol==="http:"&&["127.0.0.1","localhost","[::1]"].includes(u.hostname)&&
    u.port==="4000"&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==="/","PRACTICE_OMS_LOCAL_ONLY");
  return u.origin;
}
function inspect(x,owner,depth=0){
  require(depth<=64,"PRACTICE_OMS_INVALID_RECORD");
  if(x===null||typeof x==="string"||typeof x==="boolean")return;
  if(typeof x==="number"){require(Number.isFinite(x),"PRACTICE_OMS_INVALID_RECORD");return;}
  require(record(x)||Array.isArray(x),"PRACTICE_OMS_INVALID_RECORD");
  for(const [k,v] of Object.entries(x)){
    require(!bad.has(k),"PRACTICE_OMS_INVALID_RECORD");
    if(["ownerId","owner_id","userId","user_id"].includes(k))require(v===null||v===owner,"PRACTICE_OMS_OWNER_MISMATCH");
    if(["productScope","product_scope","executionMode"].includes(k))require(v===null||v==="PRACTICE","PRACTICE_OMS_PRODUCT_MISMATCH");
    if(["isReal","affectsRealCash","brokerExecutionConfirmed","advisoryOnly","scenarioFundingOnly"].includes(k))
      require(v!==true,"PRACTICE_OMS_PRODUCT_MISMATCH");
    if(["isPractice","practicePortfolioMutationAllowed"].includes(k))require(v!==false,"PRACTICE_OMS_PRODUCT_MISMATCH");
    inspect(v,owner,depth+1);
  }
}
function parseExecution(owner,raw){
  if(raw===null||raw==="")return null;
  require(typeof raw==="string"&&new TextEncoder().encode(raw).length<=2097152,"PRACTICE_OMS_INVALID_RECORD");
  const e=parse(raw);inspect(e,owner);
  const practice=x=>record(x)&&x.executionMode==="PRACTICE"&&x.brokerId==="GDB"&&validId(x.id);
  require(practice(e)&&Array.isArray(e.orders)&&e.orders.length<=500,"PRACTICE_OMS_INVALID_RECORD");
  const ids=new Set();
  for(const o of e.orders){
    require(practice(o)&&!ids.has(o.id)&&statuses.has(o.status)&&["BUY","SELL"].includes(o.side)&&
      typeof o.symbol==="string"&&/^[A-Z0-9][A-Z0-9.\-]{0,31}$/.test(o.symbol)&&
      Number.isFinite(o.quantity)&&o.quantity>=0&&Number.isFinite(o.price)&&o.price>=0,"PRACTICE_OMS_INVALID_RECORD");
    ids.add(o.id);
  }
  return e;
}
async function stateDigest(owner,snapshot,digest){
  return digest(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,snapshot}));
}
async function omsDigest(owner,executionRaw,digest){
  return digest(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,executionRaw}));
}
function stateMarker(owner,s,restored){
  return JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,stateRevision:s.stateRevision,sha256:s.sha256,restoredOnDevice:restored});
}
function recovery(owner,s){
  return JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,stateRevision:s.stateRevision,sha256:s.sha256});
}
function omsMarker(owner,o){
  return JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,omsRevision:o.omsRevision,sha256:o.sha256});
}
function marker(raw,owner,key){
  const m=parse(raw);
  require(record(m)&&m.ownerId===owner&&m.productScope==="PRACTICE"&&m.snapshotVersion===1&&rev(m[key])&&
    typeof m.sha256==="string"&&sha.test(m.sha256));
  if(key==="stateRevision")require(typeof m.restoredOnDevice==="boolean"&&raw===stateMarker(owner,m,m.restoredOnDevice));
  else require(raw===omsMarker(owner,m));
  return m;
}
export const omsExpected=b=>({expectedRevision:b.state.stateRevision,expectedSha256:b.state.sha256,
  expectedOmsRevision:b.oms.omsRevision,expectedOmsSha256:b.oms.sha256});
export async function verifyOmsBundle(owner,data,digest){
  require(uuid.test(owner)&&data?.ok===true,"PRACTICE_OMS_RESPONSE_INVALID");
  const {state:s,oms:o}=data;
  const scoped=x=>record(x)&&x.ownerId===owner&&x.productScope==="PRACTICE"&&x.snapshotVersion===1&&
    typeof x.sha256==="string"&&sha.test(x.sha256);
  require(scoped(s)&&scoped(o)&&rev(s.stateRevision)&&rev(o.omsRevision)&&
    ["LOCAL_UAT_LEGACY_BASELINE","SERVER_INITIALIZED"].includes(s.source),"PRACTICE_OMS_RESPONSE_INVALID");
  const snapshot=validatePracticeSnapshot(owner,s.snapshot);
  const execution=parseExecution(owner,o.executionRaw);
  require(await stateDigest(owner,snapshot,digest)===s.sha256&&await omsDigest(owner,o.executionRaw,digest)===o.sha256,
    "PRACTICE_OMS_DIGEST_MISMATCH");
  return {state:{...s,snapshot},oms:{...o},execution};
}
function pairMatches(a,b){return same(omsExpected(a),omsExpected(b));}
function checkStep(before,after,changed){
  const sd=after.state.stateRevision-before.state.stateRevision,od=after.oms.omsRevision-before.oms.omsRevision;
  require([0,1].includes(sd)&&[0,1].includes(od)&&
    (sd!==0)===(after.state.sha256!==before.state.sha256)&&
    (od!==0)===(after.oms.sha256!==before.oms.sha256)&&
    changed===(sd+od>0),"PRACTICE_OMS_COMMAND_RESPONSE_INVALID");
}
function checkCommand(command,owner){
  require(record(command)&&commands.has(command.type),"PRACTICE_OMS_COMMAND_INVALID");
  inspect(command,owner);
  // This validates the wire boundary, not the business operation. The server
  // alone applies the exact lifecycle and accounting command validators.
  const fields=command.type==="CREATE"?["type","requestId","forceNew","basket"]:
    command.type==="EDIT"?["type","executionId","orderId","patch"]:
    command.type==="REPLACE_SECURITY"?["type","executionId","orderId","security"]:
    ["ARCHIVE","RELEASE"].includes(command.type)?["type","executionId"]:
    ["type","executionId","orderIds"];
  require(Object.keys(command).length===fields.length&&fields.every(f=>Object.hasOwn(command,f)),"PRACTICE_OMS_COMMAND_INVALID");
  require(new TextEncoder().encode(JSON.stringify(command)).length<=1500000,"PRACTICE_OMS_COMMAND_INVALID");
  return JSON.parse(JSON.stringify(command));
}
function selected(raw,which){return Object.fromEntries(which.map(k=>[k,raw[k]]));}
async function planCache(owner,bundle,raw,digest,{startup=false}={}){
  require(raw.practicePendingFundingIntent===null&&raw["practiceServerFundingIntent"]===null&&raw[FUNDING_SYNC_PENDING]===null,
    "PRACTICE_OMS_FUNDING_RECOVERY_REQUIRED");
  const pending=raw[OMS_SYNC_PENDING]===null?null:parse(raw[OMS_SYNC_PENDING]);
  const targetPair=omsExpected(bundle);
  if(raw[OMS_SYNC_PENDING]!==null)require(record(pending)&&pending.ownerId===owner&&pending.productScope==="PRACTICE"&&
    pending.version===1&&same(pending.targetPair,targetPair)&&record(pending.before)&&
    Object.keys(pending.before).length===keys.length&&keys.every(k=>Object.hasOwn(pending.before,k)&&
    (pending.before[k]===null||typeof pending.before[k]==="string"))&&pending.before[OMS_SYNC_PENDING]===null,
    "PRACTICE_OMS_SYNC_TARGET_CHANGED");
  const priorRaw=pending?pending.before:raw;
  require(guards.every(k=>priorRaw[k]===raw[k]));
  const s=bundle.state,o=bundle.oms;
  // Only authenticated startup can establish missing cache authority. A
  // partially populated legacy cache may be completed, never overwritten.
  // A prior OMS marker without a financial marker is not new state.
  if(priorRaw[STATE_AUTH]===null){
    require(startup&&priorRaw[OMS_AUTHORITY]===null,"PRACTICE_OMS_STATE_AUTHORITY_REQUIRED");
    require(PRACTICE_STATE_KEYS.every(k=>priorRaw[k]===null||priorRaw[k]===s.snapshot[k]),
      "PRACTICE_OMS_BOOTSTRAP_LOCAL_CONFLICT");
    require(priorRaw[OMS_KEY]===null||priorRaw[OMS_KEY]===o.executionRaw,"PRACTICE_OMS_BOOTSTRAP_LOCAL_CONFLICT");
    if(priorRaw[OMS_KEY]===null&&priorRaw[LEGACY]!==null)
      require(priorRaw[LEGACY]===o.executionRaw,"PRACTICE_OMS_BOOTSTRAP_LOCAL_CONFLICT");
    require(priorRaw[RECOVERY]===null||priorRaw[RECOVERY]===recovery(owner,s),"PRACTICE_OMS_BOOTSTRAP_LOCAL_CONFLICT");
    const restored=priorRaw[RECOVERY]!==null||PRACTICE_STATE_KEYS.some(k=>priorRaw[k]===null&&s.snapshot[k]!==null);
    const target={...s.snapshot,[RECOVERY]:restored?recovery(owner,s):null,
      [STATE_AUTH]:stateMarker(owner,s,restored),[OMS_KEY]:o.executionRaw,[OMS_AUTHORITY]:omsMarker(owner,o)};
    for(const k of mutable)require(raw[k]===priorRaw[k]||(pending&&raw[k]===target[k]));
    const journal=JSON.stringify({ownerId:owner,productScope:"PRACTICE",version:1,targetPair,before:priorRaw});
    if(pending)require(journal===raw[OMS_SYNC_PENDING],"PRACTICE_OMS_SYNC_TARGET_CHANGED");
    return {target,journal,changed:true};
  }
  // An existing marker and exact prior bytes are mandatory outside startup.
  const oldState=marker(priorRaw[STATE_AUTH],owner,"stateRevision");
  const oldSnapshot=validatePracticeSnapshot(owner,selected(priorRaw,PRACTICE_STATE_KEYS));
  require(await stateDigest(owner,oldSnapshot,digest)===oldState.sha256&&
    priorRaw[RECOVERY]===(oldState.restoredOnDevice?recovery(owner,oldState):null));
  require(s.stateRevision>=oldState.stateRevision&&
    (s.stateRevision!==oldState.stateRevision||s.sha256===oldState.sha256));
  let oldOms=null;
  if(priorRaw[OMS_AUTHORITY]!==null){
    oldOms=marker(priorRaw[OMS_AUTHORITY],owner,"omsRevision");
    parseExecution(owner,priorRaw[OMS_KEY]);
    require(await omsDigest(owner,priorRaw[OMS_KEY],digest)===oldOms.sha256);
    require(o.omsRevision>=oldOms.omsRevision&&
      (o.omsRevision!==oldOms.omsRevision||o.sha256===oldOms.sha256));
  }else{
    require(priorRaw[OMS_KEY]===null||priorRaw[OMS_KEY]===o.executionRaw);
    // If canonical slot has never existed, do not silently replace an old
    // conflicting legacy execution. Exact captured legacy is permissible.
    if(priorRaw[OMS_KEY]===null&&priorRaw[LEGACY]!==null)
      require(priorRaw[LEGACY]===o.executionRaw);
  }
  const advanced=s.stateRevision>oldState.stateRevision;
  if(advanced&&(!oldOms||o.omsRevision===oldOms.omsRevision)){
    // ARCHIVE can advance only the financial history while leaving OMS bytes
    // unchanged. Prove the exact existing closed-execution archive format;
    // remaining advancement must be the original funding-only replay.
    let fundingTarget=s;
    const H="practiceExecutionHistory";
    if(oldSnapshot[H]!==s.snapshot[H]){
      const e=bundle.execution;
      require(oldOms&&e?.orders?.length&&e.orders.every(x=>["FILLED","CANCELLED","REJECTED","EXPIRED"].includes(x.status)),
        "PRACTICE_OMS_ARCHIVE_UNPROVEN");
      const before=oldSnapshot[H]===null?[]:parse(oldSnapshot[H]),after=parse(s.snapshot[H]);
      require(Array.isArray(before)&&Array.isArray(after)&&after.length===before.length+1&&same(after.slice(1),before)&&
        !before.some(x=>(x?.executionId||x?.id)===e.id),"PRACTICE_OMS_ARCHIVE_UNPROVEN");
      const stamp=after[0]?.archivedAt;
      require(typeof stamp==="string"&&Number.isFinite(Date.parse(stamp))&&new Date(stamp).toISOString()===stamp,"PRACTICE_OMS_ARCHIVE_UNPROVEN");
      require(same(after[0],{executionId:e.id,archivedAt:stamp,executionMode:"PRACTICE",
        source:e.source||null,basketId:e.basketId||null,createdAt:e.createdAt||null,completedAt:e.updatedAt||null,
        totalOrders:e.orders.length,filledOrders:e.orders.filter(x=>x.status==="FILLED").length,execution:e}),
        "PRACTICE_OMS_ARCHIVE_UNPROVEN");
      const withoutArchive={...s.snapshot,[H]:oldSnapshot[H]};
      fundingTarget={...s,snapshot:withoutArchive,stateRevision:s.stateRevision-1,sha256:await stateDigest(owner,withoutArchive,digest)};
    }
    if(fundingTarget.stateRevision===oldState.stateRevision)
      require(fundingTarget.sha256===oldState.sha256,"PRACTICE_OMS_STATE_ADVANCEMENT_UNPROVEN");
    else{
      const verified=await prepareFundingCacheSync({ownerId:owner,state:fundingTarget,snapshot:fundingTarget.snapshot,raw:priorRaw,
        digestUtf8:digest,validateSnapshot:validatePracticeSnapshot});
      require(verified?.fundingSync===true,"PRACTICE_OMS_STATE_ADVANCEMENT_UNPROVEN");
    }
  }
  // If OMS has advanced, the authenticated read is the authoritative committed
  // pair. The entire old snapshot/digest above must be intact, or recovery stops.
  const restored=advanced||oldState.restoredOnDevice;
  const target={...s.snapshot,[RECOVERY]:restored?recovery(owner,s):null,
    [STATE_AUTH]:stateMarker(owner,s,restored),[OMS_KEY]:o.executionRaw,[OMS_AUTHORITY]:omsMarker(owner,o)};
  for(const k of mutable)require(raw[k]===priorRaw[k]||(pending&&raw[k]===target[k]));
  const journal=JSON.stringify({ownerId:owner,productScope:"PRACTICE",version:1,targetPair,before:priorRaw});
  if(pending)require(journal===raw[OMS_SYNC_PENDING]);
  return {target,journal,changed:pending!==null||mutable.some(k=>raw[k]!==target[k])};
}
function commitCache(storage,prefix,raw,plan){
  const current={...raw};
  const verify=()=>{for(const k of keys)require(storage.getItem(prefix+k)===current[k],"PRACTICE_OMS_LOCAL_CONFLICT");};
  function set(k,v){
    verify();
    if(current[k]!==v){if(v===null)storage.removeItem(prefix+k);else storage.setItem(prefix+k,v);current[k]=v;}
    verify();
  }
  verify();if(!plan.changed)return;
  // Full old bytes are journaled first. Failed quota before journal creation
  // leaves every original record untouched. Partial write retry is exact-target only.
  set(OMS_SYNC_PENDING,plan.journal);
  for(const k of mutable)set(k,plan.target[k]);
  set(OMS_SYNC_PENDING,null);
}
export function createServerPracticeOmsCoordinator({apiUrl,readSession,getStorage,withLock,fetchImpl,digestUtf8,assertLocalWeb}){
  async function run(owner,work,expectedToken){
    assertLocalWeb();const api=localApiBase(apiUrl);
    require(typeof owner==="string"&&uuid.test(owner),"PRACTICE_OMS_OWNER_REQUIRED");
    const session=await readSession(),token=session?.token;
    const valid=s=>s?.ownerId===owner&&s.role==="USER"&&s.productMode==="PRACTICE"&&typeof token==="string"&&!!token&&s.token===token;
    require(valid(session)&&(expectedToken===undefined||expectedToken===token),"PRACTICE_OMS_SESSION_CHANGED");
    async function assertSession(){assertLocalWeb();require(valid(await readSession()),"PRACTICE_OMS_SESSION_CHANGED");}
    // Same name as the existing funding coordinator; no parallel cache writers.
    return withLock("gatecep-practice-server-funding:"+owner,async()=>{
      await assertSession();
      const storage=getStorage(),prefix="gatecep:"+owner+":";
      require(storage&&typeof storage.getItem==="function"&&typeof storage.setItem==="function"&&typeof storage.removeItem==="function",
        "PRACTICE_OMS_WEB_STORAGE_REQUIRED");
      const read=()=>Object.fromEntries(keys.map(k=>[k,storage.getItem(prefix+k)]));
      const exact=(a,b)=>keys.every(k=>a[k]===b[k]);
      const url=api+"/investor-dna/"+encodeURIComponent(owner)+"/practice-state/oms";
      async function request(body){
        await assertSession();
        const r=await fetchImpl(body?url+"/command":url,{method:body?"POST":"GET",cache:"no-store",redirect:"error",
          headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},
          ...(body?{body:JSON.stringify(body)}:{})});
        const data=await r.json();await assertSession();
        if(!r.ok||r.status!==200||data?.ok!==true){
          const code=data?.code;
          require(false,r.status===409&&typeof code==="string"&&/^[A-Z0-9_]{1,100}$/.test(code)?code:"PRACTICE_OMS_UNAVAILABLE");
        }
        return {data,bundle:await verifyOmsBundle(owner,data,digestUtf8)};
      }
      async function sync(options){
        const raw=read();
        require(raw["practiceServerFundingIntent"]===null&&raw.practicePendingFundingIntent===null&&raw[FUNDING_SYNC_PENDING]===null,
          "PRACTICE_OMS_FUNDING_RECOVERY_REQUIRED");
        const {bundle}=await request();
        const plan=await planCache(owner,bundle,raw,digestUtf8,options);
        await assertSession();require(exact(read(),raw),"PRACTICE_OMS_LOCAL_CONFLICT");
        commitCache(storage,prefix,raw,plan);
        await assertSession();
        const latest=read();
        require(exact(latest,{...raw,...plan.target,[OMS_SYNC_PENDING]:null}),"PRACTICE_OMS_LOCAL_CONFLICT");
        return {bundle,raw:latest};
      }
      return work({sync,request,assertSession,read,exact});
    });
  }
  return Object.freeze({
    read:owner=>run(owner,async c=>(await c.sync()).bundle),
    startup:(owner,expectedToken)=>run(owner,async c=>{
      const {bundle,raw}=await c.sync({startup:true});
      const m=marker(raw[STATE_AUTH],owner,"stateRevision");
      return {...bundle,restoredOnDevice:m.restoredOnDevice};
    },expectedToken),
    command:(owner,expected,command)=>{
      const input=checkCommand(command,owner);
      require(record(expected)&&Object.keys(expected).length===4&&rev(expected.expectedRevision)&&rev(expected.expectedOmsRevision)&&
        typeof expected.expectedSha256==="string"&&sha.test(expected.expectedSha256)&&
        typeof expected.expectedOmsSha256==="string"&&sha.test(expected.expectedOmsSha256),"PRACTICE_OMS_EXPECTED_PAIR_REQUIRED");
      const pinned={expectedRevision:expected.expectedRevision,expectedSha256:expected.expectedSha256,
        expectedOmsRevision:expected.expectedOmsRevision,expectedOmsSha256:expected.expectedOmsSha256};
      return run(owner,async c=>{
        const before=await c.sync();
        require(same(omsExpected(before.bundle),pinned),"PRACTICE_OMS_STALE_CLIENT_PAIR");
        await c.assertSession();require(c.exact(c.read(),before.raw),"PRACTICE_OMS_LOCAL_CONFLICT");
        // No auto-retry, no rebasing, no optimistic financial writes.
        const returned=await c.request({...pinned,command:input});
        require(typeof returned.data.changed==="boolean","PRACTICE_OMS_COMMAND_RESPONSE_INVALID");
        checkStep(before.bundle,returned.bundle,returned.data.changed);
        const after=await c.sync(); // independent authoritative readback
        require(pairMatches(after.bundle,returned.bundle),"PRACTICE_OMS_READBACK_CHANGED");
        return {...after.bundle,changed:returned.data.changed};
      });
    }
  });
}
