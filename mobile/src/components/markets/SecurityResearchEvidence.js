import React from "react";
import {StyleSheet,Text,View} from "react-native";
import {screeningRows,screeningMetric} from "../../features/fundamentals/api/securityResearchPresentation";

export default function SecurityResearchEvidence({screening,privateResearch}) {
  const privateRow=privateResearch?.scope==="PRIVATE_POC"&&privateResearch.ratingEligible===false&&
    privateResearch.valuationEligible===false&&privateResearch.approvedFiling===false?privateResearch:null;
  if (!screening&&!privateRow) return null;
  return <>
    {screening?<View style={styles.panel}>
    <Text style={styles.source}>
      {screening.source === "AIB-AXYS" ? "AIB-AXYS broker research" : "NSE board screening"}
      {screening.sourceNoteDate ? ` • Source note ${screening.sourceNoteDate}` : ""}
    </Text>
    {screeningRows(screening).map(([label,value]) =>
      <View key={label} style={styles.line}>
        <Text style={styles.label}>{label}</Text><Text style={styles.value}>{value}</Text>
      </View>)}
    <Text style={styles.note}>
      {screening.inputDateStatus === "DATED" ? `Financial input date: ${screening.metricsAsOf}. Reporting period not verified.` : "Financial input dates or reporting period not verified."}
      {" "}Screening ratios reflect the board's snapshot; Coach G recomputes eligible ratios using its verified NSE quote. This is not an approved filing or a Coach G rating.
    </Text>
  </View>:null}
  {privateRow?<View style={styles.privatePanel}>
    <Text style={styles.privateTitle}>PRIVATE POC • AIB-AXYS report</Text>
    <Text style={styles.note}>Report date {privateRow.sourceNoteDate} • Trailing reported figures; financial period unverified.</Text>
    <Text style={styles.note}>Reported AXYS price: KES {screeningMetric(privateRow.reportPrice)} (not verified NSE EOD)</Text>
    {screeningRows(privateRow).map(([label,value])=><View key={label} style={styles.line}><Text style={styles.label}>{label}</Text><Text style={styles.value}>{value}</Text></View>)}
    {privateRow.flags?.length?<Text style={styles.note}>Review flags: {privateRow.flags.join(", ")}</Text>:null}
    <Text style={styles.note}>{process.env.EXPO_PUBLIC_AXYS_PRIVATE_SCREENING==="true"?"Ratios as reported. Private POC Coach G may use trailing metrics only for hypothetical screening when approved issuer evidence is absent and verified NSE prices and research gates pass. Not an approved annual filing or canonical valuation price.":"Ratios as reported. Private research only; not an approved annual filing, canonical valuation price, Coach G rating input or opportunity basket candidate."}</Text>
  </View>:null}
  </>;
}
const styles=StyleSheet.create({
  privatePanel:{gap:4,marginVertical:12,padding:12,borderWidth:1,borderRadius:12,borderColor:"#92652e",backgroundColor:"#2b2216"},privateTitle:{color:"#fcd34d",fontWeight:"800",fontSize:12},
  panel:{gap:4,marginVertical:8},source:{color:"#67e8f9",fontSize:12,fontWeight:"800",marginBottom:4},
  line:{flexDirection:"row",justifyContent:"space-between",alignItems:"center",gap:12,borderBottomWidth:1,borderBottomColor:"#243047",paddingVertical:10},
  label:{color:"#94a3b8",flex:1},value:{color:"#f8fafc",fontWeight:"800",textAlign:"right",flexShrink:1},
  note:{color:"#94a3b8",fontSize:12,lineHeight:18,marginTop:5}
});
