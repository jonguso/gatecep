// Product-scoped read-through context; never writes or reads shared profile/DNA.
// The cache markers are created by the authenticated server coordinators.
// They are integrity evidence, not new authentication or trading authority.
import { PRACTICE_STATE_KEYS, validatePracticeSnapshot } from "./practiceStateStartupRestoration.js";
import { validatePracticeDnaRecord } from "./practiceStartupRestoration.js";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{64}$/;
const A="practiceStateAuthority", O="practiceOmsAuthority", R="practiceStateRecoveryStarted";
const E="practiceActiveBasketExecution.uat14b2c1", D="practiceDnaAuthority";
const journals=["practiceOmsCacheSyncPending","practiceFundingCacheSyncPending","practiceServerFundingIntent","practicePendingFundingIntent"];
const keys=[...new Set([...PRACTICE_STATE_KEYS,A,O,R,E,D,...journals])];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function require(ok,code="PRACTICE_OMS_CONTEXT_REQUIRED"){if(!ok){const e=Error(code);e.code=code;throw e;}}
function parse(raw){require(typeof raw==="string");try{return JSON.parse(raw);}catch{require(false);}}
function marker(raw,owner,field){
 const m=parse(raw);require(m&&m.ownerId===owner&&m.productScope==="PRACTICE"&&m.snapshotVersion===1&&
   Number.isSafeInteger(m[field])&&m[field]>=1&&typeof m.sha256==="string"&&sha.test(m.sha256));
 return m;
}
export function assertScopedPracticeSession(current,expected){
 require(current?.role==="USER"&&current.productMode==="PRACTICE"&&typeof current.ownerId==="string"&&uuid.test(current.ownerId)&&
   typeof current.token==="string"&&current.token.length>0&&
   (!expected||(!expected.isCancelled?.()&&current.ownerId===expected.ownerId&&current.token===expected.token)),
   "PRACTICE_OMS_SESSION_CHANGED");
 return current;
}
export function createScopedPracticeContextReader({readExact,readSession,digestUtf8}){
 return async function load(expected,expectedDna,expectedBundle){
   const first=assertScopedPracticeSession(await readSession(),expected);
   const owner=first.ownerId,prefix="gatecep:"+owner+":";
   const current=async()=>assertScopedPracticeSession(await readSession(),{...expected,ownerId:owner,token:first.token});
   const snapshot=async()=>Object.fromEntries(await Promise.all(keys.map(async k=>[k,await readExact(prefix+k)])));
   const raw=await snapshot();await current();
   require(journals.every(k=>raw[k]===null),"PRACTICE_OMS_CONTEXT_RECOVERY_REQUIRED");
   const cached=parse(raw[D]);
   const {dna,wealthBlueprint}=validatePracticeDnaRecord({ok:true,dna:cached?.dna,wealthBlueprint:cached?.wealthBlueprint},owner);
   if(expectedDna)require(same({dna,wealthBlueprint},expectedDna),"PRACTICE_DNA_CONFLICT");
   const state=marker(raw[A],owner,"stateRevision"),oms=marker(raw[O],owner,"omsRevision");
   require(typeof state.restoredOnDevice==="boolean");
   const recovery=JSON.stringify({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,stateRevision:state.stateRevision,sha256:state.sha256});
   require(raw[R]===(state.restoredOnDevice?recovery:null));
   require(raw[E]===null||typeof raw[E]==="string");
   const data=validatePracticeSnapshot(owner,Object.fromEntries(PRACTICE_STATE_KEYS.map(k=>[k,raw[k]])));
   const stateHash=await digestUtf8(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,snapshot:data}));
   const omsHash=await digestUtf8(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,executionRaw:raw[E]}));
   require(stateHash===state.sha256&&omsHash===oms.sha256,"PRACTICE_OMS_CONTEXT_DIGEST_MISMATCH");
   if(expectedBundle)require(expectedBundle.state?.ownerId===owner&&expectedBundle.oms?.ownerId===owner&&
     expectedBundle.state?.productScope==="PRACTICE"&&expectedBundle.oms?.productScope==="PRACTICE"&&
     expectedBundle.state.stateRevision===state.stateRevision&&expectedBundle.state.sha256===state.sha256&&
     expectedBundle.oms.omsRevision===oms.omsRevision&&expectedBundle.oms.sha256===oms.sha256&&
     same(expectedBundle.state.snapshot,data)&&expectedBundle.oms.executionRaw===raw[E],"PRACTICE_OMS_CONTEXT_CHANGED");
   const second=await snapshot();const end=await current();
   require(keys.every(k=>second[k]===raw[k]),"PRACTICE_OMS_CONTEXT_CHANGED");
   const firstName=String(end.firstName||"").trim(),lastName=String(end.lastName||"").trim();
   require(firstName&&lastName,"AUTHENTICATED_INVESTOR_NAME_REQUIRED");
   const profile={firstName,lastName,investorType:dna.investorType,goal:dna.goal,riskProfile:dna.riskProfile,productScope:"PRACTICE"};
   return {authority:"SERVER_PRACTICE_OMS_CACHE",ownerId:owner,productScope:"PRACTICE",
     storedProfile:{...profile},profile,investorDNA:dna,wealthBlueprint,
     practicePortfolio:parse(data.practicePortfolio),identity:{firstName,lastName},
     investor:{investorType:dna.investorType,goal:dna.goal,riskProfile:dna.riskProfile},
     journey:{hasInvestorDNA:true,hasWealthBlueprint:true,hasPracticePortfolio:true},
     stateRevision:state.stateRevision,omsRevision:oms.omsRevision};
 };
}
