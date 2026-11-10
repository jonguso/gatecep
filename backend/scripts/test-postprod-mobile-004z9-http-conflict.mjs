import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const route = readFileSync(
  new URL(
    "../src/modules/broker-links/brokerLinks.routes.js",
    import.meta.url
  ),
  "utf8"
);

const repository = readFileSync(
  new URL(
    "../src/modules/broker-links/brokerLinks.repository.js",
    import.meta.url
  ),
  "utf8"
);

assert.match(
  route,
  /router\.post\(\s*["']\/["']\s*,\s*authRequired/s
);

console.log("POST_AUTH_REQUIRED=PASS");

assert.match(
  route,
  /error\.code\s*===\s*["']BROKER_LINK_IDENTITY_CONFLICT["']/s
);

assert.match(
  route,
  /return\s+res\.status\(409\)\.json\(/s
);

console.log("HTTP_409_CONFLICT_HANDLER=PASS");

assert.match(
  route,
  /code:\s*["']BROKER_LINK_IDENTITY_CONFLICT["']/s
);

console.log("CONFLICT_RESPONSE_CODE=PASS");

assert.match(
  repository,
  /result\.rows\.length\s*!==\s*1/
);

assert.match(
  repository,
  /error\.code\s*=\s*["']BROKER_LINK_IDENTITY_CONFLICT["']/s
);

console.log("REPOSITORY_CONFLICT_PROPAGATION=PASS");

assert.match(
  route,
  /addBrokerLink\(\s*req\.user\.id\s*,\s*req\.body\s*\)/s
);

console.log("ACTOR_FROM_AUTHENTICATED_USER=PASS");

console.log("HTTP_SERVER_STARTED=NO");
console.log("DATABASE_CONNECTION=NO");
console.log("POSTPROD_MOBILE_004Z9=PASS");
