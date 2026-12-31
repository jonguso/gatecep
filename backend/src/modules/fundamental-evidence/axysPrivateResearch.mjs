// Private local-development research only. No vendor requests, subprocesses,
// persistence, approved publication, canonical price, or rating promotion.
import {createHash} from "node:crypto";
import {lstatSync,openSync,closeSync,fstatSync,readSync} from "node:fs";
import {isAbsolute} from "node:path";
import {parseAxysMarketWatchLayout} from "../../services/marketData/AxysMarketWatchPrivate.mjs";
import {axysBBoxToLayout} from "../../services/marketData/AxysPdfCoordinateLayout.mjs";

export const PRIVATE_REPORT_SHA="7f3a0d3d9a70701eb9d97d594fb08fde37d00adaadf925719417b974dd7a654f";
const NORMALIZED_SHA="6291e4da479f3d11bfae9681a1db1077a9e2779fd4e964a3a4855f74235dac56";
const REPORT_DATE="2026-12-29";
const sha=v=>createHash("sha256").update(v).digest("hex");
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const localHost=/^(?:127\.0\.0\.1|localhost):4000$/;
const localOrigin=/^http:\/\/(?:127\.0\.0\.1|localhost)(?::[0-9]{1,5})?$/;
const canonical=/^[A-Z0-9.]{1,16}$/;
const safeguards=Object.freeze({scope:"PRIVATE_POC",approvedFiling:false,financialPeriodVerified:false,
  valuationEligible:false,ratingEligible:false,publicationAuthorized:false,mayWritePortfolio:false});

