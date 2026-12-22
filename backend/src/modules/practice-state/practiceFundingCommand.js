// Trusted server-only adapter for the established virtual funding rules.
// Applies cash, marker, and exact funding evidence to one locked snapshot.
import { createPracticeFundingKernel } from "./practiceFundingKernel.js";
import { validatePracticeSnapshot } from "./practiceAccountState.repository.candidate.js";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const operation=/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const unsafe=new Set(["__proto__","constructor","prototype"]);
const types=new Set(["PRACTICE_DEPOSIT","PRACTICE_WITHDRAWAL"]);

function fail(code){const err=new Error(code);err.code=code;throw err;}

export function validateFundingCommand(value) {
  if (!value || typeof value!=="object" || Array.isArray(value) ||
      Object.keys(value).length!==5 ||
      !["operationId","type","amount","expectedRevision","expectedSha256"].every(key=>Object.hasOwn(value,key)))
    fail("INVALID_PRACTICE_FUNDING_COMMAND");
  const {operationId,type,amount,expectedRevision,expectedSha256}=value;
  if (typeof operationId!=="string" || !operation.test(operationId) || unsafe.has(operationId))
    fail("INVALID_PRACTICE_OPERATION_ID");
  if (!types.has(type)) fail("INVALID_PRACTICE_FUNDING_TYPE");
  if (typeof amount!=="number" || !Number.isFinite(amount)) fail("INVALID_PRACTICE_FUNDING_AMOUNT");
  const amountCents=Math.round(amount*100);
  if (!Number.isSafeInteger(amountCents) || amountCents<=0 ||
      Math.abs(amount*100-amountCents)>1e-7) fail("INVALID_PRACTICE_FUNDING_AMOUNT");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision<1 ||
      typeof expectedSha256!=="string" || !/^[a-f0-9]{64}$/.test(expectedSha256))
    fail("INVALID_PRACTICE_FUNDING_REVISION");
  return Object.freeze({operationId,type,amount:amountCents/100,expectedRevision,expectedSha256});
}

const exactEqual=(a,b)=>Object.keys(a).length===Object.keys(b).length &&
  Object.keys(a).every(key=>a[key]===b[key]);

async function calculateFunding(owner, state, command, clock) {
  if (state.ownerId!==owner || state.productScope!=="PRACTICE")
    fail("PRACTICE_STATE_OWNER_MISMATCH");
  const original=validatePracticeSnapshot(owner,state.snapshot);
  const working={...original};
  // Emulate the existing two storage transactions in memory, inside a single
  // PostgreSQL transaction. No browser storage or externally supplied writes.
  const kernel=createPracticeFundingKernel(async (requestedOwner,work)=>{
    if (requestedOwner!==owner) fail("PRACTICE_STATE_OWNER_MISMATCH");
    let saved=false;
    let active=true;
    const storage=Object.freeze({
      async getItem(key){
        if (!active || key!=="practiceFundingEvents") fail("PRACTICE_FUNDING_STORAGE_FORBIDDEN");
        return working[key];
      },
      async setItem(key,value){
        if (!active || key!=="practiceFundingEvents" || typeof value!=="string")
          fail("PRACTICE_FUNDING_STORAGE_FORBIDDEN");
        working[key]=value;
      }
    });
    try {
      return await work({
        portfolio:JSON.parse(working.practicePortfolio),
        storage,
        async savePortfolio(value) {
          if (!active || saved) fail("PRACTICE_FUNDING_STORAGE_FORBIDDEN");
          saved=true;
          working.practicePortfolio=JSON.stringify(value);
        }
      });
    } finally { active=false; }
  },clock);
  // Preserve original recovery behavior: reconstruct evidence only from
  // already-proven funding operation markers; never apply their cash twice.
  await kernel.inspectAndRecoverPracticeFunding(owner);
  const result=await kernel.applyPracticeFunding({
    owner,operationId:command.operationId,type:command.type,amount:command.amount
  });
  if (!result || result.operationId!==command.operationId || !result.event ||
      result.event.operationId!==command.operationId || result.event.type!==command.type ||
      result.event.amount!==command.amount || result.event.isPractice!==true ||
      result.event.affectsRealCash!==false) fail("PRACTICE_FUNDING_COMPLETION_NOT_VERIFIED");
  const next=validatePracticeSnapshot(owner,working);
  for (const key of Object.keys(original)) {
    if (key!=="practicePortfolio" && key!=="practiceFundingEvents" && original[key]!==next[key])
      fail("PRACTICE_FUNDING_STORAGE_FORBIDDEN");
  }
  return {next,result};
}

export function createPracticeFundingCommand({mutate,read,assertEnabled,clock=()=>new Date()}={}) {
  if ([mutate,read,assertEnabled,clock].some(fn=>typeof fn!=="function"))
    fail("PRACTICE_FUNDING_DEPENDENCIES_REQUIRED");
  return async function fund(owner, input) {
    if (typeof owner!=="string" || !uuid.test(owner)) fail("PRACTICE_STATE_OWNER_REQUIRED");
    const command=validateFundingCommand(input);
    assertEnabled();
    let calculated;
    let outcome;
    try {
      outcome=await mutate({ownerId:owner,expectedRevision:command.expectedRevision,
        expectedSha256:command.expectedSha256},async state=>{
        calculated=await calculateFunding(owner,state,command,clock);
        return calculated.next;
      });
    } catch (error) {
      // A stale request is safe to acknowledge only if this exact command was
      // already applied and its existing evidence is complete. Never rebase
      // and execute a new operation automatically.
      if (error?.code!=="PRACTICE_STATE_STALE_REVISION") throw error;
      assertEnabled();
      const state=await read(owner);
      if (!state || state.ownerId!==owner || state.productScope!=="PRACTICE") throw error;
      const portfolio=JSON.parse(state.snapshot.practicePortfolio);
      const markers=portfolio.practiceOperations||{};
      if (!Object.hasOwn(markers,command.operationId)) throw error;
      const marker=markers[command.operationId];
      const fingerprint=`${command.type}:${Math.round(command.amount*100)}`;
      if (marker?.kind!=="PRACTICE_FUNDING" || marker.fingerprint!==fingerprint)
        fail("PRACTICE_OPERATION_CONFLICT");
      calculated=await calculateFunding(owner,state,command,clock);
      if (!calculated.result.alreadyApplied || !exactEqual(calculated.next,state.snapshot))
        fail("PRACTICE_FUNDING_COMPLETION_NOT_VERIFIED");
      outcome={changed:false,state};
    }
    assertEnabled();
    if (!calculated || !outcome?.state || outcome.state.ownerId!==owner ||
        outcome.state.productScope!=="PRACTICE" ||
        !exactEqual(outcome.state.snapshot,calculated.next))
      fail("PRACTICE_FUNDING_COMPLETION_NOT_VERIFIED");
    return Object.freeze({changed:outcome.changed,
      result:Object.freeze({...calculated.result,verified:true,
        currentAvailableCash:JSON.parse(outcome.state.snapshot.practicePortfolio).availableCash}),
      state:outcome.state});
  };
}
