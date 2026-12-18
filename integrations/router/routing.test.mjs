import assert from "node:assert/strict";
import test from "node:test";
import { publishTools, selectRoute, validateSubject } from "./routing.mjs";

const muse = Object.freeze({
  provider: "muse",
  aliases: ["뮤즈"],
  capability: "threads.search",
  effect: "read",
  enabled: true,
  priority: 1,
  pattern: "handle",
  description: "Find a public Threads post by @handle.",
  grantId: "personal",
});
const other = { ...muse, provider: "other", aliases: ["Otro"], priority: 2 };
const lookup = { capability: muse.capability };

test("selects the top grant unless a specific provider is requested", () => {
  const routes = Object.freeze([muse, other]);
  assert.equal(selectRoute(routes, lookup).route, other);
  for (const provider of ["MuSe", " 뮤즈 ", "뮤즈".normalize("NFD")]) {
    const result = selectRoute(routes, { ...lookup, provider });
    assert.equal(result.status, "selected");
    assert.equal(result.route, muse);
  }
  assert.equal(
    selectRoute(routes, { ...lookup, provider: "OTRO" }).route,
    other,
  );
});

test("never substitutes a different provider for an unavailable target", () => {
  const routes = [
    { ...muse, enabled: false },
    { ...other, aliases: ["muse"] },
  ];
  for (const provider of ["muse", "뮤즈", "unknown", "", " ", null, 1]) {
    assert.equal(
      selectRoute(routes, { ...lookup, provider }).status,
      "unavailable",
    );
  }
  assert.equal(selectRoute(routes, lookup).route, routes[1]);
  assert.equal(
    selectRoute(routes, { capability: "unknown" }).status,
    "unavailable",
  );
  assert.equal(
    selectRoute(routes, { ...lookup, mode: "unknown" }).status,
    "unavailable",
  );
});

test("a priority tie requires a choice regardless of order", () => {
  const peer = { ...other, priority: muse.priority };
  for (const routes of [
    [muse, peer],
    [peer, muse],
  ]) {
    assert.deepEqual(selectRoute(routes, lookup), { status: "ambiguous" });
    assert.equal(
      selectRoute(routes, { ...lookup, provider: "muse" }).route,
      muse,
    );
  }
});

test("provider identity takes precedence over capability and priority", () => {
  const routes = [
    muse,
    { ...other, aliases: ["뮤즈", "muse"], capability: "posts.search" },
  ];
  const request = { capability: "posts.search" };
  assert.equal(
    selectRoute(routes, { ...request, provider: "muse" }).status,
    "unavailable",
  );
  assert.equal(
    selectRoute(routes, { ...request, provider: "뮤즈" }).status,
    "ambiguous",
  );
});

test("a restaurant search never authorizes a booking, even with higher write priority", () => {
  const bird = {
    provider: "bird",
    aliases: ["버드"],
    capability: "restaurants.search",
    description: "Search restaurants.",
    enabled: true,
    pattern: "text",
    effect: "read",
    priority: 1,
  };
  const booking = {
    ...bird,
    capability: "restaurants.book",
    effect: "write",
    priority: 5,
  };
  const routes = [booking, { ...booking, capability: bird.capability }, bird];
  const request = { capability: bird.capability, provider: "버드" };
  assert.equal(selectRoute(routes, request).route, bird);
  for (const call of [
    { ...request, mode: "write" },
    { capability: booking.capability },
  ]) {
    assert.deepEqual(selectRoute(routes, call), {
      status: "approval_required",
    });
  }
  assert.deepEqual(
    publishTools(routes).map((tool) => tool.name),
    ["acp_restaurants_search"],
  );
});

test("publishes one strict read tool per capability without leaking grant details", () => {
  const hidden = { ...other, enabled: false, provider: "hidden" };
  const tools = publishTools([muse, other, hidden]);
  assert.equal(tools.length, 1);
  const [{ name, description, inputSchema, annotations }] = tools;
  assert.equal(name, "acp_threads_search");
  assert.match(description, /muse, other/);
  assert.doesNotMatch(JSON.stringify(tools), /hidden|personal/);
  assert.deepEqual(inputSchema.required, ["subject"]);
  assert.equal(inputSchema.additionalProperties, false);
  assert.equal("default" in inputSchema.properties.provider, false);
  assert.equal(annotations.readOnlyHint, true);
  assert.deepEqual(publishTools([hidden, { ...muse, effect: undefined }]), []);
  assert.deepEqual(
    publishTools([muse, { ...other, capability: "threads_search" }]),
    [],
  );
});

test("subject checks match the published patterns and reject structured payloads", () => {
  for (const [pattern, good, bad] of [
    [
      "handle",
      "@some.one",
      ["someone", "@.name", "@user.", "@" + "a".repeat(31)],
    ],
    [
      "repository",
      "org/repo.js",
      ["../foo", "a/b/c", "https://github.com/org/repo"],
    ],
    ["text", "서울역 근처 Café", ["foo\nbar", "<script>", "a".repeat(101)]],
  ]) {
    const route = { ...muse, pattern };
    const schema = publishTools([route])[0].inputSchema.properties.subject;
    const re = new RegExp(schema.pattern, "u");
    assert.ok(validateSubject(route, good) && re.test(good));
    for (const value of [...bad, "", good + "\n"]) {
      assert.equal(validateSubject(route, value), false);
      assert.equal(re.test(value), false);
    }
    for (const value of [null, [good], { value: good }]) {
      assert.equal(validateSubject(route, value), false);
    }
  }
  assert.equal(validateSubject({ pattern: "other" }, "ok"), false);
});

test("adapter quotes join the ballot without crossing the native-only boundary", async () => {
  const { planRead } = await import("./routing.mjs");
  const grant = {
    capability: "lookup",
    provider: "first",
    effect: "read",
    enabled: true,
    transport: "acp",
    pattern: "text",
  };
  const adapter = {
    ...grant,
    provider: "second",
    transport: "a2a",
    quoteAdapter() {},
    acceptAdapter() {},
  };
  const routes = [grant, adapter],
    request = { capability: "lookup", subject: "example" };
  assert.deepEqual(planRead(routes, request).routes, routes);
  assert.deepEqual(planRead(routes, request, true).routes, [grant]);
  assert.deepEqual(
    planRead(routes, { ...request, provider: "second" }).routes,
    [adapter],
  );
  assert.equal(
    planRead(routes, { ...request, provider: "second" }, true).status,
    "unavailable",
  );
});
