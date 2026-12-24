import {deployedRealPlanningRequested,assertDeployedInvestorWeb} from "../../../config/deployedInvestorWebPolicy.js";
// Product-scoped authenticated REAL DNA client. No storage, Practice fallback, or automatic writes.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const grantPattern=/^[0-9a-f]{64}$/;
export const REAL_DNA_CHOICES=Object.freeze({
  goal:Object.freeze([["WEALTH_GROWTH","Grow wealth"],["DIVIDEND_INCOME","Dividend income"],["RETIREMENT","Retirement"],
    ["HOME_PURCHASE","Home purchase"],["FINANCIAL_FREEDOM","Financial freedom"]].map(Object.freeze)),
  timeHorizon:Object.freeze([["UNDER_1_YEAR","Under 1 year"],["1_3_YEARS","1–3 years"],["3_5_YEARS","3–5 years"],
    ["5_PLUS_YEARS","5+ years"],["10_PLUS_YEARS","10+ years"]].map(Object.freeze)),
  marketDrop:Object.freeze([["BUY_MORE","Consider buying more"],["WAIT","Wait and hold"],["UNSURE","Seek guidance"],
    ["SELL","Consider selling"]].map(Object.freeze)),
  contribution:Object.freeze([["MONTHLY","Monthly"],["QUARTERLY","Quarterly"],["FLEXIBLE","Flexible"],
    ["ONE_TIME","One time"]].map(Object.freeze)),
  experience:Object.freeze([["NONE","None"],["BEGINNER","Beginner"],["INTERMEDIATE","Intermediate"],
    ["ADVANCED","Advanced"]].map(Object.freeze))
});
const legacyFields=[...Object.keys(REAL_DNA_CHOICES),"amount"];
const fields=[...legacyFields,"startingCapital"];
const codes={
 REAL_DNA_LOCAL_ONLY:"REAL Investor DNA is not enabled in this environment.",
 REAL_DNA_SESSION_CHANGED:"Your REAL session changed. Log in to REAL again before continuing.",
 REAL_STEP_UP_REQUIRED:"Log in to REAL again before continuing.",
 REAL_DNA_INPUT_INVALID:"Answer all questions, enter starting capital (zero is allowed) and a positive contribution amount in KES, up to two decimals.",
 REAL_DNA_CONFIRMATION_REQUIRED:"Confirm that these answers describe your actual investing intentions.",
 REAL_DNA_RELOAD_REQUIRED:"Reload your REAL Investor DNA before attempting another confirmation.",
 REAL_DNA_ALREADY_EXISTS_CONFLICT:"A REAL Investor DNA record already exists. Reload to view it.",
 REAL_DNA_COMMIT_UNCONFIRMED:"The confirmation could not be verified. Reload the saved REAL profile before retrying.",
 REAL_DNA_UNAVAILABLE:"Your REAL Investor DNA could not be loaded. Retry after the connection is restored."
};
function fail(code){const e=Error(codes[code]||codes.REAL_DNA_UNAVAILABLE);e.code=code;throw e;}
const require=(ok,code="REAL_DNA_UNAVAILABLE")=>{if(!ok)fail(code);};
function exact(value,keys){
 return value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&
   keys.every(k=>Object.hasOwn(value,k));
}
function questionnaire(input,{legacy=false}={}){
 require(exact(input,legacy?legacyFields:fields),"REAL_DNA_INPUT_INVALID");
 const result={};
 for(const [key,choices] of Object.entries(REAL_DNA_CHOICES)){
  require(choices.some(([value])=>value===input[key]),"REAL_DNA_INPUT_INVALID");result[key]=input[key];
 }
 const amount=input.amount;
 require(typeof amount==="number"&&Number.isFinite(amount)&&amount>0&&amount<=1e12&&
   Number(amount.toFixed(2))===amount,"REAL_DNA_INPUT_INVALID");
 if(legacy)return {...result,amount};
 const startingCapital=input.startingCapital;
 require(typeof startingCapital==="number"&&Number.isFinite(startingCapital)&&startingCapital>=0&&startingCapital<=1e12&&
   Number(startingCapital.toFixed(2))===startingCapital,"REAL_DNA_INPUT_INVALID");
 return {...result,amount,startingCapital};
}
export function validateRealDNAConfirmation(value){
 require(exact(value,[...fields,"confirmed"]),"REAL_DNA_INPUT_INVALID");
 require(value.confirmed===true,"REAL_DNA_CONFIRMATION_REQUIRED");
 const monetary={};
 for(const k of ["amount","startingCapital"]){
  const raw=value[k];
  require((typeof raw==="number"||typeof raw==="string")&&/^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(String(raw)),"REAL_DNA_INPUT_INVALID");
  monetary[k]=Number(raw);
 }
 return {...questionnaire({...Object.fromEntries(fields.map(k=>[k,value[k]])),...monetary}),confirmed:true};
}
function timestamp(v){
 return typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
}
export function validateServerRealDNA(dna,owner){
 const legacy=!Object.hasOwn(dna||{},"startingCapital");
 const inputFields=legacy?legacyFields:fields;
 const keys=[...inputFields,"version","riskScore","riskProfile","confidenceScore","investorType","recommendedStrategy",
   "confirmationSource","id","userId","productScope","source","createdAt","updatedAt"];
 require(typeof owner==="string"&&uuid.test(owner)&&exact(dna,keys)&&dna.userId===owner&&dna.id==="REAL-DNA-"+owner&&
   dna.productScope==="REAL"&&dna.source==="SERVER_REAL_DNA"&&dna.confirmationSource==="INVESTOR_QUESTIONNAIRE"&&
   dna.version==="1.0.0"&&Number.isInteger(dna.riskScore)&&dna.riskScore>=0&&dna.riskScore<=100&&
   ["CONSERVATIVE","BALANCED","GROWTH","AGGRESSIVE"].includes(dna.riskProfile)&&dna.confidenceScore===100&&
   typeof dna.investorType==="string"&&dna.investorType.trim().length>0&&dna.investorType.length<=100&&
   typeof dna.recommendedStrategy==="string"&&dna.recommendedStrategy===dna.riskProfile+" "+dna.investorType&&
   timestamp(dna.createdAt)&&timestamp(dna.updatedAt)&&dna.updatedAt>=dna.createdAt);
 const input=questionnaire(Object.fromEntries(inputFields.map(k=>[k,dna[k]])),{legacy});
 return Object.freeze({...input,...Object.fromEntries(keys.filter(k=>!fields.includes(k)).map(k=>[k,dna[k]]))});
}
function baseUrl(raw){
  if(deployedRealPlanningRequested())return assertDeployedInvestorWeb(raw,"REAL");
 let url;try{url=new URL(raw);}catch{fail("REAL_DNA_LOCAL_ONLY");}
 require(["http://127.0.0.1:4000","http://localhost:4000"].includes(url.origin)&&url.pathname==="/"&&
   !url.search&&!url.hash&&!url.username&&!url.password,"REAL_DNA_LOCAL_ONLY");
 return url.origin;
}
export function createRealDNAClient({readSession,enabled,apiUrl,fetchImpl=globalThis.fetch,now=Date.now}={}){
 require(typeof readSession==="function"&&typeof enabled==="function"&&typeof fetchImpl==="function"&&typeof now==="function");
 const tickets=new WeakMap();
 async function capture(previous){
  require(enabled(),"REAL_DNA_LOCAL_ONLY");
  let s;try{s=await readSession();}catch{fail("REAL_DNA_SESSION_CHANGED");}
  require(enabled()&&typeof s?.ownerId==="string"&&uuid.test(s.ownerId)&&s.role==="USER"&&s.productMode==="REAL"&&
    typeof s.token==="string"&&s.token.length>0,"REAL_DNA_SESSION_CHANGED");
  require(typeof s.grant==="string"&&grantPattern.test(s.grant)&&Number.isFinite(s.expiry)&&s.expiry>now(),"REAL_STEP_UP_REQUIRED");
  require(!previous||(s.ownerId===previous.ownerId&&s.token===previous.token&&s.grant===previous.grant&&s.expiry===previous.expiry),
    "REAL_DNA_SESSION_CHANGED");
  return Object.freeze({ownerId:s.ownerId,role:"USER",productMode:"REAL",token:s.token,grant:s.grant,expiry:s.expiry});
 }
 async function request(expected,command){
  const url=baseUrl(apiUrl)+"/real-investor-dna",s=await capture(expected);
  const uncertain=command?"REAL_DNA_COMMIT_UNCONFIRMED":"REAL_DNA_UNAVAILABLE";
  let response,data;
  try{response=await fetchImpl(url,{method:command?"POST":"GET",redirect:"error",cache:"no-store",credentials:"omit",
    headers:{Authorization:"Bearer "+s.token,"X-Real-Grant":s.grant,...(command?{"Content-Type":"application/json"}:{})},
    ...(command?{body:JSON.stringify(command)}:{})});}catch{fail(uncertain);}
  await capture(s);
  if(response?.status===401||response?.status===403)fail("REAL_STEP_UP_REQUIRED");
  try{data=await response.json();}catch{fail(uncertain);}
  await capture(s);
  if(response.status===409&&data?.code==="REAL_DNA_ALREADY_EXISTS_CONFLICT")fail(data.code);
  if(response.status===503&&data?.code==="REAL_DNA_LOCAL_ONLY")fail(data.code);
  require(response.ok&&response.status===200&&data?.ok===true,uncertain);
  try{
   require(data.ownerId===s.ownerId&&data.productScope==="REAL");
   if(!command&&data.status==="MISSING"&&data.dna===null)
    return Object.freeze({ownerId:s.ownerId,productScope:"REAL",status:"MISSING",dna:null});
   require(data.status==="READY");
   const dna=validateServerRealDNA(data.dna,s.ownerId);
   if(command)require(typeof data.created==="boolean"&&fields.every(k=>dna[k]===command[k]));
   return Object.freeze({ownerId:s.ownerId,productScope:"REAL",status:"READY",dna,
     ...(command?{created:data.created}:{})});
  }catch{fail(uncertain);}
 }
 async function read(expected){return request(await capture(expected),null);}
 async function open(expected){
  const s=await capture(expected),record=await request(s,null);
  await capture(s);
  const authority=Object.freeze({});
  tickets.set(authority,{...s,missing:record.status==="MISSING",used:false,busy:false});
  return {...record,confirmationAuthority:authority,grantExpiresAt:s.expiry};
 }
 async function confirm(authority,input){
  const ticket=tickets.get(authority);
  require(ticket,"REAL_DNA_SESSION_CHANGED");
  require(ticket.missing&&!ticket.used&&!ticket.busy,"REAL_DNA_RELOAD_REQUIRED");
  const command=validateRealDNAConfirmation(input);
  ticket.busy=true;
  try{await capture(ticket);ticket.used=true;return await request(ticket,command);}
  finally{ticket.busy=false;}
 }
 async function verify(authority){
  const ticket=tickets.get(authority);require(ticket,"REAL_DNA_SESSION_CHANGED");await capture(ticket);
 }
 return Object.freeze({capture,read,open,confirm,verify});
}