export function privateAxysLocalAdmission(req,env){
  if(env.AXYS_PRIVATE_POC_ENABLED!=="true"||env.NODE_ENV!=="development"||
     env.UAT_RELEASE!=="HOLD"||env.REAL_LOCAL_UAT_ENABLED!=="true"||
     env.REAL_DEPLOYED_UAT_ENABLED!=="false"||env.REAL_ACCESS_ENABLED!=="true"||
     env.RAILWAY_PROJECT_ID!=null||env.RAILWAY_ENVIRONMENT!=null||env.RAILWAY_ENVIRONMENT_ID!=null||
     env.VERCEL!=null||env.CI==="true"||!uuid.test(env.AXYS_PRIVATE_POC_OWNER_ID??"")||
     req.method!=="GET"||!["127.0.0.1","::ffff:127.0.0.1"].includes(req.socket?.remoteAddress)||
     !localHost.test(req.headers?.host??"")||req.headers?.forwarded!=null||req.headers?.["x-forwarded-for"]!=null||
     req.headers?.["x-forwarded-host"]!=null||req.headers?.["x-forwarded-proto"]!=null||
     req.headers?.["x-real-ip"]!=null||req.headers?.origin!=null&&!localOrigin.test(req.headers.origin))return false;
  return true;
}
export function privateAxysOwnerAdmission(req,env){
  const id=env.AXYS_PRIVATE_POC_OWNER_ID,session=req.authSession;
  return privateAxysLocalAdmission(req,env)&&req.user?.id===id&&req.user.role==="USER"&&req.user.status==="ACTIVE"&&
    typeof session?.id==="string"&&Boolean(session.id)&&session.userId===id&&
    req.realAccess?.scope==="REAL_INVESTOR"&&req.realAccess.userId===id&&req.realAccess.sessionId===session.id;
}
function readBounded(file,max){
  if(typeof file!=="string"||!isAbsolute(file))throw Error("PRIVATE_ABSOLUTE_FILE_REQUIRED");
  const initial=lstatSync(file);
  if(!initial.isFile()||initial.isSymbolicLink()||initial.size<=0||initial.size>max)throw Error("PRIVATE_FILE_LIMIT");
  const fd=openSync(file,"r");
  try{
    const actual=fstatSync(fd);
    if(!actual.isFile()||actual.size!==initial.size||actual.size>max||
       actual.ino!==initial.ino||actual.dev!==initial.dev)throw Error("PRIVATE_FILE_CHANGED");
    // Read bounded bytes even if the underlying file grows after fstat.
    // readFileSync on a descriptor could read arbitrary appended data; use a bounded fd read instead.
    const data=Buffer.alloc(actual.size+1);
    const bytes=readInto(fd,data);
    if(bytes!==actual.size)throw Error("PRIVATE_FILE_CHANGED");
    return data.subarray(0,bytes);
  }finally{closeSync(fd);}
}
function readInto(fd,buffer){
  let n=0;while(n<buffer.length){const count=readSync(fd,buffer,n,buffer.length-n,n);if(count===0)break;n+=count;}return n;
}
export function loadAcceptedPrivateAxysReport({pdfPath,bboxPath}={}){
  const pdf=readBounded(pdfPath,20*1024*1024);
  if(sha(pdf)!==PRIVATE_REPORT_SHA)throw Error("PRIVATE_AXYS_DOCUMENT_HASH_MISMATCH");
  const bbox=readBounded(bboxPath,4*1024*1024).toString("utf8");
  const d=parseAxysMarketWatchLayout(axysBBoxToLayout(bbox),{sourceSha256:PRIVATE_REPORT_SHA,expectedReportDate:REPORT_DATE});
  if(sha(JSON.stringify(d))!==NORMALIZED_SHA||d.scope!=="PRIVATE_POC"||d.rows?.length!==59||
     d.sourceRows!==63||d.unknown?.length!==4||d.duplicateSymbols?.length!==0||
     d.publicationAuthorized!==false||d.valuationEligible!==false||d.ratingEligible!==false||d.benchmark!==null)
    throw Error("PRIVATE_AXYS_NORMALIZED_DIGEST_MISMATCH");
  return d;
}
export function makePrivateAxysEndpoint({env=process.env,readReport=loadAcceptedPrivateAxysReport}={}){
  function gate(req,res,next){
    res.set("Cache-Control","no-store, max-age=0");
    if(!privateAxysLocalAdmission(req,env))return res.status(404).json({ok:false,code:"NOT_FOUND"});
    return next();
  }
  function read(req,res){
    if(!privateAxysOwnerAdmission(req,env))return res.status(403).json({ok:false,code:"PRIVATE_AXYS_OWNER_REQUIRED"});
    const symbol=req.params?.symbol;
    if(typeof symbol!=="string"||!canonical.test(symbol))return res.status(400).json({ok:false,code:"PRIVATE_AXYS_SYMBOL_INVALID"});
    try{
      const d=readReport({pdfPath:env.AXYS_PRIVATE_POC_PDF,bboxPath:env.AXYS_PRIVATE_POC_BBOX});
      const row=d.rows.find(r=>r.symbol===symbol);
      if(!row)return res.status(404).json({ok:false,code:"NOT_FOUND"});
      if(d.scope!=="PRIVATE_POC"||row.scope!=="PRIVATE_POC"||row.source!=="AIB-AXYS"||
         row.sourceNoteDate!==REPORT_DATE||row.reportPriceKind!=="AXYS_CURRENT_PRICE"||
         row.approvedFiling!==false||row.financialPeriodVerified!==false||row.financialPeriodEnd!==null||
         row.metricsAsOf!==null||row.ratingEligible!==false||row.valuationEligible!==false||
         row.earningsBasis!=="TRAILING_REPORTED")throw Error("PRIVATE_SCOPE_MISMATCH");
      // Explicit whitelist; no report file bytes, benchmark, other company rows or file paths.
      return res.json({ok:true,status:"PRIVATE_POC",symbol,reportDate:REPORT_DATE,sourceSha256:PRIVATE_REPORT_SHA,
        privateResearch:{symbol,source:"AIB-AXYS",scope:"PRIVATE_POC",sourceNoteDate:REPORT_DATE,
          reportPrice:row.reportPrice,reportPriceKind:row.reportPriceKind,metrics:row.metrics,flags:row.flags,
          earningsBasis:row.earningsBasis,metricsAsOf:null,financialPeriodEnd:null,financialPeriodVerified:false,
          approvedFiling:false,ratingEligible:false,valuationEligible:false},safeguards});
    }catch{return res.status(503).json({ok:false,code:"PRIVATE_AXYS_UNAVAILABLE"});}
  }
  return {gate,read};
}
