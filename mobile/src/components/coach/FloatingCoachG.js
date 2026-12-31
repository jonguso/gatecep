import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import * as Speech from "expo-speech";
import { useGlobalSearchParams, usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useMarketProductContext } from "../../features/auth/hooks/useMarketProductContext";
import { subscribeMarketContext, marketTradeParams } from "../../features/auth/marketProductContext";
import { loadMarketPracticeContext } from "../../features/investor/marketPracticeContext";
import { practiceMarketAnswer } from "../../features/coach/practiceMarketCoach";
import { clearRealGrant } from "../../features/auth/realGrantSession.uat01j3";
import { selectProductMode } from "../../features/auth/realProductModeSession.uat01k1";
import { useAuth } from "../../features/auth/hooks/useAuth";
import { subscribePracticeSelection } from "../../features/auth/realProductModeSession.uat01k1";
import { askFloatingCoachG, transcribeFloatingCoachG } from "../../features/coach/api/floatingCoachApi";
import { parseSecurityDecisionQuestion } from "../../features/coach/coachSecurityDecisionService";
import { parsePortfolioOpportunityQuestion } from "../../features/coach/coachPortfolioOpportunityService";
import { loadCoachSecurityDecision, loadCoachPortfolioOpportunity } from "../../features/coach/coachSecurityDecisionRuntime";
import { requireRealAdvisoryContext } from "../../services/trade/brokerActionPlanStore";
import { readRealGrant, getRealGrantExpiry } from "../../features/auth/realGrantSession.uat01j3";
import { loadCanonicalNseQuotes } from "../../services/markets/canonicalNseQuoteService";
import {
  subscribeDecisionConversation, getDecisionConversationSession,
  submitDecisionConversationAnswer, requestDecisionConversationSummary,
  correctDecisionConversationSummary, confirmDecisionConversationSummary,
  completeDecisionRecommendation, buildDecisionRecommendationRequest,
  clearDecisionConversation
} from "../../features/trading/coachGDecisionConversationSession";

import { subscribeFloatingCoachGOpen } from "../../features/trading/floatingCoachGActivationService";
import { WEB_SHELL_MIN_WIDTH, shouldHideFloatingCoachG } from "../web/WebTopNavigation";
const MAX_RECORDING_SECONDS = 45;

