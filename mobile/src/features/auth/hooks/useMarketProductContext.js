import { useRef, useSyncExternalStore } from "react";
import { useAuth } from "./useAuth";
import { readMarketContext, marketContextRevision, marketContextMatches, subscribeMarketContext } from "../marketProductContext.js";
export function useMarketProductContext() {
  const { accessToken, loading, user } = useAuth();
  const token = !loading && user ? accessToken : null;
  useSyncExternalStore(subscribeMarketContext, marketContextRevision, marketContextRevision);
  const identity = useRef({ token, serial: 0 });
  if (identity.current.token !== token) identity.current = { token, serial: identity.current.serial + 1 };
  const snapshot = readMarketContext(token);
  const id = identity.current;
  return { scope: snapshot.scope, key: id.serial + ":" + snapshot.revision + ":" + snapshot.scope,
    isCurrent: (storedToken = token) => storedToken === token && identity.current === id && marketContextMatches(snapshot, token) };
}
