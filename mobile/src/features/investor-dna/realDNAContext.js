// Build an investor context only from verified REAL server DNA and authenticated account identity.
import {validateServerRealDNA} from "./api/realDNAClient.js";

export function buildScopedRealInvestorContext(record,user,ownerId){
 if(!user||user.id!==ownerId||user.role!=="USER"||record?.ownerId!==ownerId||record.productScope!=="REAL"||
   !["READY","MISSING"].includes(record.status)||(record.status==="MISSING"&&record.dna!==null))
  throw Error("REAL_DNA_CONTEXT_UNVERIFIED");
 const dna=record.status==="READY"?validateServerRealDNA(record.dna,ownerId):null;
 const identity=Object.freeze({firstName:typeof user.firstName==="string"?user.firstName:null,
   lastName:typeof user.lastName==="string"?user.lastName:null});
 const investor=Object.freeze({investorType:dna?.investorType??null,goal:dna?.goal??null,riskProfile:dna?.riskProfile??null});
 // Both monetary fields are planning intent, never actual holdings, cash or goal targets.
 const profile=Object.freeze({...identity,...investor,productScope:"REAL",...(dna?{timeHorizon:dna.timeHorizon,
   experience:dna.experience,marketDrop:dna.marketDrop,contribution:dna.contribution,amount:dna.amount,startingCapital:dna.startingCapital??null}:{})});
 return Object.freeze({authority:"SERVER_REAL_DNA",ownerId,productScope:"REAL",realDNAStatus:record.status,
   id:ownerId,storedProfile:profile,profile,investorDNA:dna,wealthBlueprint:null,practicePortfolio:null,
   identity,investor,journey:Object.freeze({hasInvestorDNA:!!dna,hasWealthBlueprint:false,hasPracticePortfolio:false})});
}
