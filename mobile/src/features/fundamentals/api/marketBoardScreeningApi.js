// Public market research, read through the authenticated existing fundamentals router.
import { normalizeBoardScreeningResponse } from "./marketBoardScreeningContract.js";
import { API_URL } from "../../../config/apiConfig";
export async function loadBoardScreening({accessToken,symbol,signal}={}){
 const token=String(accessToken??"").trim();
 if(!token||typeof symbol!=="string"||! /^[A-Z0-9.]{1,16}$/.test(symbol))throw Error("Screening requires authentication and a canonical symbol.");
 const response=await fetch(`${API_URL}/fundamentals/screening/${encodeURIComponent(symbol)}`,{method:"GET",signal,cache:"no-store",headers:{Authorization:`Bearer ${token}`}});
 if([401,403].includes(response.status)){const error=Error("Research authorization expired.");error.status=response.status;throw error;}
 if(!response.ok)return null;
 return normalizeBoardScreeningResponse(await response.json(),symbol);
}
