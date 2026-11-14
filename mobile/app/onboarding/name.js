/*
 * Legacy onboarding name route.
 *
 * First and last names are captured during registration
 * and synchronized from the authenticated user.
 *
 * This route remains only for compatibility with old links.
 * It must not display a second name form or write identity.
 */
import { Redirect } from "expo-router";

export default function Name() {
  return <Redirect href="/" />;
}
