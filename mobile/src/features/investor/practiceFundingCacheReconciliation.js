// Local UAT funding-only cache reconciliation. No server writes or general merge.
// Advance only a previously verified, exact local snapshot by replaying the
// authenticated server's newly recorded virtual funding evidence.
const AUTH="practiceStateAuthority";
const RECOVERY="practiceStateRecoveryStarted";
export const FUNDING_SYNC_PENDING="practiceFundingCacheSyncPending";
const P="practicePortfolio", F="practiceFundingEvents";
const fields=[P,F,"practiceSimulatedTrades","practiceExecutionHistory",
  "practicePendingFundingIntent","practiceCorporateActionProjections"];
const mutable=[P,F,RECOVERY,AUTH];
const safeId=/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const sha=/^[0-9a-f]{64}$/;
const record=x=>x!==null && typeof x==="object" && !Array.isArray(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function require(ok,code="PRACTICE_STATE_FUNDING_SYNC_CONFLICT"){
  if(!ok){const e=new Error(code);e.code=code;throw e;}
}
function parse(raw){try{return JSON.parse(raw);}catch{require(false);}}
function cents(x){
  require(typeof x==="number" && Number.isFinite(x) && x>=0 &&
    Number.isSafeInteger(Math.round(x*100)));
  return Math.round(x*100);
}
function marker(owner,revision,digest,restored){
  return JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,
    stateRevision:revision,sha256:digest,restoredOnDevice:restored});
}
function recovery(owner,revision,digest){
  return JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,
    stateRevision:revision,sha256:digest});
}
function checkedMarker(raw,owner){
  const m=parse(raw);
  require(record(m) && m.ownerId===owner && m.productScope==="PRACTICE" &&
    m.snapshotVersion===1 && Number.isSafeInteger(m.stateRevision) && m.stateRevision>=1 &&
    typeof m.sha256==="string" && sha.test(m.sha256) && typeof m.restoredOnDevice==="boolean" &&
    raw===marker(owner,m.stateRevision,m.sha256,m.restoredOnDevice));
  return m;
}
// Reproduce the established funding kernel's precise data transition. This is
// verification of the server state, never calculation of a new client order.
function proveFundingOnly(before,after,delta){
  require(Number.isSafeInteger(delta) && delta>0);
  for(const k of fields) if(k!==P && k!==F) require(before[k]===after[k]);
  let portfolio=parse(before[P]);
  const oldEvents=before[F]===null?[]:parse(before[F]);
  const newEvents=parse(after[F]);
  require(Array.isArray(oldEvents) && Array.isArray(newEvents) &&
    newEvents.length===oldEvents.length+delta &&
    same(newEvents.slice(delta),oldEvents));
  let history=oldEvents.slice();
  for(const e of newEvents.slice(0,delta).reverse()){
    require(record(e) && typeof e.operationId==="string" && safeId.test(e.operationId) &&
      !["__proto__","constructor","prototype"].includes(e.operationId) &&
      ["PRACTICE_DEPOSIT","PRACTICE_WITHDRAWAL"].includes(e.type) &&
      typeof e.createdAt==="string" && Number.isFinite(Date.parse(e.createdAt)) &&
      new Date(e.createdAt).toISOString()===e.createdAt);
    const amount=cents(e.amount);
    const previous=cents(portfolio.availableCash);
    const next=previous+(e.type==="PRACTICE_DEPOSIT"?amount:-amount);
    const revision=portfolio.practiceRevision??0;
    const ops=portfolio.practiceOperations||{};
    require(amount>0 && Number.isSafeInteger(next) && next>=0 &&
      Number.isSafeInteger(revision) && revision>=0 && revision<Number.MAX_SAFE_INTEGER &&
      record(ops) && !Object.hasOwn(ops,e.operationId) &&
      !history.some(x=>x?.operationId===e.operationId||x?.id==="practice-funding-"+e.operationId));
    const fingerprint=e.type+":"+amount;
    const m={kind:"PRACTICE_FUNDING",fingerprint,type:e.type,amount:amount/100,
      previousAvailableCash:previous/100,availableCashAfter:next/100,appliedAt:e.createdAt};
    const expected={id:"practice-funding-"+e.operationId,operationId:e.operationId,
      operationFingerprint:fingerprint,type:e.type,amount:m.amount,
      previousAvailableCash:m.previousAvailableCash,availableCashAfter:m.availableCashAfter,
      source:"GATECEP_PRACTICE_FUNDS",isPractice:true,affectsRealCash:false,createdAt:m.appliedAt};
    require(same(e,expected));
    portfolio={...portfolio,availableCash:next/100,lastActivityType:e.type,
      lastPracticeFundingAt:e.createdAt,practiceRevision:revision+1,
      practiceOperations:{...ops,[e.operationId]:m}};
    history=[expected,...history];
  }
  require(JSON.stringify(portfolio)===after[P] && JSON.stringify(history)===after[F]);
}