export default function FloatingCoachG() {
  const context = useMarketProductContext();
  return <ScopedFloatingCoachG key={context.key} context={context}/>;
}
function ScopedFloatingCoachG({context}) {
  const real = context.scope === "REAL";
  const practice = context.scope === "PRACTICE";
  const unlocked = real || practice;
  const pathname = usePathname();
  const router = useRouter();
  const params = useGlobalSearchParams();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { user, loading: authLoading, accessToken } = useAuth();
  const wideWeb = Platform.OS === "web" && width >= WEB_SHELL_MIN_WIDTH;
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [open, setOpen] = useState(false);
  // PC-030M20AU4B runtime-state-aware activation
  React.useEffect(() => {
    return subscribeFloatingCoachGOpen((request) => {
      if (request?.question) {
        // A new question from Security Analysis must not inherit an older answer.
        requestEpoch.current += 1;
        securityAdmission.current = null;
        securityRequest.current = false;
        Speech.stop();
        setSpeaking(false);
        setAsking(false);
        setAnswer(null);
        setQuestion(request.question);
      }
      setOpen(true);
    });
  }, []);

  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState(null);
  // Disclosure is tied to the answer object, never carried to another question.
  const [expandedAnswer,setExpandedAnswer]=useState(null);
  const conciseDecision=answer?.kind==="REAL_SECURITY_DECISION" && typeof answer.decisionSummary==="string" && answer.decisionSummary.length>0;
  const showDecisionDetails=expandedAnswer===answer;
  const decisionText=(result)=>result.recommendation+". "+(result.brokerResearch?.method==="PRIVATE_AXYS_EARNINGS_YIELD_SCREEN"?"PRIVATE POC; hypothetical screen, limited research confidence; not an approved filing. ":result.brokerResearch?"Limited research confidence; not an approved filing. ":"")+(result.decisionSummary||result.answer);
  useEffect(()=>{setExpandedAnswer(null);},[answer]);
  const [asking, setAsking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [decisionSession, setDecisionSession] = useState(() => real ? getDecisionConversationSession() : null); // PC-030M20AT decision session
  const [decisionInput, setDecisionInput] = useState("");
  const identityRef = useRef(accessToken);
  const requestEpoch = useRef(0);
  const securityAdmission = useRef(null);
  const securityRequest = useRef(false);
  // A new security result must not survive a REAL-grant expiry or replacement.
  useEffect(() => {
    if(!["REAL_SECURITY_DECISION","REAL_OPPORTUNITY_BASKET"].includes(answer?.kind))return undefined;
    const admission=securityAdmission.current;
    const revoke=()=>{
      if(securityAdmission.current!==admission)return;
      if(!admission||identityRef.current!==admission.token||readRealGrant(admission.token)!==admission.grant||
          getRealGrantExpiry(admission.token)<=Date.now())clearRealCoachView();
    };
    revoke();
    const timer=setInterval(revoke,500);
    const expiry=setTimeout(revoke, admission&&identityRef.current===admission.token?Math.max(0,(getRealGrantExpiry(admission.token)??0)-Date.now()):0);
    return ()=>{clearInterval(timer);clearTimeout(expiry);};
  },[answer]);
  function clearRealCoachView() {
    requestEpoch.current += 1;
    securityAdmission.current=null; securityRequest.current=false;
    Speech.stop();
    setSpeaking(false);
    setAsking(false);
    setAnswer(null);
    setQuestion("");
    setDecisionInput("");
    clearDecisionConversation();
    setOpen(false);
  }
  useEffect(() => {
    const revoke = () => {
      requestEpoch.current += 1;
      clearDecisionConversation();
      Speech.stop();
    };
    const unsubscribe = subscribeMarketContext(revoke);
    return () => {
      unsubscribe(); requestEpoch.current += 1; Speech.stop();
      try { if (recorder.isRecording) Promise.resolve(recorder.stop()).catch(()=>{}); } catch {}
    };
  }, []);
  useEffect(() => subscribePracticeSelection(clearRealCoachView), []);
  useEffect(() => {
    if (identityRef.current !== accessToken) {
      identityRef.current = accessToken;
      clearRealCoachView();
    }
  }, [accessToken]);
  const symbol = String(params?.symbol || (pathname.startsWith("/security/") ? pathname.split("/").pop() : "")).trim().toUpperCase();
  /*
   * PC-031M4R5C1
   *
   * Coach G belongs to the shared application top-right chrome
   * on every authenticated route where it is visible.
   *
   * HIDDEN_PATHS remains the visibility authority. This changes
   * position only; Coach G behavior and screen context are intact.
   */
  const useTopChrome = true;
  const prompts = useMemo(() => [
    ...(symbol ? [`Explain ${symbol}`] : []),
    "Analyze my portfolio risk",
    practice ? "How much virtual cash do I have?" : "How much broker cash do I have?",
    "What should I focus on next?",
    ...(real ? ["Find investment opportunities"] : [])
  ], [symbol, practice, real]);

  useEffect(() => {
    if (!recording) return undefined;
    const timer = setInterval(() => setRecordingSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    if (recording && recordingSeconds >= MAX_RECORDING_SECONDS) stopRecordingAndTranscribe();
  }, [recording, recordingSeconds]);

  useEffect(() => subscribeDecisionConversation((session) => {
    if (!real || !context.isCurrent()) return;
    setDecisionSession(session);
    if (session) setOpen(true);
  }), []);

  async function sendDecisionAnswer() {
    if (!real || !context.isCurrent()) return;
    const text=String(decisionInput||"").trim(); if(!text)return;
    submitDecisionConversationAnswer(text); setDecisionInput("");
  }
  async function confirmAndRecommend() {
    if (!real || !context.isCurrent()) return;
    const session=confirmDecisionConversationSummary(); if(!session)return;
    const epoch=requestEpoch.current;
    const isCurrent=()=>context.isCurrent()&&requestEpoch.current===epoch&&getDecisionConversationSession()===session;
    try {
      setAsking(true);
      const request=buildDecisionRecommendationRequest(session);
      const screenContext={...await buildScreenContext(),decisionContext:request.decisionContext};
      if(!isCurrent())return;
      const result=await askFloatingCoachG({accessToken,question:request.question,screenContext});
      if(!isCurrent())return;
      completeDecisionRecommendation(result);
      if(autoSpeak) speakAnswer(result?.answer);
    } catch(error) {
      if(isCurrent())completeDecisionRecommendation({answer:error?.message||"Coach G could not complete the recommendation.",confidence:null,evidence:[]});
    } finally { if(requestEpoch.current===epoch)setAsking(false); }
  }
  const reviewedRecoveryDiscussion =
    decisionSession?.scenario?.recommendationContext?.type ===
      "REVIEWED_DIVERSIFIED_RECOVERY_ALLOCATION" &&
    decisionSession?.scenario?.recommendationContext?.discussionOnly === true &&
    decisionSession?.scenario?.recommendationContext?.preserveReviewedBasket === true;

  const goalRecoveryDiscussion = decisionSession?.scenario?.decisionPriority === "GOAL_RECOVERY" ||
    ["MONTHLY","TIMELINE","BALANCED"].includes(decisionSession?.scenario?.recommendationContext?.recoveryOption);

  function finishReviewedRecoveryDiscussion() {
    clearDecisionConversation();
    setDecisionInput("");
    setOpen(false);
  }

  function continueDecisionSimulation() {
    if (!real || !context.isCurrent()) return;
    if (goalRecoveryDiscussion) { finishReviewedRecoveryDiscussion(); return; }
    const x=decisionSession?.scenario||{};
    const p={productScope:"REAL",mode:"AVERAGE_COST",side:String(x.action||"BUY").toUpperCase(),decisionLab:"1",decisionSource:x.source||"DIRECT"};
    if(x.security)p.symbol=String(x.security).toUpperCase();
    if(x.amount)p.decisionAmount=String(x.amount);
    if(x.investorReason)p.decisionReason=x.investorReason;
    if(x.decisionPriority)p.decisionPriority=x.decisionPriority;
    setOpen(false); router.push({pathname:"/trade",params:p});
  }

  if (authLoading || !user || shouldHideFloatingCoachG(pathname)) return null;

  async function buildScreenContext() {
    let quote = null;
    if (symbol) {
      const snapshot = await loadCanonicalNseQuotes().catch(() => null);
      const found = snapshot?.quotes?.find((item) => String(item.symbol).toUpperCase() === symbol);
      quote = found ? { price: found.price, changePct: found.changePct, quotedAt: found.quotedAt, provider: snapshot?.source } : null;
    }
    return { pathname, symbol: symbol || null, quote };
  }

  function speakAnswer(text) {
    if (!unlocked || !context.isCurrent()) return;
    const spokenText = String(text || "").trim();
    if (!spokenText) return;
    Speech.stop();
    setSpeaking(true);
    Speech.speak(spokenText, { language: "en-KE", rate: 0.92, onDone: () => setSpeaking(false), onStopped: () => setSpeaking(false), onError: () => setSpeaking(false) });
  }

  async function ask(promptText = question) {
    if (!unlocked || !context.isCurrent()) return;
    const finalQuestion = String(promptText || "").trim();
    if (!finalQuestion) { setAnswer({ answer: "Ask or speak a question first.", confidence: null, evidence: [] }); return; }
    const epoch=++requestEpoch.current;
    const intent=parseSecurityDecisionQuestion(finalQuestion);
    const basketIntent=real?parsePortfolioOpportunityQuestion(finalQuestion):null;
    securityRequest.current=Boolean(intent||basketIntent);
    securityAdmission.current=null;
    try {
      setAsking(true);
      setAnswer(null);
      if (practice) {
        const portfolio = await loadMarketPracticeContext(context.isCurrent);
        if (!context.isCurrent() || requestEpoch.current !== epoch) return;
        const result = practiceMarketAnswer({question: finalQuestion, intent, portfolio});
        setAnswer(result);
        if (autoSpeak) speakAnswer(result.answer);
        return;
      }
      if (!real || !context.isCurrent()) return;
      if(intent){
        const {result,admission}=await loadCoachSecurityDecision({intent,accessToken});
        await requireRealAdvisoryContext(admission);
        if(!context.isCurrent()||requestEpoch.current!==epoch)return;
        securityAdmission.current=admission;
        setAnswer(result);
        if(autoSpeak)speakAnswer(decisionText(result));
        return;
      }
      if(basketIntent){
        const {result,admission}=await loadCoachPortfolioOpportunity({intent:basketIntent,accessToken,
          isCurrent:()=>context.isCurrent()&&requestEpoch.current===epoch});
        await requireRealAdvisoryContext(admission);
        if(!context.isCurrent()||requestEpoch.current!==epoch)return;
        securityAdmission.current=admission;
        setAnswer(result);
        if(autoSpeak)speakAnswer(result.answer);
        return;
      }
      const screenContext=await buildScreenContext();
      if(!context.isCurrent()||requestEpoch.current!==epoch)return;
      const result = await askFloatingCoachG({ accessToken, question: finalQuestion, screenContext });
      if(!context.isCurrent()||requestEpoch.current!==epoch)return;
      setAnswer(result);
      if (autoSpeak) speakAnswer(result?.answer);
    } catch (error) {
      if(context.isCurrent()&&requestEpoch.current===epoch)setAnswer({ answer: basketIntent?"Opportunity review unavailable or REAL session changed. Please reauthenticate if needed and ask again.":error?.message || "Coach G is temporarily unavailable.", confidence: null, evidence: [] });
    } finally {
      if(requestEpoch.current===epoch)setAsking(false);
    }
  }

  async function startRecording() {
    if (!unlocked || !context.isCurrent()) return;
    try {
      setAnswer(null);
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) throw new Error("Microphone permission is required to speak to Coach G.");
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!context.isCurrent()) return;
      recorder.record();
      setRecordingSeconds(0);
      setRecording(true);
    } catch (error) {
      setAnswer({ answer: error?.message || "Coach G could not start recording.", confidence: null, evidence: [] });
    }
  }

  async function stopRecordingAndTranscribe() {
    if (!unlocked || !context.isCurrent() || !recording || transcribing) return;
    const epoch=requestEpoch.current;
    try {
      setRecording(false);
      setTranscribing(true);
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (!context.isCurrent()) return;
      const result = await transcribeFloatingCoachG({ accessToken, uri: recorder.uri, mimeType: Platform.OS === "web" ? "audio/webm" : "audio/m4a" });
      if(!context.isCurrent()||requestEpoch.current!==epoch)return;
      setQuestion(result.transcript);
      await ask(result.transcript);
    } catch (error) {
      if(context.isCurrent()&&requestEpoch.current===epoch)setAnswer({ answer: error?.message || "Coach G could not understand that recording.", confidence: null, evidence: [] });
    } finally {
      setTranscribing(false);
      setRecordingSeconds(0);
    }
  }

  async function openSecurityDecisionAnalysis(path) {
    const admission=securityAdmission.current, epoch=requestEpoch.current;
    if(!admission)return;
    try {
      await requireRealAdvisoryContext(admission);
      if(!context.isCurrent()||requestEpoch.current!==epoch||securityAdmission.current!==admission)return;
      closeCoach();
      router.push(path);
    } catch {if(requestEpoch.current===epoch)clearRealCoachView();}
  }

  function closeCoach() {
    if(securityRequest.current){
      requestEpoch.current+=1;
      securityRequest.current=false;
      securityAdmission.current=null;
      setAnswer(null);
      setAsking(false);
    }
    Speech.stop();
    setSpeaking(false);
    setOpen(false);
  }

  return <View pointerEvents="box-none" style={styles.layer}>
    <Modal visible={open} transparent animationType="fade" onRequestClose={closeCoach}>
      <View style={styles.overlay}>
        <Pressable style={styles.dismiss} onPress={closeCoach} />
        <View style={styles.panel}>
          <View style={styles.header}><View><Text style={styles.title}>Coach G</Text><Text style={styles.subtitle}>{symbol ? `${symbol} · Context-aware guidance` : "Your investing companion"}</Text></View><Pressable accessibilityLabel="Close Coach G" onPress={closeCoach}><Text style={styles.close}>✕</Text></Pressable></View>
          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            <Text style={styles.policy}>{real ? "Uses authenticated REAL broker evidence. Practice activity stays separate. Voice recordings are not retained." : practice ? "PRACTICE • Virtual GDB holdings and cash only. No REAL portfolio or Investor DNA." : "REAL access locked. Reauthenticate or explicitly return to Practice."}</Text>
            {!unlocked ? <View style={styles.actions}><Pressable style={styles.ask} onPress={()=>{closeCoach();router.push("/real-password-reauth");}}><Text style={styles.askText}>Reauthenticate REAL</Text></Pressable><Pressable style={styles.altButton} onPress={()=>{closeCoach();clearRealGrant();selectProductMode("PRACTICE");router.replace("/(tabs)/dashboard");}}><Text style={styles.altText}>Return to Practice</Text></Pressable></View> : real && decisionSession ? <View style={styles.decisionBox}>
              <View style={styles.phaseRow}>{["DISCOVERY","SUMMARY","RECOMMENDATION"].map(x=><Text key={x} style={[styles.phase, (decisionSession.phase===x || (x==="RECOMMENDATION"&&decisionSession.phase==="RECOMMENDATION_READY"))&&styles.phaseOn]}>{x}</Text>)}</View>
              {(decisionSession.turns||[]).map(t=><View key={t.id} style={[styles.turn,t.role==="INVESTOR"?styles.turnInvestor:styles.turnCoach]}><Text style={styles.turnRole}>{t.role==="INVESTOR"?"YOU":"COACH G"}</Text><Text style={styles.turnText}>{t.text}</Text></View>)}
              {decisionSession.phase==="DISCOVERY"?<><TextInput value={decisionInput} onChangeText={setDecisionInput} multiline placeholder="Reply to Coach G…" placeholderTextColor="#64748b" style={styles.input}/><View style={styles.actions}><Pressable style={styles.ask} onPress={sendDecisionAnswer}><Text style={styles.askText}>Send reply</Text></Pressable><Pressable style={styles.altButton} onPress={requestDecisionConversationSummary}><Text style={styles.altText}>Summarize now</Text></Pressable></View></>:null}
              {decisionSession.phase==="SUMMARY"?<><TextInput value={decisionInput} onChangeText={setDecisionInput} multiline placeholder="Correction or missing context…" placeholderTextColor="#64748b" style={styles.input}/><View style={styles.actions}><Pressable style={styles.ask} disabled={asking} onPress={confirmAndRecommend}>{asking?<ActivityIndicator color="white"/>:<Text style={styles.askText}>Yes — recommend</Text>}</Pressable><Pressable style={styles.altButton} onPress={()=>{const t=String(decisionInput||"").trim();if(t){correctDecisionConversationSummary(t);setDecisionInput("");}}}><Text style={styles.altText}>Correct summary</Text></Pressable></View></>:null}
              {decisionSession.phase==="RECOMMENDATION_READY"&&asking?<Text style={styles.voiceStatus}>Coach G is evaluating the confirmed scenario…</Text>:null}
              {decisionSession.phase==="RECOMMENDATION"?<><View style={styles.answerCard}><Text style={styles.answer}>{decisionSession.recommendation?.answer}</Text><Text style={styles.disclaimer}>Recommendation follows confirmed discovery. Educational guidance—not an order. The decision remains yours.</Text></View>{reviewedRecoveryDiscussion?<Pressable style={styles.ask} onPress={finishReviewedRecoveryDiscussion}><Text style={styles.askText}>Done - Return to Reviewed Allocation</Text></Pressable>:<Pressable style={styles.ask} onPress={continueDecisionSimulation}><Text style={styles.askText}>{goalRecoveryDiscussion ? "Done - Return to Goal Recovery" : "Continue to Simulation"}</Text></Pressable>}</>:null}
              <Pressable style={styles.endDecision} onPress={()=>{clearDecisionConversation();setDecisionInput("");}}><Text style={styles.endDecisionText}>End decision conversation</Text></Pressable>
            </View> : <><View style={styles.promptWrap}>{prompts.map((item) => <Pressable key={item} style={styles.prompt} onPress={() => { setQuestion(item); ask(item); }}><Text style={styles.promptText}>{item}</Text></Pressable>)}</View>
            <TextInput value={question} onChangeText={setQuestion} maxLength={500} multiline placeholder="Ask or speak to Coach G…" placeholderTextColor="#64748b" style={styles.input} />
            <View style={styles.actions}>
              <Pressable disabled={asking || transcribing} style={[styles.ask, (asking || transcribing) && styles.disabled]} onPress={() => ask()}>{asking ? <ActivityIndicator color="white" /> : <Text style={styles.askText}>Ask</Text>}</Pressable>
              <Pressable accessibilityLabel={recording ? "Stop recording" : "Speak to Coach G"} disabled={asking || transcribing} style={[styles.mic, recording && styles.micRecording, (asking || transcribing) && styles.disabled]} onPress={recording ? stopRecordingAndTranscribe : startRecording}><Text style={styles.micText}>{transcribing ? "…" : recording ? "■" : "🎙"}</Text></Pressable>
            </View>
            {recording ? <Text style={styles.voiceStatus}>Listening… {recordingSeconds}s / {MAX_RECORDING_SECONDS}s · Tap stop when finished</Text> : null}
            {transcribing ? <Text style={styles.voiceStatus}>Transcribing securely…</Text> : null}
            <Pressable style={styles.voicePreference} onPress={() => { if (autoSpeak) Speech.stop(); setAutoSpeak((value) => !value); }}><Text style={styles.voicePreferenceText}>{autoSpeak ? "🔊 Spoken replies on" : "🔇 Spoken replies off"}</Text></Pressable>
            {answer ? <View style={styles.answerCard}>
              <View style={styles.meta}>{answer?.recommendation ? <Text style={styles.chip}>{answer.recommendation}</Text> : null}{answer.kind==="REAL_SECURITY_DECISION" ? (Number.isFinite(answer.researchConfidence)?<Text style={styles.chip}>{answer.researchConfidence}% research confidence</Text>:<Text style={styles.chip}>{answer.researchConfidenceLevel==="LIMITED"?"Limited research confidence":"Confidence unavailable"}</Text>) : (answer.confidence!==null&&answer.confidence!==undefined&&Number.isFinite(Number(answer.confidence))?<Text style={styles.chip}>{answer.confidence}% confidence</Text>:null)}</View>
              {answer.kind==="REAL_SECURITY_DECISION"&&answer.marketRating?<Text style={styles.evidence}>{answer.brokerResearch?.method==="PRIVATE_AXYS_EARNINGS_YIELD_SCREEN"?"PRIVATE POC · Market screen: ":answer.brokerResearch?"Market screen: ":"Market rating: "}{answer.marketRating}</Text>:null}
              <Text style={styles.answer}>{conciseDecision ? answer.decisionSummary : answer.answer}</Text>
              {conciseDecision && answer.brokerResearch ? <Text style={styles.evidence}>{answer.brokerResearch.method==="PRIVATE_AXYS_EARNINGS_YIELD_SCREEN"?"PRIVATE POC — hypothetical AXYS screen; no trade instruction. ":""}AIB-AXYS research; reporting period unverified. Not an approved filing.</Text> : null}
              {conciseDecision ? <Pressable style={styles.speechActions} accessibilityRole="button" accessibilityState={{expanded:showDecisionDetails}} onPress={()=>setExpandedAnswer(showDecisionDetails?null:answer)}>
                <Text style={styles.replay}>{showDecisionDetails ? "Hide decision details" : "View decision details"}</Text>
              </Pressable> : null}
              {conciseDecision && showDecisionDetails ? <Text style={styles.answer}>{answer.answer}</Text> : null}
              {answer.kind==="REAL_SECURITY_DECISION"&&answer.symbol?<View style={styles.actions}>
                <Pressable style={styles.altButton} onPress={()=>openSecurityDecisionAnalysis(`/security/${answer.symbol}`)}><Text style={styles.altText}>Security analysis</Text></Pressable>
                <Pressable style={styles.altButton} onPress={()=>openSecurityDecisionAnalysis("/portfolio-risk")}><Text style={styles.altText}>Portfolio risk</Text></Pressable>
              </View>:null}
              {real && answer.kind==="REAL_OPPORTUNITY_BASKET" ? <>
                {answer.strategy?<Text style={styles.evidence}>{answer.strategy} preference · {answer.riskProfile} risk profile</Text>:null}
                {(answer.purchases||[]).map(row=><View key={"buy-"+row.symbol} style={styles.turn}>
                  <Text style={styles.promptText}>{row.symbol} · {row.sector} · {row.quantity} shares</Text>
                  <Text style={styles.evidence}>{row.basis==="PRIVATE_AXYS_SCREEN"?"PRIVATE POC · Market screen":row.basis==="AIB-AXYS_SCREEN"?"Market screen":"Market rating"}: {row.rating} · {row.confidenceLabel}</Text>
                  <Text style={styles.answer}>Estimated cost KES {row.estimatedCost.toFixed(2)} · charges KES {row.estimatedCharges.toFixed(2)}</Text>
                  <Text style={styles.evidence}>Security {row.currentWeight.toFixed(2)}% → {row.projectedWeight.toFixed(2)}% · sector {row.currentSectorWeight.toFixed(2)}% → {row.projectedSectorWeight.toFixed(2)}%</Text>
                  <Pressable style={styles.altButton} onPress={()=>openSecurityDecisionAnalysis("/security/"+row.symbol)}><Text style={styles.altText}>Security analysis</Text></Pressable>
                </View>)}
                {(answer.holdingReviews||[]).length?<Text style={styles.promptText}>Existing holdings to review</Text>:null}
                {(answer.holdingReviews||[]).map(row=><View key={"existing-"+row.symbol} style={styles.turn}>
                  <Text style={styles.promptText}>{row.symbol} · {row.review}</Text>
                  <Text style={styles.evidence}>{row.basis==="PRIVATE_AXYS_SCREEN"?"PRIVATE POC · Market screen":"Market"}: {row.rating} · {row.confidenceLabel} · holding {row.currentWeight.toFixed(2)}% · sector {row.currentSectorWeight.toFixed(2)}%</Text>
                  <Pressable style={styles.altButton} onPress={()=>openSecurityDecisionAnalysis("/security/"+row.symbol)}><Text style={styles.altText}>Security analysis</Text></Pressable>
                </View>)}
                <Pressable style={styles.altButton} onPress={()=>openSecurityDecisionAnalysis("/portfolio-risk")}><Text style={styles.altText}>Portfolio risk</Text></Pressable>
              </>:null}
              {practice && answer.kind==="PRACTICE_MARKET_GUIDANCE" ? <View style={styles.actions}>
                {answer.symbol && ["BUY","SELL"].includes(answer.action) ? <Pressable style={styles.altButton} onPress={()=>{
                  if (!context.isCurrent()) return;
                  const p=marketTradeParams("PRACTICE",answer.symbol,answer.action);
                  if(answer.budget) p.decisionAmount=String(answer.budget);
                  closeCoach();router.push({pathname:"/trade",params:p});
                }}><Text style={styles.altText}>Review Practice trade</Text></Pressable> : null}
                <Pressable style={styles.altButton} onPress={()=>{if(context.isCurrent()){closeCoach();router.push("/(tabs)/coach");}}}><Text style={styles.altText}>Practice Coach</Text></Pressable>
              </View> : null}
              <View style={styles.speechActions}><Pressable onPress={() => speaking ? (Speech.stop(), setSpeaking(false)) : speakAnswer(answer.kind==="REAL_SECURITY_DECISION" && !showDecisionDetails ? decisionText(answer) : answer.answer)}><Text style={styles.replay}>{speaking ? "■ Stop voice" : "▶ Read aloud"}</Text></Pressable></View>
              {(!conciseDecision || showDecisionDetails) && (answer.evidence || []).map((item) => <Text key={item} style={styles.evidence}>• {item}</Text>)}
              <Text style={styles.disclaimer}>Educational guidance—not an order. Coach G cannot modify holdings, cash, goals, or Investor DNA.</Text>
            </View> : null}
            </>}
          </ScrollView>
        </View>
      </View>
    </Modal>
    {!wideWeb ? <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open Coach G"
      onPress={() => setOpen(true)}
      style={({ pressed }) => [
        styles.floating,
        useTopChrome && styles.tabChromeFloating,
        {
          top: Math.max(insets.top, 8) + 8,
          right: 14,
          left: "auto",
          bottom: "auto"
        },
        pressed && styles.pressed
      ]}
    >
      <Text style={styles.g}>G</Text>
    </Pressable> : null}
  </View>;
}

