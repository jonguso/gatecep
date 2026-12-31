import {useCallback,useRef,useState} from "react";
import {useFocusEffect} from "expo-router";
import {AppState} from "react-native";
import {API_URL} from "../../config/apiConfig";
import {createMarketBoardRefreshController,readMarketBoardSnapshot} from "./marketBoardAutoRefresh";
// This is used only by the shared Markets screen; existing trade/Practice readers remain unchanged.
export default function useNativeMarketBoardData(){
 const [state,setState]=useState({snapshot:null,checking:false,error:"",lastChecked:null,lastSuccessfulCheck:null,checks:0,evidence:"UNAVAILABLE"});
 const controller=useRef(null);
 if(!controller.current)controller.current=createMarketBoardRefreshController({
   request:({signal})=>readMarketBoardSnapshot(API_URL,{signal}),onState:setState
 });
 const reload=useCallback(()=>controller.current.reload(),[]);
 useFocusEffect(useCallback(()=>{
   let focused=true,appState=AppState.currentState;
   const sync=()=>controller.current.setActive(focused&&appState!=="background"&&appState!=="inactive"&&
     (typeof document==="undefined"||document.visibilityState!=="hidden"));
   const sub=AppState.addEventListener("change",next=>{appState=next;sync();});
   if(typeof document!=="undefined")document.addEventListener("visibilitychange",sync);
   sync();
   return ()=>{focused=false;controller.current.setActive(false);sub.remove();
     if(typeof document!=="undefined")document.removeEventListener("visibilitychange",sync);};
 },[]));
 const s=state.snapshot;
 return {rows:s?.rows??[],verifiedRows:s?.verifiedRows??[],connected:!!s,loading:!s&&state.checking,
  checking:state.checking,lastUpdated:s?.generatedAt??null,marketDate:s?.marketDate??null,provider:s?.provider??"",
  evidence:state.evidence,error:state.error,lastChecked:state.lastChecked,lastSuccessfulCheck:state.lastSuccessfulCheck,
  checks:state.checks,reload};
}
