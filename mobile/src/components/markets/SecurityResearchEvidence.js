import React from "react";
import {StyleSheet,Text,View} from "react-native";
import {screeningRows} from "../../features/fundamentals/api/securityResearchPresentation";

export default function SecurityResearchEvidence({screening}) {
  if (!screening) return null;
  return <View style={styles.panel}>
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
  </View>;
}
const styles=StyleSheet.create({
  panel:{gap:4,marginVertical:8},source:{color:"#67e8f9",fontSize:12,fontWeight:"800",marginBottom:4},
  line:{flexDirection:"row",justifyContent:"space-between",alignItems:"center",gap:12,borderBottomWidth:1,borderBottomColor:"#243047",paddingVertical:10},
  label:{color:"#94a3b8",flex:1},value:{color:"#f8fafc",fontWeight:"800",textAlign:"right",flexShrink:1},
  note:{color:"#94a3b8",fontSize:12,lineHeight:18,marginTop:5}
});