const styles = StyleSheet.create({
  decisionBox:{marginTop:8,gap:8}, phaseRow:{flexDirection:"row",gap:6,marginBottom:2}, phase:{color:"#64748b",borderColor:"#334155",borderWidth:1,borderRadius:999,paddingHorizontal:8,paddingVertical:4,fontSize:9,fontWeight:"900"}, phaseOn:{color:"#67e8f9",borderColor:"#22d3ee",backgroundColor:"#083344"}, turn:{maxWidth:"94%",borderRadius:14,padding:11,borderWidth:1}, turnCoach:{alignSelf:"flex-start",backgroundColor:"#10243e",borderColor:"#155e75"}, turnInvestor:{alignSelf:"flex-end",backgroundColor:"#312e81",borderColor:"#6366f1"}, turnRole:{color:"#94a3b8",fontSize:9,fontWeight:"900",marginBottom:4}, turnText:{color:"white",lineHeight:20}, altButton:{flex:1,borderColor:"#67e8f9",borderWidth:1,padding:13,borderRadius:14,alignItems:"center"}, altText:{color:"#67e8f9",fontWeight:"900"}, endDecision:{alignSelf:"center",marginTop:8,padding:8}, endDecisionText:{color:"#94a3b8",fontSize:11,fontWeight:"800"},
  layer: { ...StyleSheet.absoluteFillObject, zIndex: 999 }, floating: { position: "absolute", left: 14, width: 54, height: 54, borderRadius: 27, backgroundColor: "#22d3ee", borderWidth: 2, borderColor: "#a5f3fc", alignItems: "center", justifyContent: "center", shadowColor: "#22d3ee", shadowOpacity: 0.42, shadowRadius: 12, elevation: 9 }, tabChromeFloating: { width: 40, height: 40, borderRadius: 20, shadowOpacity: 0.28, shadowRadius: 8 }, pressed: { transform: [{ scale: 0.96 }], backgroundColor: "#06b6d4" }, g: { color: "#020617", fontSize: 25, fontWeight: "900" }, overlay: { flex: 1, backgroundColor: "rgba(2,6,23,.75)", justifyContent: "flex-end", padding: 14 }, dismiss: { flex: 1 }, panel: { maxHeight: "82%", backgroundColor: "#0f172a", borderColor: "#22d3ee", borderWidth: 1, borderRadius: 24, padding: 17, marginBottom: 12 }, header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }, title: { color: "white", fontSize: 23, fontWeight: "900" }, subtitle: { color: "#67e8f9", marginTop: 3 }, close: { color: "white", fontSize: 22, fontWeight: "900", padding: 8 }, scroll: { flexGrow: 0 }, policy: { color: "#a7f3d0", backgroundColor: "#052e2b", borderRadius: 12, padding: 11, lineHeight: 18, fontSize: 12 }, promptWrap: { marginTop: 8 }, prompt: { backgroundColor: "#020617", borderColor: "#334155", borderWidth: 1, borderRadius: 13, padding: 12, marginTop: 8 }, promptText: { color: "#cbd5e1", fontWeight: "800" }, input: { minHeight: 70, marginTop: 12, borderRadius: 14, borderWidth: 1, borderColor: "#334155", backgroundColor: "#020617", color: "white", padding: 13, textAlignVertical: "top" }, actions: { flexDirection: "row", gap: 9, marginTop: 10 }, ask: { flex: 1, backgroundColor: "#0891b2", padding: 14, borderRadius: 14, alignItems: "center" }, mic: { width: 54, backgroundColor: "#1e293b", borderColor: "#22d3ee", borderWidth: 1, borderRadius: 14, alignItems: "center", justifyContent: "center" }, micRecording: { backgroundColor: "#991b1b", borderColor: "#fca5a5" }, disabled: { opacity: 0.65 }, askText: { color: "white", fontWeight: "900" }, micText: { color: "white", fontSize: 20, fontWeight: "900" }, voiceStatus: { color: "#fca5a5", textAlign: "center", marginTop: 8, fontSize: 12, fontWeight: "800" }, voicePreference: { alignSelf: "flex-start", marginTop: 9, paddingVertical: 5 }, voicePreferenceText: { color: "#94a3b8", fontSize: 12, fontWeight: "800" }, answerCard: { marginTop: 13, backgroundColor: "#082f49", borderColor: "#155e75", borderWidth: 1, borderRadius: 15, padding: 14 }, meta: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 8 }, chip: { color: "#67e8f9", backgroundColor: "#020617", borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5, fontSize: 11, fontWeight: "900" }, answer: { color: "white", lineHeight: 21 }, speechActions: { marginTop: 9 }, replay: { color: "#67e8f9", fontWeight: "900", fontSize: 12 }, evidence: { color: "#94a3b8", fontSize: 12, marginTop: 6 }, disclaimer: { color: "#fcd34d", fontSize: 11, lineHeight: 17, marginTop: 11 }
});
