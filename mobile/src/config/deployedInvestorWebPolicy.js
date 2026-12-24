// Shared Expo source; the deployed server-persistence cutover initially supports
// secure web only. Native durable cache/locking needs its own verified adapter.
// Values are public build-time configuration, never identity/entitlement evidence.
export const deployedPracticeRequested=()=>process.env.EXPO_PUBLIC_PRACTICE_DEPLOYED_PERSISTENCE_ENABLED==="true";
export const deployedRealPlanningRequested=()=>process.env.EXPO_PUBLIC_REAL_DEPLOYED_PLANNING_ENABLED==="true";
export const localInvestorWeb=()=>["http://localhost:8081","http://127.0.0.1:8081"].includes(globalThis.location?.origin);
function fail(code){const e=Error(code);e.code=code;throw e;}
function publicHttpsOrigin(value){
  if(typeof value!=="string"||!value||value.trim()!==value)fail("DEPLOYED_INVESTOR_ORIGIN_REQUIRED");
  let url;try{url=new URL(value);}catch{fail("DEPLOYED_INVESTOR_ORIGIN_REQUIRED");}
  // Explicit DNS origin only: no IP literals, local/private names, credentials,
  // paths, wildcard subdomains, alternate ports or scheme downgrade.
  const host=url.hostname;
  if(url.protocol!=="https:"||url.port||url.username||url.password||url.pathname!=="/"||
    url.search||url.hash||!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)||
    /(?:^|\.)(?:localhost|local|internal|test|invalid|example)$/.test(host)||
    (value!==url.origin&&value!==url.origin+"/"))fail("DEPLOYED_INVESTOR_ORIGIN_REQUIRED");
  return url.origin;
}
const configured=()=>({
  practice:deployedPracticeRequested(),real:deployedRealPlanningRequested(),
  appOrigin:process.env.EXPO_PUBLIC_GATECEP_DEPLOYED_WEB_ORIGIN,
  apiOrigin:process.env.EXPO_PUBLIC_GATECEP_DEPLOYED_API_ORIGIN,
  runtimeApi:process.env.EXPO_PUBLIC_API_URL
});
export function assertDeployedInvestorWeb(apiUrl,scope,{config=configured(),runtime=globalThis}={}){
  if(!["PRACTICE","REAL"].includes(scope)||
    (scope==="PRACTICE"?config.practice!==true:config.real!==true))
    fail("DEPLOYED_INVESTOR_ACTIVATION_REQUIRED");
  const app=publicHttpsOrigin(config.appOrigin),api=publicHttpsOrigin(config.apiOrigin);
  if(publicHttpsOrigin(config.runtimeApi)!==api||publicHttpsOrigin(apiUrl)!==api)
    fail("DEPLOYED_INVESTOR_API_MISMATCH");
  if(runtime?.location?.origin!==app||runtime.isSecureContext!==true)
    fail("DEPLOYED_INVESTOR_SECURE_WEB_REQUIRED");
  if(scope==="PRACTICE"){
    try{
      const storage=runtime.localStorage;
      if(!storage||typeof storage.getItem!=="function"||typeof storage.setItem!=="function"||
        typeof storage.removeItem!=="function"||typeof runtime.navigator?.locks?.request!=="function"||
        typeof runtime.crypto?.subtle?.digest!=="function"||typeof runtime.TextEncoder!=="function")
        fail("PRACTICE_DEPLOYED_WEB_STORAGE_REQUIRED");
    }catch{fail("PRACTICE_DEPLOYED_WEB_STORAGE_REQUIRED");}
  }
  return api;
}
export function assertPracticeWebRuntime(apiUrl){
  if(deployedPracticeRequested())return assertDeployedInvestorWeb(apiUrl,"PRACTICE");
  if(!localInvestorWeb())fail("PRACTICE_OMS_ACTIVATION_REQUIRED");
}
