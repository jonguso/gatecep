import {deployedRealPlanningRequested,assertDeployedInvestorWeb} from "../../config/deployedInvestorWebPolicy.js";
// No browser goal storage. Every request is bound to an authenticated REAL grant.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const goalIdPattern=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const maxRevision=2147483647;
const scope="REAL";
const messages={
  REAL_GOALS_UNAVAILABLE:"Saved REAL goals are unavailable. Retry after the connection is restored.",
  REAL_GOAL_SESSION_CHANGED:"Your REAL session changed. Reopen the goal before saving.",
  REAL_GOAL_REVISION_CONFLICT:"This goal was changed in another session. Reload its latest details before saving.",
  REAL_GOAL_COMMIT_UNCONFIRMED:"The save could not be confirmed. Reload the goal before attempting another save.",
  REAL_GOAL_RELOAD_REQUIRED:"Reload the goal before attempting another save.",
  REAL_GOAL_INPUT_INVALID:"Enter a goal name (up to 120 characters), a positive KES amount with no more than two decimal places, and a valid YYYY-MM-DD date.",
  REAL_GOAL_MATCH_AMBIGUOUS:"More than one saved goal matches. Reopen the intended goal by its identifier.",
  REAL_GOAL_IDENTIFIER_INVALID:"The goal identifier is invalid. Reopen the intended goal.",
  REAL_STEP_UP_REQUIRED:"Log in to REAL again before opening your goal.",
  REAL_GOALS_LOCAL_ONLY:"Local REAL goal persistence is not enabled.",
  REAL_GOAL_NOT_FOUND:"The selected saved REAL goal was not found. Reopen the intended goal."
};
function fail(code){const e=Error(messages[code]||messages.REAL_GOALS_UNAVAILABLE);e.code=code;throw e;}
const require=(ok,code="REAL_GOALS_UNAVAILABLE")=>{if(!ok)fail(code);};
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
    g.priority==="MEDIUM"&&g.source==="SERVER_REAL_GOALS"&&Number.isInteger(g.revision)&&
    g.revision>=1&&g.revision<=maxRevision&&typeof g.updatedAt==="string"&&Number.isFinite(Date.parse(g.updatedAt)));
  return {id:g.id,name:g.name,targetAmount:g.targetAmount,targetDate:g.targetDate,currency:"KES",
    priority:"MEDIUM",source:"SERVER_REAL_GOALS",revision:g.revision,updatedAt:g.updatedAt};
}
function baseUrl(value){
  if(deployedRealPlanningRequested())return assertDeployedInvestorWeb(value,"REAL");
  let u;try{u=new URL(value);}catch{fail("REAL_GOALS_LOCAL_ONLY");}
  require(["http://127.0.0.1:4000","http://localhost:4000"].includes(u.origin)&&
    u.pathname==="/"&&!u.search&&!u.hash&&!u.username&&!u.password,"REAL_GOALS_LOCAL_ONLY");
  return u.origin;
}
const grantPattern=/^[0-9a-f]{64}$/;
export function createRealGoalDetailsClient({readSession,enabled,apiUrl,fetchImpl=globalThis.fetch,now=Date.now}={}){
  require(typeof readSession==="function"&&typeof enabled==="function"&&typeof fetchImpl==="function"&&typeof now==="function");
  const tickets=new WeakMap();
  async function session(previous){
    require(enabled(),"REAL_GOALS_LOCAL_ONLY");
    let current;try{current=await readSession();}catch{fail("REAL_GOAL_SESSION_CHANGED");}
    require(enabled()&&typeof current?.ownerId==="string"&&uuid.test(current.ownerId)&&current.role==="USER"&&
      current.productMode===scope&&typeof current.token==="string"&&current.token.length>0,
      "REAL_GOAL_SESSION_CHANGED");
    require(typeof current.grant==="string"&&grantPattern.test(current.grant)&&
      Number.isFinite(current.expiry)&&current.expiry>now(),"REAL_STEP_UP_REQUIRED");
    require(!previous||(current.ownerId===previous.ownerId&&current.token===previous.token&&
      current.grant===previous.grant&&current.expiry===previous.expiry),"REAL_GOAL_SESSION_CHANGED");
    return Object.freeze({ownerId:current.ownerId,role:current.role,productMode:scope,
      token:current.token,grant:current.grant,expiry:current.expiry});
  }
  async function request(expected,command){
    const url=baseUrl(apiUrl)+"/real-goals";
    const current=await session(expected);
    const owner=current.ownerId;
    let response;
    try{
      response=await fetchImpl(url,{method:command?"POST":"GET",redirect:"error",cache:"no-store",
        credentials:"omit",headers:{Authorization:"Bearer "+current.token,"X-Real-Grant":current.grant,
          ...(command?{"Content-Type":"application/json"}:{})},...(command?{body:JSON.stringify(command)}:{})});
    }catch{fail(command?"REAL_GOAL_COMMIT_UNCONFIRMED":"REAL_GOALS_UNAVAILABLE");}
    await session(current);
    let data;try{data=await response.json();}catch{fail(command?"REAL_GOAL_COMMIT_UNCONFIRMED":"REAL_GOALS_UNAVAILABLE");}
    await session(current);
    if(response.status===401||response.status===403)fail("REAL_STEP_UP_REQUIRED");
    if(response.status===409&&data?.code==="REAL_GOAL_REVISION_CONFLICT")fail(data.code);
    if(response.status===503&&data?.code==="REAL_GOALS_LOCAL_ONLY")fail(data.code);
    if(!response.ok||response.status!==200||data?.ok!==true){
      fail(command?"REAL_GOAL_COMMIT_UNCONFIRMED":"REAL_GOALS_UNAVAILABLE");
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
    }catch{fail(command?"REAL_GOAL_COMMIT_UNCONFIRMED":"REAL_GOALS_UNAVAILABLE");}
  }
  async function list(expected){
    const current=await session(expected);
    return request(current,null);
  }
  async function open({goalId,name}={},expected){
    const current=await session(expected);
    const goals=await request(current,null);
    const requestedId=clean(goalId), requestedName=clean(name);
    if(requestedId)require(goalIdPattern.test(requestedId),"REAL_GOAL_IDENTIFIER_INVALID");
    let match=requestedId?goals.find(g=>g.id===requestedId):null;
    if(!match&&!requestedId&&requestedName){
      const matches=goals.filter(g=>key(g.name)&&key(g.name)===key(requestedName));
      require(matches.length<=1,"REAL_GOAL_MATCH_AMBIGUOUS");
      match=matches[0];
    }
    if(!match&&!requestedId&&!requestedName&&goals.length===1)match=goals[0];
    require(match||goals.length===0,"REAL_GOAL_NOT_FOUND");
    const fallback=requestedName||"Financial Goal";
    const id=match?.id||requestedId||"GOAL_"+key(fallback);
    require(goalIdPattern.test(id)&&id!=="GOAL_","REAL_GOAL_IDENTIFIER_INVALID");
    const editAuthority=Object.freeze({});
    tickets.set(editAuthority,{...current,id,revision:match?.revision??0,busy:false,used:false});
    return {...(match||{id,name:fallback,targetAmount:null,targetDate:null,currency:"KES",priority:"MEDIUM",revision:0}),
      productScope:scope,grantExpiresAt:current.expiry,editAuthority};
  }
  async function save(authority,input={}){
    const ticket=tickets.get(authority);
    require(ticket,"REAL_GOAL_SESSION_CHANGED");
    require(!ticket.busy&&!ticket.used,"REAL_GOAL_RELOAD_REQUIRED");
    const name=clean(input.name), amount=typeof input.targetAmount==="string"?input.targetAmount.trim():input.targetAmount;
    const targetDate=clean(input.targetDate);
    require((input.goalId==null||input.goalId===ticket.id)&&ticket.revision<maxRevision,"REAL_GOAL_RELOAD_REQUIRED");
    require(validName(name)&&validAmount(amount)&&date(targetDate),"REAL_GOAL_INPUT_INVALID");
    ticket.busy=true;
    try{
      await session(ticket);
      ticket.used=true; // A sent or uncertain command is never automatically repeated.
      return await request(ticket,{id:ticket.id,name,targetAmount:Number(amount),targetDate,expectedRevision:ticket.revision});
    }finally{ticket.busy=false;}
  }
  async function verifyEdit(authority){
    const ticket=tickets.get(authority);
    require(ticket,"REAL_GOAL_SESSION_CHANGED");
    await session(ticket);
  }
  return Object.freeze({list,open,save,capture:session,verifyEdit,owns:ticket=>tickets.has(ticket)});
}
