import express from "express";

import {
  authRequired
} from "../../middleware/authRequired.js";

import {
  findFundamentalRecordBySymbol
} from "./fundamentalPersistence.repository.js";

import { readNseMarketBoardScreeningEvidence } from "./nseMarketBoardScreeningEvidence.mjs";
import { boardCanonicalSymbol } from "../market-cache/nseMarketBoardFeed.mjs";

import { realProductionGrantRequired } from "../../middleware/realProductionGrant.r22b4.js";
import { makePrivateAxysEndpoint } from "./axysPrivateResearch.mjs";

const router = express.Router();
const privateAxys=makePrivateAxysEndpoint();
// Existing auth and REAL grant middleware; local/private owner gate before data access.
router.get("/private-axys/:symbol",privateAxys.gate,authRequired,realProductionGrantRequired,privateAxys.read);

// Separate authenticated public-data screening endpoint. Never replaces or
// modifies the approved publication returned by GET /:symbol.
router.get("/screening/:symbol", (req,res,next)=>{
  res.set("Cache-Control","no-store");
  next();
}, authRequired, async (req,res)=>{
  const symbol=boardCanonicalSymbol(String(req.params?.symbol??"").trim().toUpperCase());
  if(!symbol)return res.status(400).json({ok:false,code:"BOARD_SYMBOL_UNKNOWN"});
  try{
    const board=await readNseMarketBoardScreeningEvidence();
    if(board.status!=="SCREENING_ONLY")return res.status(503).json({ok:false,code:"BOARD_SCREENING_UNAVAILABLE"});
    const row=board.rows.find(item=>item.symbol===symbol);
    if(!row)return res.status(404).json({ok:false,code:"BOARD_SCREENING_NOT_FOUND"});
    return res.json({ok:true,status:"SCREENING_ONLY",symbol,snapshotFetchedAt:board.snapshotFetchedAt,screening:row,safeguards:board.safeguards});
  }catch{
    return res.status(503).json({ok:false,code:"BOARD_SCREENING_UNAVAILABLE"});
  }
});


function normalizeSymbol(value) {
  return String(value ?? "")
    .trim()
    .toUpperCase();
}

router.get(
  "/:symbol",
  authRequired,
  async (req, res) => {
    try {
      const symbol =
        normalizeSymbol(
          req.params?.symbol
        );

      if (!symbol) {
        return res.status(400).json({
          ok: false,
          error:
            "A security symbol is required.",
          code:
            "FUNDAMENTAL_SYMBOL_REQUIRED"
        });
      }

      const record =
        await findFundamentalRecordBySymbol(
          symbol
        );

      if (!record) {
        return res.status(404).json({
          ok: false,
          error:
            "Published fundamentals were not found.",
          code:
            "FUNDAMENTAL_RECORD_NOT_FOUND",
          symbol
        });
      }

      return res.json({
        ok: true,
        symbol:
          record.symbol,
        companyName:
          record.companyName,
        approvedFilingId:
          record.approvedFilingId,
        revisionNumber:
          record.revisionNumber,
        promotedAt:
          record.promotedAt,
        fundamentals:
          record.fundamentalPayload
      });
    } catch (error) {
      console.error(
        "Canonical fundamental read failed:",
        error?.message ||
          String(error)
      );

      return res.status(500).json({
        ok: false,
        error:
          "Unable to load published fundamentals.",
        code:
          "FUNDAMENTAL_READ_FAILED"
      });
    }
  }
);

export default router;
