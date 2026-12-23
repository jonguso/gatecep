import React,{useCallback,useRef,useState} from "react";
import {ActivityIndicator,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from "react-native";
import {router,useFocusEffect,useLocalSearchParams} from "expo-router";
import {realOnboardingEnabled,exitRealEntrySetup} from "../src/features/investor-dna/realEntrySetupRuntime";
import {REAL_DNA_CHOICES,validateRealDNAConfirmation} from "../src/features/investor-dna/api/realDNAClient";
import {openServerRealDNA,confirmServerRealDNA,verifyRealDNAConfirmation} from "../src/features/investor-dna/realDNARuntime";

const blank=()=>({goal:"",timeHorizon:"",marketDrop:"",contribution:"",experience:"",startingCapital:"",amount:"",confirmed:false});
const questions={goal:"What is your main real investing goal?",timeHorizon:"When do you expect to need the money?",
 marketDrop:"How would you respond to a market decline?",contribution:"How often do you plan to contribute?",
 experience:"What is your real investing experience?"};
function selectedLabel(key,value){return REAL_DNA_CHOICES[key]?.find(([id])=>id===value)?.[1]||"Not set";}
export default function RealInvestorDNAScreen(){
 const params=useLocalSearchParams();
 const fromEntry=realOnboardingEnabled()&&params.entry==="REAL_SETUP";
 const [loading,setLoading]=useState(true),[record,setRecord]=useState(null),[input,setInput]=useState(blank);
 const [error,setError]=useState(""),[saving,setSaving]=useState(false),[reloadRequired,setReloadRequired]=useState(false);
 const active=useRef(false),generation=useRef(0),timer=useRef(null),busy=useRef(false),ticket=useRef(null);
 const clearTimer=useCallback(()=>{if(timer.current!==null){clearTimeout(timer.current);timer.current=null;}},[]);
 const current=useCallback(n=>active.current&&generation.current===n,[]);
 const invalidate=useCallback(()=>{
  ++generation.current;clearTimer();ticket.current=null;busy.current=false;
  setRecord(null);setInput(blank());setSaving(false);setLoading(false);setReloadRequired(true);
  setError("Your REAL session expired. Log in to REAL again before continuing.");
 },[clearTimer]);
 const load=useCallback(async()=>{
  if(!active.current)return;
  const n=++generation.current;clearTimer();ticket.current=null;busy.current=false;
  setRecord(null);setLoading(true);setInput(blank());setSaving(false);setError("");setReloadRequired(false);
  try{
   const result=await openServerRealDNA();
   if(!current(n))return;
   await verifyRealDNAConfirmation(result.confirmationAuthority);
   if(!current(n))return;
   ticket.current=result.confirmationAuthority;
   timer.current=setTimeout(()=>{if(current(n))invalidate();},Math.max(0,result.grantExpiresAt-Date.now()));
   setRecord(result);
  }catch(e){if(current(n)){setError(e?.message||"Unable to load REAL Investor DNA.");setReloadRequired(true);}}
  finally{if(current(n))setLoading(false);}
 },[clearTimer,current,invalidate]);
 useFocusEffect(useCallback(()=>{
  active.current=true;load();
  return()=>{active.current=false;++generation.current;clearTimer();ticket.current=null;busy.current=false;
   setRecord(null);setInput(blank());setError("");setSaving(false);};
 },[load,clearTimer]));
 const change=(key,value)=>{if(active.current&&!busy.current)setInput(old=>({...old,[key]:value,confirmed:false}));};
 const confirm=async()=>{
  if(!active.current||busy.current||reloadRequired||record?.status!=="MISSING"||!ticket.current)return;
  let command;
  try{command=validateRealDNAConfirmation(input);}catch(e){setError(e.message);return;}
  const n=generation.current,authority=ticket.current;busy.current=true;setSaving(true);setError("");
  try{
   const result=await confirmServerRealDNA(authority,command);
   if(!current(n))return;
   await verifyRealDNAConfirmation(authority);
   if(!current(n))return;
   setRecord(result);setInput(blank());
  }catch(e){
   if(current(n)){setError(e?.message||"Confirmation could not be verified. Reload your REAL Investor DNA.");
    setReloadRequired(true);setRecord(null);setInput(blank());ticket.current=null;}
  }finally{if(current(n)){busy.current=false;setSaving(false);}}
 };
 const continueEntry=async()=>{
  if(!fromEntry||busy.current||record?.status!=="READY"||!ticket.current)return;
  const n=generation.current,authority=ticket.current;
  try{await verifyRealDNAConfirmation(authority);if(current(n))router.replace("/real-entry-setup");}
  catch(e){if(current(n)){setRecord(null);ticket.current=null;setError(e?.message||"REAL session unavailable.");setReloadRequired(true);}}
 };
 const returnPractice=()=>{++generation.current;exitRealEntrySetup();router.replace("/(tabs)/dashboard");};
 return (
  <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
   <Text style={styles.eyebrow}>COACH G · REAL</Text>
   <Text style={styles.title}>Your REAL Investor DNA</Text>
   <Text style={styles.subtitle}>Describe your actual investment intentions, not your Practice activity. Your confirmed answers help Coach G understand your real goals and risk preferences.</Text>
   {loading?<ActivityIndicator color="#22d3ee" size="large"/>:null}
   {error?<View style={styles.card}><Text accessibilityRole="alert" style={styles.warning}>{error}</Text>
    {reloadRequired?<Pressable style={styles.secondary} onPress={load}><Text style={styles.buttonText}>Reload REAL Investor DNA</Text></Pressable>:null}</View>:null}
   {!loading&&!reloadRequired&&record?.status==="MISSING"?(
    <View style={styles.card}>
     {Object.entries(questions).map(([key,label])=>(
      <View key={key} style={styles.question}>
       <Text style={styles.label}>{label}</Text>
       <View style={styles.options}>
        {REAL_DNA_CHOICES[key].map(([value,title])=>(
         <Pressable key={value} disabled={saving} accessibilityRole="radio" accessibilityState={{checked:input[key]===value}}
          style={[styles.choice,input[key]===value&&styles.selected]} onPress={()=>change(key,value)}>
          <Text style={styles.choiceText}>{title}</Text>
         </Pressable>
        ))}
       </View>
      </View>
     ))}
     <Text style={styles.label}>Starting investment capital (KES)</Text>
     <Text style={styles.help}>Your initial planning amount. Enter zero if you have not set aside capital yet. This does not create or fund a real broker portfolio.</Text>
     <TextInput style={styles.input} value={input.startingCapital} onChangeText={value=>change("startingCapital",value)}
      placeholder="Enter starting capital" placeholderTextColor="#8795aa" keyboardType="decimal-pad" editable={!saving} maxLength={16}/>
     <Text style={styles.label}>Planned contribution amount (KES)</Text>
     <Text style={styles.help}>Amount per selected contribution period or planned instance. This neither moves money nor changes your saved goal target.</Text>
     <TextInput style={styles.input} value={input.amount} onChangeText={value=>change("amount",value)}
      placeholder="Enter amount" placeholderTextColor="#8795aa" keyboardType="decimal-pad" editable={!saving} maxLength={16}/>
     <Pressable accessibilityRole="checkbox" accessibilityState={{checked:input.confirmed}} disabled={saving}
      style={styles.confirmBox} onPress={()=>setInput(old=>({...old,confirmed:!old.confirmed}))}>
      <Text style={styles.confirmText}>{input.confirmed?"☑":"☐"} These answers reflect my real investing intentions. I confirm this REAL Investor DNA.</Text>
     </Pressable>
     <Pressable disabled={saving||!input.confirmed} accessibilityRole="button"
       style={[styles.primary,(saving||!input.confirmed)&&styles.disabled]} onPress={confirm}>
      <Text style={styles.buttonText}>{saving?"Confirming…":"Confirm REAL Investor DNA"}</Text>
     </Pressable>
    </View>
   ):null}
   {!loading&&!reloadRequired&&record?.status==="READY"?(
    <View style={styles.card}>
     <Text style={styles.success}>Confirmed REAL Investor DNA</Text>
     <Text style={styles.help}>Restored from your authenticated REAL investor profile. Practice information is not used.</Text>
     {Object.keys(questions).map(key=>(
      <View key={key} style={styles.summaryRow}><Text style={styles.help}>{questions[key]}</Text>
       <Text style={styles.label}>{selectedLabel(key,record.dna[key])}</Text></View>
     ))}
     <View style={styles.summaryRow}><Text style={styles.help}>Starting investment capital</Text>
      <Text style={styles.label}>{record.dna.startingCapital==null?"Not recorded — separate review required":"KES "+record.dna.startingCapital.toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2})}</Text></View>
     <View style={styles.summaryRow}><Text style={styles.help}>Planned contribution</Text>
      <Text style={styles.label}>KES {record.dna.amount.toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2})}</Text></View>
     <View style={styles.summaryRow}><Text style={styles.help}>Investor profile</Text>
      <Text style={styles.label}>{record.dna.investorType} · {record.dna.riskProfile}</Text></View>
     <Text style={styles.help}>Changes to confirmed DNA require a separate review. Your saved goals and broker portfolio are unchanged.</Text>
    </View>
   ):null}
   {fromEntry?(<>
    {record?.status==="READY"&&!reloadRequired?<Pressable style={styles.primary} onPress={continueEntry} disabled={saving}>
     <Text style={styles.buttonText}>Continue REAL setup</Text></Pressable>:null}
    <Pressable style={styles.secondary} onPress={returnPractice} disabled={saving}><Text style={styles.buttonText}>Return to Practice</Text></Pressable>
   </>):<Pressable style={styles.secondary} onPress={()=>router.replace("/wealth-journey")} disabled={saving}>
    <Text style={styles.buttonText}>Return to Wealth Journey</Text>
   </Pressable>}
  </ScrollView>
 );
}
const styles=StyleSheet.create({
 screen:{flex:1,backgroundColor:"#060b18"},content:{width:"100%",maxWidth:760,alignSelf:"center",padding:22,paddingBottom:70,gap:14},
 eyebrow:{color:"#67e8f9",fontWeight:"800",fontSize:12,letterSpacing:1},title:{color:"#f8fafc",fontSize:28,fontWeight:"800"},
 subtitle:{color:"#a9b7ca",fontSize:15,lineHeight:22},card:{backgroundColor:"#121b2d",borderColor:"#26344b",borderWidth:1,borderRadius:14,padding:16,gap:13},
 question:{gap:8,marginBottom:7},label:{fontSize:15,color:"#e8f2ff",fontWeight:"700"},help:{color:"#a9b7ca",fontSize:13,lineHeight:19},
 options:{flexDirection:"row",flexWrap:"wrap",gap:8},choice:{backgroundColor:"#0b1324",borderRadius:10,borderColor:"#334155",borderWidth:1,paddingVertical:11,paddingHorizontal:14,minHeight:43},
 selected:{backgroundColor:"#164e63",borderColor:"#22d3ee"},choiceText:{color:"#e8f2ff",fontWeight:"600"},input:{color:"#f8fafc",backgroundColor:"#0b1324",borderRadius:9,borderColor:"#334155",borderWidth:1,padding:12,fontSize:16},
 confirmBox:{padding:12,borderRadius:9,borderColor:"#475569",borderWidth:1},confirmText:{color:"#e8f2ff",lineHeight:21},
 primary:{backgroundColor:"#0e7490",padding:14,borderRadius:10,alignItems:"center"},secondary:{backgroundColor:"#26344b",padding:14,borderRadius:10,alignItems:"center"},
 buttonText:{color:"#f8fafc",fontWeight:"800"},disabled:{opacity:0.5},warning:{color:"#fbbf24",lineHeight:20},success:{fontSize:18,fontWeight:"800",color:"#67e8f9"},
 summaryRow:{borderBottomWidth:1,borderBottomColor:"#26344b",paddingBottom:10,gap:4}
});
