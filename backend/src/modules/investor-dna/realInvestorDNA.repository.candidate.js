// REAL first-confirmation authority. Injected query only; no legacy repository writes.
import { buildInvestorDNARecord } from "./investorDNA.service.js";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const choices=Object.freeze({
  goal:["HOME_PURCHASE","FINANCIAL_FREEDOM","RETIREMENT","WEALTH_GROWTH","DIVIDEND_INCOME"],
  timeHorizon:["UNDER_1_YEAR","1_3_YEARS","3_5_YEARS","5_PLUS_YEARS","10_PLUS_YEARS"],
  marketDrop:["BUY_MORE","WAIT","UNSURE","SELL"],
  contribution:["MONTHLY","FLEXIBLE","QUARTERLY","ONE_TIME"],
  experience:["NONE","BEGINNER","INTERMEDIATE","ADVANCED"]
});
const legacyFields=[...Object.keys(choices),"amount"];
const fields=[...legacyFields,"startingCapital"];
const storedKeys=[...fields,"version","riskScore","riskProfile","confidenceScore",
  "investorType","recommendedStrategy","confirmationSource"];
const recordKeys=[...storedKeys,"id","userId","productScope","source","createdAt","updatedAt"];
const confirmationSource="INVESTOR_QUESTIONNAIRE";
function fail(code){const e=Error(code);e.code=code;throw e;}
function require(ok,code){if(!ok)fail(code);}
function exact(value,keys){
  return value!==null&&typeof value==="object"&&!Array.isArray(value)&&
    Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
}
function ownerId(owner){
  require(typeof owner==="string"&&uuid.test(owner),"REAL_DNA_OWNER_REQUIRED");
  return owner;
}
function questionnaire(payload,{legacy=false}={}){
  require(exact(payload,legacy?legacyFields:fields),"REAL_DNA_FIELDS_INVALID");
  const input={};
  for(const [key,values] of Object.entries(choices)){
    require(values.includes(payload[key]),"REAL_DNA_QUESTIONNAIRE_INVALID");
    input[key]=payload[key];
  }
  // This is questionnaire context, NOT cash, holdings, or the saved REAL goal target.
  // Accept explicit positive amounts with at most two decimals and safe cent precision.
  const amount=payload.amount;
  require(typeof amount==="number"&&Number.isFinite(amount)&&amount>0&&amount<=1e12&&
    Number(amount.toFixed(2))===amount,"REAL_DNA_AMOUNT_INVALID");
  if(legacy)return {...input,amount};
  const startingCapital=payload.startingCapital;
  require(typeof startingCapital==="number"&&Number.isFinite(startingCapital)&&startingCapital>=0&&startingCapital<=1e12&&
    Number(startingCapital.toFixed(2))===startingCapital,"REAL_DNA_STARTING_CAPITAL_INVALID");
  return {...input,amount,startingCapital};
}
export function validateRealDNACommand(payload){
  require(exact(payload,[...fields,"confirmed"]),"REAL_DNA_FIELDS_INVALID");
  require(payload.confirmed===true,"REAL_DNA_CONFIRMATION_REQUIRED");
  return {...questionnaire(Object.fromEntries(fields.map(k=>[k,payload[k]]))),confirmed:true};
}
function calculate(input,{legacy=false}={}){
  // Preserve the established score. Starting capital is independent planning intent.
  const checked=questionnaire(input,{legacy});
  const {startingCapital,...riskInput}=checked;
  return {...buildInvestorDNARecord(riskInput),...(legacy?{}:{startingCapital}),confirmationSource};
}
function checkedPayload(payload){
  // Earlier confirmed rows remain read-only; never fabricate their starting capital.
  const legacy=exact(payload,storedKeys.filter(k=>k!=="startingCapital"));
  const keys=legacy?storedKeys.filter(k=>k!=="startingCapital"):storedKeys;
  require(exact(payload,keys),"REAL_DNA_STORED_PAYLOAD_INVALID");
  let expected;
  try{expected=calculate(Object.fromEntries((legacy?legacyFields:fields).map(k=>[k,payload[k]])),{legacy});}
  catch{fail("REAL_DNA_STORED_PAYLOAD_INVALID");}
  require(keys.every(k=>payload[k]===expected[k]),"REAL_DNA_STORED_PAYLOAD_INVALID");
  return expected;
}
function date(value){
  require(value instanceof Date||typeof value==="string","REAL_DNA_STORED_TIMESTAMP_INVALID");
  const d=new Date(value);
  require(Number.isFinite(d.getTime()),"REAL_DNA_STORED_TIMESTAMP_INVALID");
  return d.toISOString();
}
function decode(row,owner){
  require(row?.owner_id===owner&&row.product_scope==="REAL","REAL_DNA_STORED_OWNER_SCOPE_INVALID");
  const payload=checkedPayload(row.dna_payload);
  const createdAt=date(row.created_at),updatedAt=date(row.updated_at);
  require(updatedAt>=createdAt,"REAL_DNA_STORED_TIMESTAMP_INVALID");
  return {...payload,id:"REAL-DNA-"+owner,userId:owner,productScope:"REAL",
    source:"SERVER_REAL_DNA",createdAt,updatedAt};
}
export function validateRealDNARecord(dna,owner){
  ownerId(owner);
  const keys=Object.hasOwn(dna||{},"startingCapital")?recordKeys:recordKeys.filter(k=>k!=="startingCapital");
  require(exact(dna,keys)&&dna.id==="REAL-DNA-"+owner&&dna.userId===owner&&
    dna.productScope==="REAL"&&dna.source==="SERVER_REAL_DNA","REAL_DNA_RESPONSE_INVALID");
  const record=decode({owner_id:owner,product_scope:"REAL",
    dna_payload:Object.fromEntries(storedKeys.filter(k=>Object.hasOwn(dna,k)).map(k=>[k,dna[k]])),
    created_at:dna.createdAt,updated_at:dna.updatedAt},owner);
  require(record.createdAt===dna.createdAt&&record.updatedAt===dna.updatedAt,"REAL_DNA_RESPONSE_INVALID");
  return record;
}
const projection="owner_id, product_scope, dna_payload, created_at, updated_at";
const READ=`SELECT ${projection} FROM public.investor_dna_profiles
  WHERE owner_id=$1::uuid AND product_scope='REAL'`;
