/* Isolated composition only. No routes, migrations, or DB connections on import. */
import {createRealAtomicAuthorizationCandidate} from './realAtomicAuthorization.r03b4c7r3.candidate.mjs';
import {createRealPasswordCheckpointCandidate} from './realPasswordCheckpoint.r03b4c3.candidate.js';
import {createRealOtpEvidenceCandidate} from './realOtpEvidence.r03b4c2.candidate.mjs';
import {createRealTrustedDependencies} from './realTrustedDependencies.j4b2r4.js';
export function createRealCanonicalAuthorizationCandidate({pool,otpSecret,fingerprintSecret,clock,tokenFactory}={}){
  const trusted=createRealTrustedDependencies({fingerprintSecret});
  const checkpoint=createRealPasswordCheckpointCandidate({pool,verifyPassword:trusted.verifyPassword,clock:()=>new Date(clock?.()??Date.now())});
  const verifyCanonicalOtpEvidence=createRealOtpEvidenceCandidate({secret:otpSecret,fingerprintContact:trusted.fingerprintContact});
  return Object.freeze({
    authorize:createRealAtomicAuthorizationCandidate({pool,checkpoint,verifyCanonicalOtpEvidence,clock,tokenFactory}).authorize,
    reauthenticate:checkpoint.reauthenticate
  });
}
