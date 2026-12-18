import test from "node:test";
import assert from "node:assert/strict";
import {
  scope,
  proposal,
  roleFor,
  grantedRole,
  publicRoutes,
} from "./gateway-policy.mjs";
import { grants } from "./routes.mjs";
test("OAuth public and proposing clients cannot become owner or receiver", () => {
  const env = { OAUTH_OWNER: "1", OAUTH_PROPOSER_CLIENT: "trusted" };
  const auth = { scope: [scope, proposal], clientId: "trusted" };
  assert.equal(roleFor(auth, {}), null);
  assert.equal(roleFor(auth, env), "proposer");
  assert.equal(roleFor({ ...auth, clientId: "other" }, env), null);
  const props = { role: "proposer", owner: "1" };
  assert.equal(grantedRole({ auth, props }, env), "proposer");
  assert.equal(
    grantedRole({ auth, props: { ...props, role: "public" } }, env),
    "public",
  );
  assert.equal(
    grantedRole({ auth, props: { ...props, role: "owner" } }, env),
    null,
  );
  assert.equal(
    grantedRole({ auth: { ...auth, scope: [scope] }, props }, env),
    "public",
  );
  assert.equal(
    grantedRole({ auth, props }, { ...env, OAUTH_OWNER: "2" }),
    null,
  );
  assert.deepEqual(
    publicRoutes([...grants, { ...grants[0], secret: "SECRET" }]).map(
      (t) => t.provider,
    ),
    ["deepwiki"],
  );
});
