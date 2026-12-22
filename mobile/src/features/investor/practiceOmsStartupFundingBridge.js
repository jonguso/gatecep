// Read-only ordering between the two journal authorities. Each coordinator
// independently rechecks under the same owner lock; never nest Web Locks.
const keys=["practicePendingFundingIntent","practiceServerFundingIntent","practiceFundingCacheSyncPending","practiceOmsCacheSyncPending"];
function fail(code){const e=Error(code);e.code=code;throw e;}
export function createPracticeOmsStartupFundingBridge({readExact,restoreOms,readOms,recoverFunding,assertOwner}){
  async function journals(owner){
    await assertOwner(owner);
    const values=Object.fromEntries(await Promise.all(keys.map(async k=>[k,await readExact("gatecep:"+owner+":"+k)])));
    await assertOwner(owner);
    if(values.practicePendingFundingIntent!==null)fail("PRACTICE_SERVER_FUNDING_LEGACY_INTENT_HELD");
    const funding=values.practiceServerFundingIntent!==null||values.practiceFundingCacheSyncPending!==null;
    const oms=values.practiceOmsCacheSyncPending!==null;
    if(funding&&oms)fail("PRACTICE_MULTIPLE_RECOVERY_JOURNALS_HELD");
    return {funding,oms};
  }
  async function startup(owner){
    const j=await journals(owner);
    if(j.funding){
      const result=await recoverFunding(owner);
      if(result?.pending!==false)fail("PRACTICE_PENDING_FUNDING_REQUIRES_RECOVERY");
      const after=await journals(owner);
      if(after.funding||after.oms)fail("PRACTICE_STARTUP_JOURNAL_CHANGED");
    }
    await assertOwner(owner);
    return restoreOms(owner);
  }
  async function beforeFunding(owner){
    const j=await journals(owner);
    // Funding coordinator handles its own pending intent, without allowing
    // an OMS read to overwrite it. An OMS journal must be recovered on its
    // own exact target before any funding may begin.
    if(!j.funding)await readOms(owner);
    await assertOwner(owner);
  }
  return Object.freeze({startup,beforeFunding});
}
