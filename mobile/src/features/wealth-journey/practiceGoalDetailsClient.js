import {deployedPracticeRequested,assertDeployedInvestorWeb} from "../../config/deployedInvestorWebPolicy.js";
// No browser goal storage. Each list/open reads the authenticated Practice API.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const goalIdPattern=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const maxRevision=2147483647;
const scope="PRACTICE";
const messages={
  PRACTICE_GOALS_UNAVAILABLE:"Saved Practice goals are unavailable. Retry after the connection is restored.",
  PRACTICE_GOAL_SESSION_CHANGED:"Your Practice session changed. Reopen the goal before saving.",
  PRACTICE_GOAL_REVISION_CONFLICT:"This goal was changed in another session. Reload its latest details before saving.",
  PRACTICE_GOAL_COMMIT_UNCONFIRMED:"The save could not be confirmed. Reload the goal before attempting another save.",
  PRACTICE_GOAL_RELOAD_REQUIRED:"Reload the goal before attempting another save.",
  PRACTICE_GOAL_INPUT_INVALID:"Enter a goal name (up to 120 characters), a positive KES amount with no more than two decimal places, and a valid YYYY-MM-DD date.",
  PRACTICE_GOAL_MATCH_AMBIGUOUS:"More than one saved goal matches. Reopen the intended goal by its identifier.",
  PRACTICE_GOAL_IDENTIFIER_INVALID:"The goal identifier is invalid. Reopen the intended goal.",
  PRACTICE_GOAL_DNA_REQUIRED:"Your Practice Investor DNA must be available before saving goals.",
  PRACTICE_GOALS_LOCAL_ONLY:"Local Practice goal persistence is not enabled."
};
function fail(code){const e=Error(messages[code]||messages.PRACTICE_GOALS_UNAVAILABLE);e.code=code;throw e;}
const require=(ok,code="PRACTICE_GOALS_UNAVAILABLE")=>{if(!ok)fail(code);};
const clean=v=>typeof v==="string"?v.trim():"";
const key=v=>clean(v).toUpperCase().replace(/[^A-Z0-9]+/g,"_").replace(/^_+|_+$/g,"");
function date(v){
  if(typeof v!=="string"||!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(v))return false;
  const d=new Date(v+"T00:00:00.000Z");
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;
}
function validName(v){
  return typeof v==="string"&&v===v.trim()&&v.length>0&&v.length<=120&&!/[\u0000-\u001f\u007f]/.test(v);
}
function validAmount(v){
  return (typeof v==="number"||typeof v==="string")&&/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(String(v))
    && Number.isFinite(Number(v))&&Number(v)>0&&Number(v)<=999999999999.99;
}
function checkedGoal(g){
  require(g&&typeof g.id==="string"&&goalIdPattern.test(g.id)&&validName(g.name)&&
    typeof g.targetAmount==="number"&&validAmount(g.targetAmount)&&date(g.targetDate)&&g.currency==="KES"&&
    g.priority==="MEDIUM"&&g.source==="SERVER_PRACTICE_GOALS"&&Number.isInteger(g.revision)&&
    g.revision>=1&&g.revision<=maxRevision&&typeof g.updatedAt==="string"&&Number.isFinite(Date.parse(g.updatedAt)));
  return {id:g.id,name:g.name,targetAmount:g.targetAmount,targetDate:g.targetDate,currency:"KES",
    priority:"MEDIUM",source:"SERVER_PRACTICE_GOALS",revision:g.revision,updatedAt:g.updatedAt};
}
function baseUrl(value){
  if(deployedPracticeRequested())return assertDeployedInvestorWeb(value,"PRACTICE");
  let u;try{u=new URL(value);}catch{fail("PRACTICE_GOALS_LOCAL_ONLY");}
  require(["http://127.0.0.1:4000","http://localhost:4000"].includes(u.origin)&&
    u.pathname==="/"&&!u.search&&!u.hash&&!u.username&&!u.password,"PRACTICE_GOALS_LOCAL_ONLY");
  return u.origin;
}
function ownerOf(context){
  require(context?.authority==="SERVER_PRACTICE_OMS_CACHE"&&context.productScope===scope&&
    typeof context.ownerId==="string"&&uuid.test(context.ownerId),"PRACTICE_GOAL_SESSION_CHANGED");
  return context.ownerId;
}
export function createPracticeGoalDetailsClient({readSession,enabled,apiUrl,fetchImpl=globalThis.fetch}={}){
  require(typeof readSession==="function"&&typeof enabled==="function"&&typeof fetchImpl==="function");
  const tickets=new WeakMap();
  async function session(owner,previous){
    require(enabled(),"PRACTICE_GOALS_LOCAL_ONLY");
    let current;try{current=await readSession();}catch{fail("PRACTICE_GOAL_SESSION_CHANGED");}
    require(enabled()&&current?.ownerId===owner&&current.role==="USER"&&current.productMode===scope&&
      typeof current.token==="string"&&current.token.length>0&&(!previous||current.token===previous.token),
      "PRACTICE_GOAL_SESSION_CHANGED");
    return current;
  }
  async function request(owner,expected,command){
    const url=baseUrl(apiUrl)+"/investor-dna/"+encodeURIComponent(owner)+"/practice-goals";
    const current=await session(owner,expected);
    let response;
    try{
      response=await fetchImpl(url,{method:command?"POST":"GET",redirect:"error",cache:"no-store",
        credentials:"omit",headers:{Authorization:"Bearer "+current.token,
          ...(command?{"Content-Type":"application/json"}:{})},...(command?{body:JSON.stringify(command)}:{})});
    }catch{fail(command?"PRACTICE_GOAL_COMMIT_UNCONFIRMED":"PRACTICE_GOALS_UNAVAILABLE");}
    await session(owner,current);
    let data;try{data=await response.json();}catch{fail(command?"PRACTICE_GOAL_COMMIT_UNCONFIRMED":"PRACTICE_GOALS_UNAVAILABLE");}
    await session(owner,current);
    if(response.status===401||response.status===403)fail("PRACTICE_GOAL_SESSION_CHANGED");
    if(response.status===409&&data?.code==="PRACTICE_GOAL_REVISION_CONFLICT")fail(data.code);
    if(response.status===409&&data?.code==="PRACTICE_GOAL_DNA_REQUIRED")fail(data.code);
    if(response.status===503&&data?.code==="PRACTICE_GOALS_LOCAL_ONLY")fail(data.code);
    if(!response.ok||response.status!==200||data?.ok!==true){
      fail(command?"PRACTICE_GOAL_COMMIT_UNCONFIRMED":"PRACTICE_GOALS_UNAVAILABLE");
    }
    try{
      require(data.ownerId===owner&&data.productScope===scope);
      if(command){
        const goal=checkedGoal(data.goal);
        require(goal.id===command.id&&goal.name===command.name&&goal.targetAmount===command.targetAmount&&
          goal.targetDate===command.targetDate&&goal.revision===command.expectedRevision+1);
        return goal;
      }
      require(Array.isArray(data.goals));
      const goals=data.goals.map(checkedGoal);
      require(new Set(goals.map(g=>g.id)).size===goals.length);
      return goals;
    }catch{fail(command?"PRACTICE_GOAL_COMMIT_UNCONFIRMED":"PRACTICE_GOALS_UNAVAILABLE");}
  }
  async function list(context){
    const owner=ownerOf(context);
    const current=await session(owner);
    return request(owner,current,null);
  }
  async function open(context,{goalId,name}={}){
    const owner=ownerOf(context), current=await session(owner);
    const goals=await request(owner,current,null);
    const requestedId=clean(goalId), fallback=clean(name)||clean(context.investorDNA?.goal)||
      clean(context.profile?.goal)||"Financial Goal";
    const candidateId=requestedId||"GOAL_"+key(fallback);
    let match=goals.find(g=>g.id===candidateId);
    if(!match){
      const matches=goals.filter(g=>key(g.name)&&key(g.name)===key(fallback));
      require(matches.length<=1,"PRACTICE_GOAL_MATCH_AMBIGUOUS");
      match=matches[0];
    }
    const id=match?.id||candidateId;
    require(goalIdPattern.test(id)&&id!=="GOAL_","PRACTICE_GOAL_IDENTIFIER_INVALID");
    const editAuthority=Object.freeze({});
    tickets.set(editAuthority,{owner,token:current.token,id,revision:match?.revision??0,busy:false,used:false});
    return {...(match||{id,name:fallback,targetAmount:null,targetDate:null,currency:"KES",priority:"MEDIUM",revision:0}),
      productScope:scope,editAuthority};
  }
  async function save(context,authority,input={}){
    const owner=ownerOf(context), ticket=tickets.get(authority);
    require(ticket&&ticket.owner===owner,"PRACTICE_GOAL_SESSION_CHANGED");
    require(!ticket.busy&&!ticket.used,"PRACTICE_GOAL_RELOAD_REQUIRED");
    const name=clean(input.name), amount=typeof input.targetAmount==="string"?input.targetAmount.trim():input.targetAmount;
    const targetDate=clean(input.targetDate);
    require((input.goalId==null||input.goalId===ticket.id)&&ticket.revision<maxRevision,"PRACTICE_GOAL_RELOAD_REQUIRED");
    require(validName(name)&&validAmount(amount)&&date(targetDate),"PRACTICE_GOAL_INPUT_INVALID");
    ticket.busy=true;
    try{
      await session(owner,ticket);
      ticket.used=true; // A sent or uncertain command is never automatically repeated.
      return await request(owner,ticket,{id:ticket.id,name,targetAmount:Number(amount),targetDate,expectedRevision:ticket.revision});
    }finally{ticket.busy=false;}
  }
  return Object.freeze({list,open,save});
}
