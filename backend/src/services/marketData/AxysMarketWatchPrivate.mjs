// Private, offline parser for the AXYS Market Pulse layout observed on 29 Dec 2026.
// It does not fetch documents, publish data, authorize ratings, or write portfolios.
import { NSE_SECURITIES } from "../../data/nseSecurityMaster.js";
const bySymbol=new Map(NSE_SECURITIES.map(s=>[s.symbol,s]));
// Exact reviewed report-name aliases only. Do not fuzzy-match or create new securities.
const reportNames={
 "Eaagads Ltd":"EGAD","Kakuzi Plc":"KUKZ","Kapchorua Tea Kenya Plc":"KAPC","The Limuru Tea Co. Plc":"LIMT",
 "Sasini Plc":"SASN","Williamson Tea Kenya Plc":"WTK","Car & General (K) Ltd":"CGEN",
 "ABSA Bank Kenya Plc":"ABSA","BK Group Plc":"BKG","Diamond Trust Bank Kenya Ltd":"DTK",
 "Equity Group Holdings Plc":"EQT","HFCB Group Plc":"HFCB","I&M Group Plc":"IM","KCB Group Plc":"KCB",
 "NCBA Group Plc":"NCBA","Stanbic Holdings Plc":"SBIC","Standard Chartered Bank Kenya Ltd":"SCBK",
 "The Co-operative Bank of Kenya Ltd":"COOP","Family Bank Limited":"FMLY","Eveready East Africa Ltd":"EVRD",
 "Express Kenya Plc":"XPRS","Kenya Airways Ltd":"KQ","Longhorn Publishers Plc":"LKL","Nairobi Business Ventures Ltd":"NBV",
 "Nation Media Group Plc":"NMG","Sameer Africa Plc":"SMER","Standard Group Plc":"SGL","TPS Eastern Africa (Serena) Ltd":"TPS",
 "Uchumi Supermarket Plc":"UCHM","WPP Scangroup Plc":"SCAN","Crown Paints Kenya Plc":"CRWN","E.A Cables Ltd":"CABL",
 "E.A Portland Cement Co. Ltd":"PORT","KenGen Co. Plc":"KEGN","Kenya Power & Lighting Co Plc":"KPLC",
 "TotalEnergies Marketing Kenya Plc":"TOTL","Umeme Ltd":"UMME","Kenya Pipeline Company Plc":"KPC",
 "Britam Holdings Plc":"BRIT","CIC Insurance Group Ltd":"CIC","Jubilee Holdings Ltd":"JUB","Kenya Re- Insurance Corporation Ltd":"KNRE",
 "Liberty Kenya Holdings Ltd":"LBTY","Sanlam Allianz Holdings (Kenya) Plc":"SLAM","Centum Investment Co Plc":"CTUM",
 "Home Afrika Ltd":"HAFR","Kurwitu Ventures Ltd":"KURV","Olympia Capital Holdings Ltd":"OCH","Trans-Century Plc":"TCL",
 "Nairobi Securities Exchange Plc":"NSE","B.O.C Kenya Plc":"BOC","British American Tobacco Kenya Plc":"BAT",
 "Carbacid Investments Plc":"CARB","East African Breweries Plc":"EABL","Flame Tree Group Holdings Ltd":"FTGH",
 "Africa Mega Agricop Plc":"AMAC","Unga Group Ltd":"UNGA","Shri Krishana Overseas Plc":"SKL","Safaricom Plc":"SCOM"
};
const norm=s=>s.trim().replace(/\s+/g," ").toUpperCase();
const aliases=new Map();
for(const [name,symbol] of Object.entries(reportNames)){
 if(!bySymbol.has(symbol)||aliases.has(norm(name)))throw Error("MASTER_CROSSWALK_INVALID");
 aliases.set(norm(name),symbol);
}
const months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const sections=new Set(["AGRICULTURAL","AUTOMOBILES & ACCESSORIES","BANKING","COMMERCIAL AND SERVICES","CONSTRUCTION & ALLIED","ENERGY & PETROLEUM","INSURANCE","INVESTMENT","INVESTMENT SERVICES","MANUFACTURING & ALLIED","TELECOMMUNICATION"]);
function num(v,suffix=""){
 if(v===""||v==="-"||v==="–")return null;
 const negative=v.startsWith("(")&&v.endsWith(")");
 let s=negative?v.slice(1,-1):v;
 if(suffix){if(!s.endsWith(suffix))throw Error("INVALID_UNIT");s=s.slice(0,-suffix.length);}
 if(!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s)||negative&&s.startsWith("-"))throw Error("INVALID_NUMERIC_CELL");
 const x=Number(s.replace(/,/g,""))*(negative?-1:1);
 if(!Number.isFinite(x))throw Error("INVALID_NUMERIC_CELL");return x;
}
const slot=(l,a,b)=>l.slice(a,b).trim();
function headingDate(p){
 const m=/AXYS[ \t]+Market[ \t]+Pulse\s*[–—−-]\s*(\d{1,2})[ \t]*(?:st|nd|rd|th)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})/.exec(p);
 if(!m)throw Error("REPORT_DATE_MISSING");
 const s=m[3]+"-"+String(months.indexOf(m[2])+1).padStart(2,"0")+"-"+m[1].padStart(2,"0");
 if(!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)throw Error("REPORT_DATE_INVALID");return s;
}
function fieldFlags(m,p){
 const f=[];
 if(m.earningsPerShare!==null&&m.earningsPerShare<=0)f.push("NONPOSITIVE_EPS");
 if(m.bookValuePerShare!==null&&m.bookValuePerShare<=0)f.push("NONPOSITIVE_BOOK_VALUE");
 if(m.dividendPerShare===null)f.push("DPS_NOT_REPORTED");
 if(m.reportedPE!==null&&m.reportedPE>100)f.push("PE_ABOVE_EXISTING_SCREEN_LIMIT");
 if(m.reportedPB!==null&&m.reportedPB>50)f.push("PB_ABOVE_EXISTING_SCREEN_LIMIT");
 if(m.reportedDividendYield!==null&&m.reportedDividendYield>40)f.push("YIELD_ABOVE_EXISTING_SCREEN_LIMIT");
 // Rounded input figures are not exact. Flag only ratios incompatible with
 // the displayed two-decimal input +/- 0.005 and ratio +/- 0.05.
 for(const [field,den] of [["reportedPE",m.earningsPerShare],["reportedPB",m.bookValuePerShare]]){
   const x=m[field];if(x!==null&&den!==null&&den>0.005&&x>0&&(x+0.050001<(p-0.005)/(den+0.005)||x-0.050001>(p+0.005)/(den-0.005)))f.push(field.toUpperCase()+"_REVIEW");
 }
 if(m.dividendPerShare!==null&&m.reportedDividendYield!==null&&Math.abs(100*m.dividendPerShare/p-m.reportedDividendYield)>0.05+100*0.005/p+0.001)f.push("DIVIDEND_YIELD_REVIEW");
 return f;
}
export function parseAxysMarketWatchLayout(text,{sourceSha256,expectedReportDate}={}){
 if(typeof text!=="string"||text.length>1_000_000||!/^[0-9a-f]{64}$/.test(sourceSha256??""))throw Error("BOUNDED_DOCUMENT_EVIDENCE_REQUIRED");
 const pages=text.replace(/\r\n/g,"\n").split("\f").filter(s=>s.trim());
 const tables=pages.filter(p=>p.includes("Trailing")&&p.includes("Volumes Traded")&&p.includes("P/E Ratio")&&p.includes("Per Share"));
 if(pages.length!==3||tables.length!==1||tables[0]!==pages[2])throw Error("UNRECOGNIZED_AXYS_TABLE_LAYOUT");
 const reportDate=headingDate(pages[0]);
 if(expectedReportDate!==reportDate||pages.some(p=>headingDate(p)!==reportDate))throw Error("REPORT_DATE_MISMATCH");
 let section=null,started=false,ended=false;const rows=[],unknown=[],review=[],seen=new Set(),duplicate=new Set(),sectionSeen=new Set();
 for(const l of tables[0].split("\n")){
   if(/^Market Average\s/.test(l)){ended=true;break;}
   const name=slot(l,0,38);
   if(sections.has(name)&&l.includes("Volumes Traded")&&l.includes("P/E Ratio")){section=name;sectionSeen.add(section);started=true;continue;}
   if(!started||!section||!name||name==="Industry Median")continue;
   // Only table rows; any unrecognized non-empty label within a section requires review.
   let p,volume,m;
   try{
     p=num(slot(l,38,49));volume=num(slot(l,85,101));
     if(p===null||p<=0||volume===null||!Number.isSafeInteger(volume)||volume<0)throw Error("PRICE_OR_VOLUME_INVALID");
     m={earningsPerShare:num(slot(l,145,159)),bookValuePerShare:num(slot(l,101,118)),dividendPerShare:num(slot(l,159,173)),
       reportedPE:num(slot(l,173,191),"x"),reportedPB:num(slot(l,191,205),"x"),reportedDividendYield:num(slot(l,205,217),"%")};
     if(m.earningsPerShare===null||m.bookValuePerShare===null||m.dividendPerShare!==null&&m.dividendPerShare<0)throw Error("MISSING_OR_INVALID_FUNDAMENTAL");
   }catch(e){review.push({name,section,reason:e.message});continue;}
   const symbol=aliases.get(norm(name));
   if(!symbol){unknown.push({name,section});continue;}
   if(seen.has(symbol))duplicate.add(symbol);seen.add(symbol);
   const security=bySymbol.get(symbol);
   if(["ETF","REIT"].includes(security.sector)){review.push({name,section,reason:"NON_EQUITY"});continue;}
   rows.push({symbol,sourceName:name,sector:security.sector,reportSector:section,source:"AIB-AXYS",sourceNoteDate:reportDate,
     reportPrice:p,reportPriceKind:"AXYS_CURRENT_PRICE",reportVolume:volume,metrics:m,earningsBasis:"TRAILING_REPORTED",
     metricsAsOf:null,financialPeriodEnd:null,financialPeriodVerified:false,approvedFiling:false,
     scope:"PRIVATE_POC",ratingEligible:false,valuationEligible:false,flags:fieldFlags(m,p).concat(volume===0?["ZERO_REPORTED_VOLUME"]:[])});
 }
 if(!ended||sectionSeen.size!==sections.size||rows.length===0)throw Error("INCOMPLETE_AXYS_TABLE");
 return {reportDate,sourceSha256,source:"AIB-AXYS",scope:"PRIVATE_POC",sourceRows:rows.length+unknown.length+review.length,
   rows:rows.filter(r=>!duplicate.has(r.symbol)),unknown,review,duplicateSymbols:[...duplicate],
   valuationEligible:false,ratingEligible:false,publicationAuthorized:false,financialPeriodVerified:false,benchmark:null};
}
