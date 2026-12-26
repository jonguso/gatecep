import React,{useCallback,useRef,useState} from "react";
import {ActivityIndicator,Pressable,Text,View,StyleSheet} from "react-native";
import {useFocusEffect} from "expo-router";
import {requireRealAdvisoryContext} from "../../../services/trade/brokerActionPlanStore";
import {loadRecoverySecurityEvidence} from "../goalRecoverySecurityEvidenceRuntime";
import {buildSectorRecoverySecurityReview} from "../goalRecoverySecurityEvidenceService";
import {recoveryPortfolioIdentity} from "../goalRecoveryMarketEvidenceService";
const money=v=>Number(v).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});

export default function RecoverySecurityDrilldown({sectorRow,sectorPlan,months,currentValue,includeCash=true,allowPurchases=true,expectedPortfolioIdentity}) {
  const [state,setState]=useState(null);
  const active=useRef(null);
  const admission=useRef(null);
  useFocusEffect(useCallback(()=>{
    const generation={};active.current=generation;admission.current=null;setState(null);
    let pending=false;
    const timer=setInterval(async()=>{
      const expected=admission.current;
      if(!expected||pending)return;pending=true;
      try{await requireRealAdvisoryContext(expected);}
      catch{if(active.current===generation&&admission.current===expected){
        admission.current=null;setState({error:"REAL access expired. Reauthenticate from Portfolio."});
      }}
      finally{pending=false;}
    },250);
    return()=>{clearInterval(timer);active.current=null;admission.current=null;};
  },[sectorRow?.sector,currentValue,includeCash,expectedPortfolioIdentity]));
  async function open(){
    const generation=active.current;if(!generation)return;
    setState({loading:true});
    try{
      const expected=await requireRealAdvisoryContext();
      const {wealth,evidence}=await loadRecoverySecurityEvidence(expected,{sector:sectorRow?.sector});
      await requireRealAdvisoryContext(expected);
      if(active.current!==generation)return;
      const value=includeCash?wealth.netWorth:wealth.holdingsValue;
      if(!Number.isFinite(value)||!Number.isFinite(Number(currentValue))||Math.abs(value-Number(currentValue))>.011)throw new Error("Changed portfolio evidence");
      if(expectedPortfolioIdentity!==undefined && (!expectedPortfolioIdentity || recoveryPortfolioIdentity(wealth)!==expectedPortfolioIdentity))throw new Error("Changed portfolio identity");
      admission.current=expected;
      setState(evidence.status==="AVAILABLE"?{evidence,holdings:wealth.holdings}:{error:evidence.message});
    }catch{if(active.current===generation)setState({error:"Unable to verify the current REAL investment evidence. Return and recalculate."});}
  }
  const review=state?.evidence?buildSectorRecoverySecurityReview({evidence:state.evidence,holdings:state.holdings,sectorRow,sectorPlan,months,allowPurchases}):null;
  return <View style={styles.container}>
    <Pressable style={styles.button} disabled={state?.loading} onPress={state?.evidence?()=>{setState(null);admission.current=null;}:open}>
      <Text style={styles.action}>{state?.evidence?"Hide securities":`Review ${sectorRow.sector} securities`}</Text>
    </Pressable>
    {state?.loading?<ActivityIndicator color="#67e8f9"/>:null}
    {state?.error?<Text style={styles.warning}>{state.error}</Text>:null}
    {review?<View style={styles.container}>
      <Text style={styles.muted}>Existing REAL holdings and eligible published NSE equity research in this sector. Amounts are temporary monthly scenario budgets. Alternatives are not a combined order.</Text>
      {state?.evidence?.marketScreen?<Text style={styles.muted}>Market screen: {state.evidence.marketScreen.reviewedCount}/{state.evidence.marketScreen.quotedCandidateCount} modeled · {state.evidence.marketScreen.eligibleNewCount} passed · {state.evidence.marketScreen.missingCount} not published · {state.evidence.marketScreen.failedCount} failed · {state.evidence.marketScreen.rejectedCount} rejected · {state.evidence.marketScreen.excludedInstrumentCount} ETF/REIT candidates need separate research.</Text>:null}
      {state?.evidence?.marketScreen?.status!=="COMPLETE"?<Text style={styles.warning}>Market screen incomplete or unavailable. This is not a conclusion that no eligible security exists.</Text>:null}
      {!review.rows.length?<Text style={styles.warning}>No eligible recommendation from the available evidence in this sector.</Text>:null}
      {review.rows.map(row=><View style={styles.row} key={row.symbol}>
        <Text style={styles.title}>{row.symbol} · {row.advisorAction.replace(/_/g," ")}</Text>
        <Text style={styles.muted}>{row.confidence} confidence · KES {money(row.price)} · {row.priceStatus} {row.marketDate} · {row.priceSource}</Text>
        <Text style={styles.body}>{row.rationale}</Text>
        {row.publication?<Text style={styles.muted}>New NSE security · approved financial period {row.publication.periodEnd} · revision {row.publication.revisionNumber} · modeled buy ceiling KES {money(row.modelBuyUnder)}. Model values are not guaranteed.</Text>:<Text style={styles.muted}>Existing REAL holding</Text>}
        {row.scenarioEligible?<Text style={styles.action}>Illustrative up to {row.approximateShares} shares/month · gross KES {money(row.estimatedGross)} before fees.</Text>:
          <Text style={styles.muted}>{row.action==="SELL"?"Review existing exposure; no sale quantity or proceeds assumed.":row.action==="BUY"?"No purchase amount passes the current scenario budget and concentration checks.":"Review only; no purchase suggested."}</Text>}
      </View>)}
    </View>:null}
  </View>;
}
const styles=StyleSheet.create({container:{gap:8,paddingVertical:4},button:{padding:10,borderRadius:10,borderWidth:1,borderColor:"#218da9"},action:{color:"#67e8f9",fontWeight:"800"},muted:{color:"#94a3b8",lineHeight:19},body:{color:"#cbd5e1",lineHeight:20},warning:{color:"#fde68a",lineHeight:20},title:{color:"#fff",fontWeight:"900"},row:{gap:6,padding:12,backgroundColor:"#020617",borderRadius:10}});
