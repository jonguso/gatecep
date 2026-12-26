// Strict projection of the protected server count contract. Never infer a
// status from cached portfolio summaries or substitute Practice.
const EVIDENCE = "REAL_OPERATIONAL_ACCOUNT_EVIDENCE_V1";
const fields = ["activeLinks","snapshotGroups","completeLinks","linksNeedingReview","groupsNeedingReview","unkeyedSnapshotRows","readyHistoryAccounts"];
const keys = ["ok","productScope","evidence","status","checkedAt",...fields];
const count = value => Number.isSafeInteger(value) && value >= 0;
const iso = v => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString()===v;
export function validateRealOperationalEvidence(value) {
  if(!value || typeof value!=="object" || Object.keys(value).length!==keys.length ||
    !keys.every(key=>Object.prototype.hasOwnProperty.call(value,key)) || value.ok!==true ||
    value.productScope!=="REAL" || value.evidence!==EVIDENCE || !iso(value.checkedAt) ||
    !fields.every(key=>count(value[key])) ||
    value.activeLinks>1000 || value.snapshotGroups>101000 || value.unkeyedSnapshotRows>101000 ||
    value.completeLinks>value.activeLinks || value.completeLinks>value.snapshotGroups ||
    value.readyHistoryAccounts>value.completeLinks ||
    value.linksNeedingReview!==value.activeLinks-value.completeLinks ||
    value.groupsNeedingReview!==value.snapshotGroups-value.completeLinks ||
    value.status!==(value.linksNeedingReview||value.groupsNeedingReview||value.unkeyedSnapshotRows ?
      "REVIEW_REQUIRED" : value.completeLinks ? "MATCHED" : "NO_ACCOUNT_EVIDENCE"))
    throw Error("REAL_OPERATIONAL_EVIDENCE_INVALID");
  return Object.freeze({...value});
}

export function summarizeRealOperationalEvidence(value) {
  let evidence;
  try { evidence=validateRealOperationalEvidence(value); }
  catch { return {headline:"Account evidence is unavailable.",findings:["No account integrity assessment is shown without verified evidence."]}; }
  const {status,activeLinks,snapshotGroups,completeLinks,linksNeedingReview,groupsNeedingReview,unkeyedSnapshotRows,readyHistoryAccounts}=evidence;
  if(status==="NO_ACCOUNT_EVIDENCE") return {headline:"No REAL broker account evidence yet.",findings:["No active REAL broker links or non-Practice snapshot groups were found."]};
  const findings=[];
  if(status==="REVIEW_REQUIRED"){
    if(linksNeedingReview) findings.push(`${linksNeedingReview} active broker link(s) need verification of the matching holdings and cash records.`);
    if(groupsNeedingReview) findings.push(`${groupsNeedingReview} snapshot account group(s) could not be verified as a complete, uniquely linked pair.`);
    if(unkeyedSnapshotRows) findings.push(`${unkeyedSnapshotRows} snapshot record(s) have an invalid account key.`);
    findings.push("Review your connected broker account and latest verified valuation and statement in Portfolio Sync Center. No account data was changed.");
  }
  if(completeLinks>0) findings.push(`Optional eligible execution history: ${readyHistoryAccounts} of ${completeLinks} matched account(s). This is not proof of complete cash-flow or return history.`);
  return {headline: status==="MATCHED" ?
    `${completeLinks} of ${activeLinks} active REAL broker account(s) have matching verified holdings and cash.` :
    `${completeLinks} of ${activeLinks} active REAL broker account(s) matched; ${snapshotGroups} snapshot group(s). Review required.`,findings};
}