export async function prepareFundingCacheSync({ownerId,state,snapshot,raw,digestUtf8,validateSnapshot}){
  const pending=raw[FUNDING_SYNC_PENDING]??null;
  // Without previous local authority, a differing browser is never overwritten.
  if(pending===null && raw[AUTH]===null) return null;
  let oldMarker,oldRecovery,oldPortfolio,oldFunding,journal;
  if(pending!==null){
    journal=parse(pending);
    require(record(journal) && journal.ownerId===ownerId && journal.productScope==="PRACTICE" &&
      journal.snapshotVersion===1 && journal.toRevision===state.stateRevision &&
      journal.toDigest===state.sha256 && typeof journal.oldMarker==="string" &&
      (journal.oldRecovery===null||typeof journal.oldRecovery==="string") &&
      typeof journal.oldPortfolio==="string" &&
      (journal.oldFunding===null||typeof journal.oldFunding==="string"),
      "PRACTICE_STATE_FUNDING_SYNC_PENDING_TARGET_CHANGED");
    ({oldMarker,oldRecovery,oldPortfolio,oldFunding}=journal);
  }else{
    const prior=checkedMarker(raw[AUTH],ownerId);
    if(state.stateRevision<=prior.stateRevision) return null;
    oldMarker=raw[AUTH];oldRecovery=raw[RECOVERY];
    oldPortfolio=raw[P];oldFunding=raw[F];
    journal={ownerId,productScope:"PRACTICE",snapshotVersion:1,oldMarker,oldRecovery,
      oldPortfolio,oldFunding,toRevision:state.stateRevision,toDigest:state.sha256};
  }
  const prior=checkedMarker(oldMarker,ownerId);
  require(oldRecovery===(prior.restoredOnDevice?recovery(ownerId,prior.stateRevision,prior.sha256):null));
  // Only two raw records may change. Reconstruct the exact predecessor with
  // the unchanged four local records and verify its prior authority digest.
  const before=validateSnapshot(ownerId,Object.fromEntries(fields.map(k=>[k,
    k===P?oldPortfolio:k===F?oldFunding:raw[k]])));
  const oldDigest=await digestUtf8(JSON.stringify({owner:ownerId,productScope:"PRACTICE",snapshotVersion:1,snapshot:before}));
  require(oldDigest===prior.sha256,"PRACTICE_STATE_FUNDING_SYNC_LOCAL_DIGEST_MISMATCH");
  proveFundingOnly(before,snapshot,state.stateRevision-prior.stateRevision);
  const target={
    [P]:snapshot[P],[F]:snapshot[F],
    [RECOVERY]:recovery(ownerId,state.stateRevision,state.sha256),
    [AUTH]:marker(ownerId,state.stateRevision,state.sha256,true)
  };
  const old={[P]:oldPortfolio,[F]:oldFunding,[RECOVERY]:oldRecovery,[AUTH]:oldMarker};
  for(const k of mutable) require(raw[k]===old[k] || (pending!==null && raw[k]===target[k]));
  require(JSON.stringify(journal)===(pending??JSON.stringify(journal)));
  return {prefix:"gatecep:"+ownerId+":",expected:{...raw},fundingSync:true,
    journal:JSON.stringify(journal),target,snapshot};
}

// Journal first, then CAS-style rereads before each synchronous cache write.
// An interrupted update is retried only against the same target and proven
// predecessor; never discard unknown local changes or erase the original state.
export function commitFundingCacheSync(storage,{prefix,expected,journal,target}){
  require(storage && typeof storage.getItem==="function" &&
    typeof storage.setItem==="function" && typeof storage.removeItem==="function",
    "PRACTICE_STATE_WEB_STORAGE_REQUIRED");
  const current={...expected};
  function verify(){for(const k of Object.keys(current))
    require(storage.getItem(prefix+k)===current[k],"PRACTICE_STATE_LOCAL_CONFLICT");}
  function set(k,v){
    verify();
    if(current[k]!==v){storage.setItem(prefix+k,v);current[k]=v;}
    verify();
  }
  verify();
  set(FUNDING_SYNC_PENDING,journal);
  for(const k of mutable) set(k,target[k]);
  verify();
  storage.removeItem(prefix+FUNDING_SYNC_PENDING);
  current[FUNDING_SYNC_PENDING]=null;
  verify();
}
