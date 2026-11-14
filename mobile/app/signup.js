/*
 * R92D5I-R38K22U
 *
 * Legacy signup compatibility route.
 *
 * All investor registration must use the canonical
 * backend-backed registration screen.
 *
 * Never store credentials in local AsyncStorage.
 */

import { Redirect } from "expo-router";

export default function Signup() {
  return <Redirect href="/register" />;
}
