import React,{useCallback,useRef,useState} from "react";
import {ActivityIndicator,Pressable,ScrollView,StyleSheet,Text,View} from "react-native";
import {router,useFocusEffect} from "expo-router";
import {loadRealEntrySetup,exitRealEntrySetup} from "../src/features/investor-dna/realEntrySetupRuntime";

export default function RealEntrySetupScreen(){
 const [status,setStatus]=useState("LOADING");
 const active=useRef(false),generation=useRef(0);
 const current=useCallback(n=>active.current&&generation.current===n,[]);
 const refresh=useCallback(async()=>{
  if(!active.current)return;
  const n=++generation.current;setStatus("LOADING");
  try{
   const result=await loadRealEntrySetup(()=>current(n));
   if(!current(n))return;
   if(result.status==="DNA_REQUIRED"){
    router.replace({pathname:"/real-investor-dna",params:{entry:"REAL_SETUP"}});return;
   }
   if(result.status==="READY"){router.replace("/(tabs)/dashboard");return;}
   setStatus(result.status);
  }catch(e){
   if(current(n))setStatus(["REAL_DNA_SESSION_CHANGED","REAL_STEP_UP_REQUIRED"].includes(e?.code)?"REAUTH":"UNAVAILABLE");
  }
 },[current]);
 useFocusEffect(useCallback(()=>{
  active.current=true;refresh();return()=>{active.current=false;++generation.current;};
 },[refresh]));
 const back=()=>{++generation.current;exitRealEntrySetup();router.replace("/(tabs)/dashboard");};
 const reauth=()=>{++generation.current;router.replace("/real-password-reauth");};
 const review=async()=>{
  if(status!=="PORTFOLIO_REQUIRED"&&status!=="PORTFOLIO_REVIEW_REQUIRED")return;
  // Recheck before opening Sync Center. Do not treat a stale empty response as authority.
  const n=++generation.current;setStatus("LOADING");
  try{
   const result=await loadRealEntrySetup(()=>current(n));if(!current(n))return;
   if(result.status==="READY"){router.replace("/(tabs)/dashboard");return;}
   if(result.status==="DNA_REQUIRED"){router.replace({pathname:"/real-investor-dna",params:{entry:"REAL_SETUP"}});return;}
   if(["PORTFOLIO_REQUIRED","PORTFOLIO_REVIEW_REQUIRED"].includes(result.status)){router.push("/portfolio-sync-center");return;}
   setStatus(result.status);
  }catch{if(current(n))setStatus("UNAVAILABLE");}
 };
 const missing=status==="PORTFOLIO_REQUIRED",partial=status==="PORTFOLIO_REVIEW_REQUIRED";
 return <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
  <Text style={styles.title}>Set up your REAL investment account</Text>
  {status==="LOADING"?<View style={styles.card}><ActivityIndicator color="#67e8f9"/><Text style={styles.body}>Checking confirmed Investor DNA and your current broker portfolio.</Text></View>:null}
  {missing||partial?<View style={styles.card}>
   <Text style={styles.heading}>{missing?"Connect your first verified broker portfolio":"Review your existing portfolio records"}</Text>
   <Text style={styles.body}>{missing?"Upload your broker valuation and matching cash or ledger statement. Review the documents and explicitly confirm the broker snapshot.":"Your server records do not form a complete canonical holdings and cash pair. Review the existing broker records in Sync Center. No replacement is automatic."}</Text>
   <Text style={styles.body}>Starting capital is planning information only. Transaction history is optional supporting evidence.</Text>
   <Pressable style={styles.primary} onPress={review}><Text style={styles.button}>Open Portfolio Sync Center</Text></Pressable>
   <Pressable style={styles.secondary} onPress={refresh}><Text style={styles.button}>Check portfolio again</Text></Pressable>
  </View>:null}
  {status==="DNA_REVIEW_REQUIRED"?<View style={styles.card}><Text style={styles.heading}>Starting capital not recorded</Text><Text style={styles.body}>Your previously confirmed REAL DNA is preserved. A separate authorized review is required to add starting capital.</Text></View>:null}
  {status==="UNAVAILABLE"||status==="REAUTH"?<View style={styles.card}><Text style={styles.heading}>REAL setup cannot be verified</Text><Text style={styles.body}>No portfolio or Investor DNA has been reset. Retry the authenticated check or log in to REAL again.</Text>
   <Pressable style={styles.primary} onPress={refresh}><Text style={styles.button}>Retry</Text></Pressable>
   <Pressable style={styles.secondary} onPress={reauth}><Text style={styles.button}>Log in to REAL again</Text></Pressable>
  </View>:null}
  <Pressable style={styles.secondary} onPress={back}><Text style={styles.button}>Return to Practice</Text></Pressable>
 </ScrollView>;
}
const styles=StyleSheet.create({
 screen:{flex:1,backgroundColor:"#060b18"},content:{width:"100%",maxWidth:760,alignSelf:"center",padding:22,paddingBottom:60,gap:14},
 title:{color:"#f8fafc",fontSize:26,fontWeight:"800"},heading:{color:"#67e8f9",fontSize:18,fontWeight:"800"},
 card:{backgroundColor:"#121b2d",borderColor:"#26344b",borderWidth:1,borderRadius:14,padding:16,gap:12},
 body:{color:"#a9b7ca",fontSize:15,lineHeight:22},primary:{backgroundColor:"#0e7490",padding:14,borderRadius:10,alignItems:"center"},
 secondary:{backgroundColor:"#26344b",padding:14,borderRadius:10,alignItems:"center"},button:{color:"#f8fafc",fontWeight:"800"}
});
