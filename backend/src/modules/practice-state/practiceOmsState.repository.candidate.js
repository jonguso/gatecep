// Prepared, independent Practice OMS authority. A missing row is NOT an empty
// OMS. No automatic import, fallback, or owner selection from request data.
import {createHash} from "node:crypto";
import {isActiveOrder,isClosedOrder} from "./practiceOmsLifecycle.candidate.js";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const identifier=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
const bad=new Set(["__proto__","constructor","prototype"]);
const record=x=>x!==null && typeof x==="object"&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
export function omsRequire(ok,code){if(!ok){const e=new Error(code);e.code=code;throw e;}}
export function validOmsId(x){return typeof x==="string"&&identifier.test(x)&&!bad.has(x);}
export function validateOmsOwner(owner){omsRequire(typeof owner==="string"&&uuid.test(owner),"PRACTICE_OMS_OWNER_REQUIRED");}
function inspect(value,owner,depth=0){
  omsRequire(depth<=64,"PRACTICE_OMS_TOO_DEEP");
  if(value===null||typeof value==="string"||typeof value==="boolean")return;
  if(typeof value==="number"){omsRequire(Number.isFinite(value),"PRACTICE_OMS_INVALID_NUMBER");return;}
  omsRequire(Array.isArray(value)||record(value),"PRACTICE_OMS_INVALID_JSON");
  for(const [k,v] of Object.entries(value)){
    omsRequire(!bad.has(k),"PRACTICE_OMS_UNSAFE_PROPERTY");
    if(["ownerId","owner_id","userId","user_id"].includes(k))omsRequire(v===null||v===owner,"PRACTICE_OMS_OWNER_MISMATCH");
    if(["productScope","product_scope","executionMode"].includes(k))omsRequire(v===null||v==="PRACTICE","PRACTICE_OMS_PRODUCT_MISMATCH");
    if(["isReal","affectsRealCash","brokerExecutionConfirmed","advisoryOnly","scenarioFundingOnly"].includes(k))omsRequire(v!==true,"PRACTICE_OMS_PRODUCT_MISMATCH");
    if(k==="isPractice"||k==="practicePortfolioMutationAllowed")omsRequire(v!==false,"PRACTICE_OMS_PRODUCT_MISMATCH");
    inspect(v,owner,depth+1);
  }
}
export function validatePracticeOmsRaw(owner,raw){
  validateOmsOwner(owner);
  if(raw===null||raw==="")return null; // only an existing authoritative row may make this assertion
  omsRequire(typeof raw==="string"&&Buffer.byteLength(raw,"utf8")<=2097152,"PRACTICE_OMS_RAW_INVALID");
  let execution;
  try{execution=JSON.parse(raw);}catch{omsRequire(false,"PRACTICE_OMS_INVALID_JSON");}
  inspect(execution,owner);
  const practice=x=>record(x)&&x.executionMode==="PRACTICE"&&x.brokerId==="GDB"&&validOmsId(x.id);
  omsRequire(practice(execution)&&Array.isArray(execution.orders)&&execution.orders.length<=500,"PRACTICE_OMS_EXECUTION_INVALID");
  const ids=new Set();
  for(const order of execution.orders){
    omsRequire(practice(order)&&!ids.has(order.id)&&
      (isActiveOrder(order.status)||isClosedOrder(order.status))&&
      ["BUY","SELL"].includes(order.side)&&typeof order.symbol==="string"&&
      /^[A-Z0-9][A-Z0-9.\-]{0,31}$/.test(order.symbol)&&
      typeof order.quantity==="number"&&Number.isFinite(order.quantity)&&order.quantity>=0&&
      typeof order.price==="number"&&Number.isFinite(order.price)&&order.price>=0,
      "PRACTICE_OMS_ORDER_INVALID");
    ids.add(order.id);
  }
  return execution;
}
export function practiceOmsDigest(owner,raw){
  validatePracticeOmsRaw(owner,raw);
  return createHash("sha256").update(JSON.stringify({owner,productScope:"PRACTICE",snapshotVersion:1,executionRaw:raw}),"utf8").digest("hex");
}
export function decodePracticeOmsRow(owner,row){
  validateOmsOwner(owner);
  omsRequire(record(row)&&row.owner_id===owner&&row.product_scope==="PRACTICE"&&row.snapshot_version===1,
    "PRACTICE_OMS_DATABASE_IDENTITY_MISMATCH");
  omsRequire(["number","string"].includes(typeof row.oms_revision)&&/^[1-9][0-9]*$/.test(String(row.oms_revision))&&
    Number.isSafeInteger(Number(row.oms_revision)),"PRACTICE_OMS_DATABASE_REVISION_INVALID");
  const digest=practiceOmsDigest(owner,row.execution_raw);
  omsRequire(digest===row.execution_sha256,"PRACTICE_OMS_DATABASE_DIGEST_MISMATCH");
  return Object.freeze({ownerId:owner,productScope:"PRACTICE",snapshotVersion:1,omsRevision:Number(row.oms_revision),executionRaw:row.execution_raw,sha256:digest});
}
