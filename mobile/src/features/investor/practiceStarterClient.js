import {deployedPracticeRequested,assertDeployedInvestorWeb} from "../../config/deployedInvestorWebPolicy.js";
// Local server-authoritative Practice first setup. No cache writes or arbitrary payloads.
import {validatePracticeDnaRecord} from "./practiceStartupRestoration.js";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{64}$/;
const known=new Set(["WELCOME_REQUIRED","STARTER_REQUIRED","READY"]);
function require(ok,code){if(!ok){const e=Error(code);e.code=code;throw e;}}
function apiOrigin(value){
  if(deployedPracticeRequested())return assertDeployedInvestorWeb(value,"PRACTICE");
  let url;try{url=new URL(value);}catch{require(false,"PRACTICE_STARTER_LOCAL_API_REQUIRED");}
  require(url.protocol==="http:"&&["localhost","127.0.0.1","[::1]"].includes(url.hostname)&&url.port==="4000"&&
    !url.username&&!url.password&&!url.search&&!url.hash&&(url.pathname==="/"||url.pathname===""),
    "PRACTICE_STARTER_LOCAL_API_REQUIRED");
  return url.origin;
}
export function validateStarterStatus(data,owner,{deployed=false}={}){
  require(data?.ok===true&&data.ownerId===owner&&data.productScope==="PRACTICE"&&known.has(data.status),
    "PRACTICE_STARTER_RESPONSE_INVALID");
  if(data.status==="READY"){
    require(Number.isSafeInteger(data.stateRevision)&&data.stateRevision>=1&&
      Number.isSafeInteger(data.omsRevision)&&data.omsRevision>=1&&typeof data.created==="boolean",
      "PRACTICE_STARTER_RESPONSE_INVALID");
  }
  if(data.status==="STARTER_REQUIRED"){
    const p=data.plan,cents=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&Math.abs(v*100-Math.round(v*100))<1e-6;
    require(p?.ownerId===owner&&p.productScope==="PRACTICE"&&p.brokerId==="GDB"&&p.planVersion===1&&
      p.dnaId==="DNA-"+owner&&sha.test(p.planSha256||"")&&
      (deployed?(p.quoteSource==="DEPLOYED_VERIFIED_MARKET"&&typeof p.quoteProvider==="string"&&
        /^[A-Z][A-Z0-9_-]{1,63}$/.test(p.quoteProvider)&&
        // Temporary deployed UAT compatibility with the server-verified EOD cache.
        // A dedicated production provider is a separate milestone; other test/local names stay denied.
        (p.quoteProvider==="LOCAL_VERIFIED_EOD"||!/(?:LOCAL|MOCK|DEMO|TEST|UNKNOWN|SYNTHETIC)/.test(p.quoteProvider))&&
        typeof p.quoteAsOf==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(p.quoteAsOf)&&Number.isFinite(Date.parse(p.quoteAsOf))&&
        new Date(p.quoteAsOf).toISOString().slice(0,10)===p.quoteAsOf):p.quoteSource==="LOCAL_VERIFIED_EOD")&&
      typeof p.quoteAsOf==="string"&&p.startingAmount===10000&&cents(p.investedAmount)&&cents(p.availableCash)&&
      Math.round(p.investedAmount*100)+Math.round(p.availableCash*100)===1000000&&
      p.investedAmount>0&&Array.isArray(p.holdings)&&p.holdings.length>0&&
      p.holdings.every(h=>h?.isPractice===true&&typeof h.symbol==="string"&&Number.isSafeInteger(h.quantity)&&h.quantity>0&&
        cents(h.marketValue)&&cents(Number(h.marketPrice))&&Number(h.marketPrice)>0&&
        Math.round(h.marketValue*100)===h.quantity*Math.round(Number(h.marketPrice)*100))&&
      new Set(p.holdings.map(h=>h.symbol)).size===p.holdings.length&&
      p.holdings.reduce((sum,h)=>sum+Math.round(h.marketValue*100),0)===Math.round(p.investedAmount*100)&&
      Array.isArray(p.allocations)&&p.allocations.length===2&&
      p.allocations.every(a=>typeof a.name==="string"&&Number.isFinite(a.weight)&&a.weight>=0&&a.weight<=100&&cents(a.amount))&&
      Array.isArray(p.missingSymbols)&&Array.isArray(p.unaffordableSymbols),
      "PRACTICE_STARTER_PREVIEW_INVALID");
  }
  return data;
}
export function createPracticeStarterClient({apiUrl,fetchImpl,assertSession}){
  async function request(session,method,path,body){
    require(typeof session?.ownerId==="string"&&uuid.test(session.ownerId)&&typeof session.token==="string"&&
      session.token.length>0,"PRACTICE_STARTER_SESSION_CHANGED");
    const base=apiOrigin(apiUrl);
    await assertSession(session);
    const response=await fetchImpl(base+path,{method,redirect:"error",cache:"no-store",
      headers:{Authorization:"Bearer "+session.token,"Content-Type":"application/json"},
      ...(body?{body:JSON.stringify(body)}:{})});
    const data=await response.json();
    await assertSession(session);
    if(!response.ok)require(false,["PRACTICE_LEGACY_RECOVERY_REQUIRED","PRACTICE_STARTER_PREVIEW_CHANGED","PRACTICE_STARTER_COMMIT_UNCONFIRMED",
      "PRACTICE_STARTER_DNA_REQUIRED","PRACTICE_STARTER_PARTIAL_STATE"].includes(data?.code)?data.code:"PRACTICE_STARTER_UNAVAILABLE");
    return data;
  }
  const path=session=>"/investor-dna/"+encodeURIComponent(session.ownerId)+"/practice-state/starter";
  async function status(session){return validateStarterStatus(await request(session,"GET",path(session)),session.ownerId,{deployed:deployedPracticeRequested()});}
  async function confirm(session,planSha256){
    require(typeof planSha256==="string"&&sha.test(planSha256),"PRACTICE_STARTER_PREVIEW_INVALID");
    const data=validateStarterStatus(await request(session,"POST",path(session),{confirmed:true,planSha256}),session.ownerId,{deployed:deployedPracticeRequested()});
    require(data.status==="READY","PRACTICE_STARTER_UNAVAILABLE");return data;
  }
  async function createDna(session,payload){
    const data=await request(session,"POST","/investor-dna",payload);
    const record=validatePracticeDnaRecord(data,session.ownerId);
    require(typeof data.created==="boolean","PRACTICE_DNA_CREATE_NOT_CONFIRMED");
    return {...record,created:data.created,coachG:data.coachG};
  }
  return Object.freeze({status,confirm,createDna});
}
