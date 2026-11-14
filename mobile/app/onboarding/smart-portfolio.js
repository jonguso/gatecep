/*
 * R81 — Legacy Smart Portfolio compatibility route.
 *
 * The canonical authenticated startup journey determines
 * whether Investor DNA or a Practice Portfolio is required.
 *
 * This route must never create real holdings, modify
 * real cash, or mark broker statements uploaded.
 */

import { Redirect } from "expo-router";

export default function SmartPortfolio() {
  return <Redirect href="/" />;
}
