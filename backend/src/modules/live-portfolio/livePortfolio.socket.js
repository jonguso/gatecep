let ioRef = null;

export function registerLivePortfolioSocket(io) {
  ioRef = io;
  console.log("Live portfolio socket registered.");
}

export function emitPortfolioUpdate(payload = {}) {
  // NAV-REAL-08F9Y2A-R1:
  // REAL investor data must not be broadcast globally.
  // Owner-scoped delivery requires authenticated sessions
  // and valid REAL grants before it can be enabled.
  void payload;
  return;
}