const CREATE=`INSERT INTO public.investor_dna_profiles (owner_id, product_scope, dna_payload)
  VALUES ($1::uuid,'REAL',$2::jsonb)
  ON CONFLICT (owner_id, product_scope) DO NOTHING
  RETURNING ${projection}`;
function resultRows(result){
  require(Array.isArray(result?.rows)&&result.rows.length<=1,"REAL_DNA_QUERY_RESULT_INVALID");
  return result.rows;
}
function response(owner,dna){
  return {ownerId:owner,productScope:"REAL",status:dna?"READY":"MISSING",dna};
}
export function createRealDNARepository({query}={}){
  require(typeof query==="function","REAL_DNA_QUERY_REQUIRED");
  async function read(authenticatedOwner){
    const owner=ownerId(authenticatedOwner);
    const rows=resultRows(await query(READ,[owner]));
    return response(owner,rows.length?decode(rows[0],owner):null);
  }
  async function createIfAbsent(authenticatedOwner,payload){
    const owner=ownerId(authenticatedOwner);
    const command=validateRealDNACommand(payload);
    const input=Object.fromEntries(fields.map(k=>[k,command[k]]));
    const calculated=calculate(input);
    const rows=resultRows(await query(CREATE,[owner,JSON.stringify(calculated)]));
    const result=rows.length?response(owner,decode(rows[0],owner)):await read(owner);
    require(result.status==="READY","REAL_DNA_CONFLICT_READ_UNAVAILABLE");
    // Same confirmed input may be retried safely. Different input requires an explicit
    // authenticated future review/update protocol; never overwrite a concurrent winner.
    require(fields.every(k=>result.dna[k]===input[k]),"REAL_DNA_ALREADY_EXISTS_CONFLICT");
    return {...result,created:rows.length===1};
  }
  return Object.freeze({read,createIfAbsent});
}
