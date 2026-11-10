import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import express from "express";

const path = new URL(
  "../src/modules/broker-links/brokerLinks.routes.js",
  import.meta.url
);

const source = readFileSync(path, "utf8");

const transformed = source
  .replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace(/export default router;?/, "globalThis.testRouter = router;");

assert.doesNotMatch(
  transformed,
  /^\s*import\s/m,
  "Unexpected import remains"
);

const calls = [];

const existing = {
  id: "synthetic-existing-uuid",
  broker: "ABC",
  clientNumber: "23032",
  cdsNumber: "SYNTHETIC-CDS"
};

const context = {
  express,
  authRequired(req, res, next) {
    if (req.headers.authorization !== "Bearer synthetic-test-token") {
      return res.status(401).json({
        ok: false,
        error: "Authentication required"
      });
    }

    req.user = { id: "synthetic-investor" };
    next();
  },
  async getBrokerLinks(userId) {
    return userId === "synthetic-investor" ? [existing] : [];
  },
  async addBrokerLink(userId, payload) {
    calls.push({ userId, payload });

    if (
      payload.clientNumber !== existing.clientNumber ||
      payload.cdsNumber !== existing.cdsNumber
    ) {
      const error = new Error("Broker identity mismatch");
      error.code = "BROKER_LINK_IDENTITY_CONFLICT";
      throw error;
    }

    return existing;
  }
};

vm.runInNewContext(transformed, context, {
  filename: "brokerLinks.routes.runtime.js"
});

const app = express();
app.use(express.json());
app.use("/user-brokers", context.testRouter);

const server = app.listen(0, "127.0.0.1");

try {
  await new Promise((resolve, reject) => {
    if (server.listening) return resolve();
    server.once("listening", resolve);
    server.once("error", reject);
  });

  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;

  async function request(payload, authenticated = true) {
    const response = await fetch(base + "/user-brokers", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authenticated
          ? { Authorization: "Bearer synthetic-test-token" }
          : {})
      },
      body: JSON.stringify(payload)
    });

    return {
      status: response.status,
      body: await response.json()
    };
  }

  const valid = {
    broker: "ABC",
    clientNumber: "23032",
    cdsNumber: "SYNTHETIC-CDS"
  };

  const unauthenticated = await request(valid, false);

  assert.equal(unauthenticated.status, 401);
  assert.equal(calls.length, 0);
  console.log("UNAUTHENTICATED_REJECTED=PASS");

  const accepted = await request(valid);

  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.broker.id, existing.id);
  assert.equal(calls[0].userId, "synthetic-investor");
  console.log("AUTHENTICATED_IDENTITY=PASS");
  console.log("EXISTING_UUID_PRESERVED=PASS");

  const wrongClient = await request({
    ...valid,
    clientNumber: "DIFFERENT"
  });

  assert.equal(wrongClient.status, 409);
  assert.equal(
    wrongClient.body.code,
    "BROKER_LINK_IDENTITY_CONFLICT"
  );
  console.log("CLIENT_CONFLICT_HTTP_409=PASS");

  const wrongCds = await request({
    ...valid,
    cdsNumber: "DIFFERENT-CDS"
  });

  assert.equal(wrongCds.status, 409);
  assert.equal(
    wrongCds.body.code,
    "BROKER_LINK_IDENTITY_CONFLICT"
  );
  console.log("CDS_CONFLICT_HTTP_409=PASS");

  console.log("DATABASE_CONNECTION=NONE");
  console.log("PRODUCTION_WRITE=NO");
  console.log("POSTPROD_MOBILE_005C=PASS");
} finally {
  await new Promise(resolve => server.close(resolve));
}
