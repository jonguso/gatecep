/* REAL-ACCESS-03B4C7-R3: canonical dependency candidate; NOT mounted. */
import {createHash,randomBytes,randomUUID} from 'node:crypto';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const deny=code=>{throw Object.assign(new Error(code),{code});};
const ms=v=>v instanceof Date?v.getTime():Date.parse(v);
const active=(a,b,r,t)=>Number.isFinite(ms(a))&&ms(a)<=t&&Number.isFinite(ms(b))&&ms(b)>t&&r==null;
const one=r=>r?.rows?.[0];
export function createRealAtomicAuthorizationCandidate({pool,checkpoint,verifyCanonicalOtpEvidence,clock=()=>Date.now(),tokenFactory=()=>randomBytes(32).toString('hex')}={}){
 if(typeof pool?.connect!=='function'||typeof checkpoint?.consumeCheckpointInTransaction!=='function'||typeof verifyCanonicalOtpEvidence!=='function'||typeof clock!=='function'||typeof tokenFactory!=='function')deny('DEPENDENCIES_REQUIRED');
 async function authorize({userId,sessionId,otpId,otpCode}={}){
  if(![userId,sessionId,otpId].every(x=>typeof x==='string'&&UUID.test(x))||typeof otpCode!=='string'||!otpCode)deny('REAL_ACCESS_DENIED');
  const client=await pool.connect();let begun=false,discard=false;
  try{
   await client.query('BEGIN');begun=true;
   await client.query("SET LOCAL lock_timeout = '2s'");
   await client.query("SET LOCAL statement_timeout = '10s'");
   const t=clock();if(!Number.isSafeInteger(t)||t<0)deny('REAL_ACCESS_DENIED');const now=new Date(t);
   // Per-owner serialization: user -> session -> password attempts -> entitlement -> OTP -> checkpoint.
   // Reauthentication locks user first, preventing same-owner lock inversion.
   const user=one(await client.query('SELECT id,role,status,email,phone_number,email_verified_at,phone_verified_at FROM public.auth_users WHERE id=$1 FOR UPDATE',[userId]));
   if(user?.id!==userId||user.role!=='USER'||user.status!=='ACTIVE'||!user.email_verified_at||!user.phone_verified_at)deny('REAL_ACCESS_DENIED');
   const session=one(await client.query('SELECT id,user_id,issued_at,expires_at,revoked_at FROM public.auth_sessions WHERE id=$1 AND user_id=$2 FOR UPDATE',[sessionId,userId]));
   if(session?.id!==sessionId||session.user_id!==userId||!active(session.issued_at,session.expires_at,session.revoked_at,t))deny('REAL_ACCESS_DENIED');
   const attempts=one(await client.query('SELECT failures,locked_until FROM public.auth_real_password_attempts WHERE user_id=$1 FOR UPDATE',[userId]));
   if(!attempts||attempts.locked_until!=null&&(!Number.isFinite(ms(attempts.locked_until))||ms(attempts.locked_until)>t))deny('REAL_ACCESS_DENIED');
   const entitlement=one(await client.query("SELECT user_id,product_scope,status,version,starts_at,expires_at,revoked_at FROM public.real_subscription_entitlements WHERE user_id=$1 AND product_scope='REAL_INVESTOR' FOR UPDATE",[userId]));
   if(entitlement?.user_id!==userId||entitlement.product_scope!=='REAL_INVESTOR'||entitlement.status!=='ACTIVE'||!Number.isSafeInteger(Number(entitlement.version))||Number(entitlement.version)<1||!active(entitlement.starts_at,entitlement.expires_at,entitlement.revoked_at,t))deny('SUBSCRIPTION_DENIED');
   const otp=one(await client.query('SELECT id,user_id,session_id,purpose,channel,code_hash,expires_at,consumed_at,attempts,max_attempts,destination_fingerprint,delivery_state,superseded_at,delivery_accepted_at,created_at FROM public.auth_otp_challenges WHERE id=$1 AND user_id=$2 FOR UPDATE',[otpId,userId]));
   if(otp?.id!==otpId||otp.user_id!==userId||otp.session_id!==sessionId||otp.purpose!=='REAL_STEP_UP'||!['EMAIL','SMS'].includes(otp.channel)||otp.delivery_state!=='ACTIVE'||otp.consumed_at!=null||otp.superseded_at!=null||otp.delivery_accepted_at==null||!active(otp.created_at,otp.expires_at,null,t)||!Number.isInteger(otp.attempts)||!Number.isInteger(otp.max_attempts)||otp.attempts<0||otp.max_attempts<1||otp.max_attempts>10||otp.attempts>=otp.max_attempts)deny('OTP_DENIED');
   // A valid password checkpoint is required BEFORE counting any OTP attempt.
   // This row is locked after OTP under the owner-level auth_users lock.
   const passwordEvidence=one(await client.query('SELECT session_id,user_id,verified_at,expires_at,consumed_at FROM public.auth_real_password_checkpoints WHERE session_id=$1 AND user_id=$2 FOR UPDATE',[sessionId,userId]));
   if(passwordEvidence?.session_id!==sessionId||passwordEvidence.user_id!==userId||passwordEvidence.consumed_at!=null||!active(passwordEvidence.verified_at,passwordEvidence.expires_at,null,t))deny('PASSWORD_REAUTH_DENIED');
   const destination=otp.channel==='EMAIL'?user.email:user.phone_number;
   if(typeof destination!=='string'||!destination.trim())deny('OTP_DENIED');
   const verified=await verifyCanonicalOtpEvidence({otp,user,destination,otpCode,now});
   if(verified===false){
    const result=await client.query("UPDATE public.auth_otp_challenges SET attempts=attempts+1 WHERE id=$1 AND user_id=$2 AND session_id=$3 AND purpose='REAL_STEP_UP' AND delivery_state='ACTIVE' AND consumed_at IS NULL AND superseded_at IS NULL AND attempts < max_attempts AND expires_at > $4 RETURNING attempts,max_attempts",[otpId,userId,sessionId,now]);
    if(result.rowCount!==1||!Number.isInteger(result.rows?.[0]?.attempts))deny('OTP_DENIED');
    try{await client.query('COMMIT');begun=false;}catch(error){discard=true;throw error;}
    return Object.freeze({authorized:false,attemptRecorded:true,locked:result.rows[0].attempts>=result.rows[0].max_attempts});
   }
   if(verified!==true)deny('OTP_EVIDENCE_INVALID');
   // The checkpoint consumer must use THIS client and MUST NOT commit independently.
   await checkpoint.consumeCheckpointInTransaction({client,userId,sessionId,now});
   const consumed=await client.query("UPDATE public.auth_otp_challenges SET consumed_at=$3 WHERE id=$1 AND user_id=$2 AND session_id=$4 AND purpose='REAL_STEP_UP' AND delivery_state='ACTIVE' AND consumed_at IS NULL AND superseded_at IS NULL AND attempts < max_attempts AND expires_at > $3 RETURNING id",[otpId,userId,now,sessionId]);
   if(consumed.rowCount!==1||consumed.rows?.[0]?.id!==otpId)deny('OTP_DENIED');
   const expiry=Math.min(t+300000,ms(session.expires_at),ms(entitlement.expires_at));if(expiry<=t)deny('REAL_ACCESS_DENIED');
   const token=tokenFactory();if(!/^[a-f0-9]{64}$/.test(token))deny('REAL_ACCESS_DENIED');
   const grant=await client.query("INSERT INTO public.auth_real_grants (id,user_id,session_id,token_hash,product_scope,entitlement_version,password_reauthenticated,mfa_verified,issued_at,expires_at) VALUES ($1,$2,$3,$4,'REAL_INVESTOR',$5,TRUE,TRUE,$6,$7) RETURNING id",[randomUUID(),userId,sessionId,createHash('sha256').update(token).digest('hex'),entitlement.version,now,new Date(expiry)]);
   if(grant.rowCount!==1)deny('REAL_ACCESS_DENIED');
   try{await client.query('COMMIT');begun=false;}catch(error){discard=true;throw error;}
   return Object.freeze({authorized:true,token,expiresAt:new Date(expiry),scope:'REAL_INVESTOR'});
  }catch(e){if(begun){try{await client.query('ROLLBACK');}catch{discard=true;}}throw e;}
  finally{client.release(discard);}
 }
 return Object.freeze({authorize});
}
