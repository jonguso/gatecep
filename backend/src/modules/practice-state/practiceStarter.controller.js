import {pool} from "../../database/db.js";
import {getMarketCache} from "../market-cache/marketCache.service.js";
import {createLocalPracticeStarter,createPracticeStarterHandlers} from "./localPracticeStarter.candidate.js";
import {projectVerifiedPracticeStarterQuotes} from "./practiceStarterQuoteAdapter.js";

const starter=createLocalPracticeStarter({pool,
  readVerifiedQuotes:()=>projectVerifiedPracticeStarterQuotes(getMarketCache())});
const handlers=createPracticeStarterHandlers({starter});
export const getPracticeStarter=handlers.get;
export const postPracticeStarter=handlers.post;
