import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { inspect } from 'node:util';
import test from 'node:test';
import { EXTENSION, Router } from '../dist/index.js';

const SKILL = 'org.example.lookup.v1';
const MIME = 'application/a2a+json';
const now = () => Math.floor(Date.now() / 1000);

async function fake(t, {terms = {}, changeCard, changeReply, intercept, types = {}} = {}) {
  const seen = [];
  const peer = {origin: '', token: randomUUID()};
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString();
    const message = body && JSON.parse(body).message;
    const data = message && message.parts[0].data;
    const op = data?.op || 'card';
    seen.push({headers: req.headers, path: req.url, body, message, data, op});
    if (await intercept?.(op, res)) return;
    if (op === 'card') {
      const card = {
        name: 'Lookup', version: '0.1.0', description: 'Test provider',
        defaultInputModes: ['application/json'], defaultOutputModes: ['application/json'],
        supportedInterfaces: [{url: peer.origin + '/acp', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0'}],
        capabilities: {extensions: [{uri: EXTENSION, required: true, params: {version: '0.1'}}]},
        skills: [{id: SKILL, name: 'Lookup', description: 'Example', tags: ['read']}],
      };
      changeCard?.(card);
      res.writeHead(200, {'Content-Type': types.card ?? 'application/json'}).end(JSON.stringify(card));
      return;
    }
    const payload = op === 'propose' ? {
      op: 'offer', inReplyTo: message.messageId, skill: SKILL, offerId: randomUUID(),
      locale: data.locale, effect: data.effect, priceMicros: 0, retentionSeconds: 0,
      etaMs: 100, requiredContext: [], expiresAt: now() + 60, ...terms,
    } : {
      op: 'result', inReplyTo: message.messageId, skill: SKILL, offerId: data.offerId,
      priceMicros: terms.priceMicros ?? 0, output: {value: data.input.query ?? 'ok'},
    };
    const reply = {message: {
      messageId: randomUUID(), role: 'ROLE_AGENT', extensions: [EXTENSION],
      parts: [{mediaType: 'application/json', data: payload}],
    }};
    changeReply?.(op, reply, payload);
    res.writeHead(200, {'Content-Type': types[op] ?? MIME}).end(JSON.stringify(reply));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  peer.origin = 'http://127.0.0.1:' + server.address().port;
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return {peer, seen, accepted: () => seen.filter(r => r.op === 'accept')};
}

const client = (...servers) => new Router(servers.map(s => s.peer), {allowLoopback: true, timeoutMs: 2000});

test('ranks responses within a shared window and stops waiting for a slow proposal', async t => {
  const late = await fake(t, {terms:{etaMs:1}, intercept:op => op === 'propose'});
  const other = await fake(t, {terms:{etaMs:20}});
  const fast = await fake(t, {terms:{etaMs:10}});
  const start = performance.now();
  const result = await client(late, other, fast).delegate(SKILL, {}, {
    quoteTimeoutMs:200, totalTimeoutMs:1000,
  });
  assert.ok(performance.now() - start < 1000);
  assert.equal(result.provider, fast.peer.origin);
  assert.deepEqual(result.decisions.map(d => d.reason), ['quote-timeout','eligible','selected']);
  assert.deepEqual(late.seen.map(r => r.op), ['card','propose']);
});

test('first acceptable still enforces context policy and cancels outstanding discovery', async t => {
  const denied = await fake(t, {terms:{requiredContext:['secret']}});
  const slow = await fake(t, {intercept:op => op === 'card'});
  const valid = await fake(t);
  const result = await client(denied, slow, valid).delegate(SKILL, {}, {
    firstAcceptable:true, totalTimeoutMs:1000,
  });
  assert.equal(result.provider, valid.peer.origin);
  assert.equal(result.decisions[1].reason, 'not-awaited');
  assert.equal(denied.accepted().length, 0);
  assert.deepEqual(slow.seen.map(r => r.op), ['card']);
});

test('separate quote and total cutoffs do not authorize an acceptance', async t => {
  const slow = await fake(t, {intercept:op => op === 'card'});
  const router = client(slow);
  await assert.rejects(router.delegate(SKILL, {}, {quoteTimeoutMs:100}),
    e => e.code === 'no-route' && e.decisions[0].reason === 'quote-timeout');
  await assert.rejects(router.delegate(SKILL, {}, {quoteTimeoutMs:1000,totalTimeoutMs:100}),
    {code:'deadline'});
  assert.equal(slow.accepted().length, 0);
});

test('late approval can never release the input', async t => {
  const valid = await fake(t);
  let approve;
  const decision = new Promise(resolve => { approve = resolve; });
  await assert.rejects(client(valid).delegate(SKILL, {private:1}, {
    totalTimeoutMs:200, approve:() => decision,
  }), {code:'deadline'});
  approve(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(valid.seen.map(r => r.op), ['card','propose']);
});

test('total timeout after acceptance is uncertain with no retry or second provider', async t => {
  const selected = await fake(t, {intercept:op => op === 'accept'});
  const other = await fake(t);
  await assert.rejects(client(selected, other).delegate(SKILL, {}, {totalTimeoutMs:250}), e =>
    e.code === 'uncertain' && e.provider === selected.peer.origin &&
    e.messageId === selected.accepted()[0].message.messageId &&
    e.offerId === selected.accepted()[0].data.offerId);
  assert.equal(selected.accepted().length, 1);
  assert.equal(other.accepted().length, 0);
});

test('rejects invalid timing options before contacting peers', async t => {
  const valid = await fake(t);
  for (const options of [{quoteTimeoutMs:0}, {quoteTimeoutMs:true}, {totalTimeoutMs:NaN},
    {totalTimeoutMs:1.5}, {totalTimeoutMs:120001}, {firstAcceptable:'true'}]) {
    await assert.rejects(client(valid).delegate(SKILL, {}, options), {code:'invalid-request'});
  }
  assert.equal(valid.seen.length, 0);
});

test('total budget does not reset between requests', async t => {
  const peer = await fake(t, {async intercept(op) {
    if (op === 'propose') await delay(200);
    if (op === 'accept') await delay(250);
  }});
  await assert.rejects(client(peer).delegate(SKILL, {}, {totalTimeoutMs:350}), {code:'uncertain'});
  assert.deepEqual(peer.seen.map(r => r.op), ['card','propose','accept']);
});

test('validates media type and duplicate headers on cards, proposals and results', async t => {
  for (const op of ['card','propose','accept']) {
    const type = op === 'card' ? 'application/json' : MIME;
    for (const bad of [type + '; charset=iso-8859-1', type + ';charset=utf-8;charset=utf-8',
      [type, type]]) {
      const invalid = await fake(t, {types:{[op]:bad}});
      await assert.rejects(client(invalid).delegate(SKILL, {}), {
        code:op === 'accept' ? 'uncertain' : 'no-route',
      });
      assert.equal(invalid.seen.at(-1).op, op);
    }
  }
  const valid = await fake(t, {types:{
    card:'Application/JSON; charset="UTF-8"', propose:MIME + ';charset=utf-8',
    accept:MIME.toUpperCase() + '; CHARSET="utf-8"',
  }});
  assert.deepEqual((await client(valid).delegate(SKILL, {})).output, {value:'ok'});
});

test('pinned origins and per-origin credentials, secure by default', async t => {
  const {peer} = await fake(t);
  for (const origin of [peer.origin, 'http://localhost', 'https://a.test/path', 'https://a.test?x',
    'https://x:y@a.test', 'https://a.test#frag', 'file:///tmp', 'https://a.test:0']) {
    assert.throws(() => new Router([{origin, token: peer.token}]), {code: 'invalid-config'});
  }
  assert.throws(() => new Router([peer, {...peer, origin:'https://b.test'}],
    {allowLoopback:true}), {code: 'invalid-config'});
  assert.throws(() => new Router([{origin:'https://a.test', token: 'short'}]), {code: 'invalid-config'});
  const router = new Router([peer], {allowLoopback:true});
  assert.ok(!inspect(router).includes(peer.token) && !JSON.stringify(router).includes(peer.token));
});

test('only one provider receives input and the minimum authorised memory', async t => {
  const broad = await fake(t, {terms:{requiredContext:['district', 'language']}});
  const narrow = await fake(t, {terms:{requiredContext:['district'], priceMicros:1}});
  const input = {query:'pet-friendly café', nested:{site:'abc'}};
  const memory = {district:'West End', language:'en', session:'sensitive'};
  const policy = {allowedContext:['language','district'], maxPriceMicros:1, locale:'en-US'};
  const result = await client(broad, narrow).delegate(SKILL, input, {memory,policy});
  assert.equal(result.provider, narrow.peer.origin);
  assert.deepEqual(result.output, {value:input.query});
  assert.deepEqual(broad.seen.map(r => r.op), ['card','propose']);
  assert.deepEqual(narrow.seen.map(r => r.op), ['card','propose','accept']);
  assert.notEqual(broad.seen[1].message.messageId, narrow.seen[1].message.messageId);
  for (const {peer, seen} of [broad,narrow]) {
    assert.equal(seen[0].headers.authorization, undefined);
    assert.equal(seen[0].path, '/.well-known/agent-card.json');
    for (const {path,headers,body,message} of seen.slice(1)) {
      assert.equal(path, '/acp/message:send');
      assert.equal(headers.authorization, 'Bearer ' + peer.token);
      assert.equal(headers['content-type'], MIME);
      assert.equal(headers['a2a-version'], '1.0');
      assert.equal(headers['a2a-extensions'], EXTENSION);
      assert.equal(message.role, 'ROLE_USER');
      assert.deepEqual(message.extensions, [EXTENSION]);
      assert.ok(!body.includes('sensitive'));
    }
    assert.deepEqual(seen[1].data, {op:'propose', skill:SKILL, locale:'en-US', effect:'read',
      maxPriceMicros:1, maxRetentionSeconds:0, maxEtaMs:30000});
  }
  assert.equal(narrow.seen[2].message.messageId, result.messageId);
  assert.deepEqual(narrow.seen[2].data, {
    op:'accept', input, offerId:result.offer.offerId, context:{district:memory.district},
  });
});

test('ranks price, retention, ETA, then original order', async t => {
  const peers = await Promise.all([{priceMicros:2}, {retentionSeconds:2}, {etaMs:5}, {etaMs:1}, {etaMs:1}]
    .map(terms => fake(t,{terms})));
  const r = await client(...peers).delegate(SKILL, {}, {policy:{maxPriceMicros:2,maxRetentionSeconds:2}});
  assert.equal(r.provider, peers[3].peer.origin);
});

test('does not send credentials after a card mismatch or redirect', async t => {
  const peers = await Promise.all([
    card => card.capabilities.extensions.push({uri:'other', required:true}),
    card => card.capabilities.extensions[0].params.version = '0.2',
    card => card.supportedInterfaces[0].url = 'https://other.example/acp',
    card => card.skills[0].id = SKILL + '1',
  ].map(changeCard => fake(t,{changeCard})));
  const redirect = await fake(t,{intercept(_,res) {
    res.writeHead(302,{Location:peers[0].peer.origin + '/trap'}).end();
    return true;
  }});
  await assert.rejects(client(...peers, redirect).delegate(SKILL, {}), {code:'no-route'});
  for (const peer of [...peers,redirect]) assert.equal(peer.seen.length,1);
});

test('invalid, expired, uncorrelated, or excessive offers never reach accept', async t => {
  const invalid = [
    {effect:'write'},{locale:'en-GB'},{priceMicros:1},{etaMs:30001},{retentionSeconds:1},
    {expiresAt:now()},{expiresAt:now()+300},{etaMs:0.5},{requiredContext:['constructor']},
    {offerId:'invalid'},{extra:1},{inReplyTo:randomUUID()},
  ];
  const peers = await Promise.all(invalid.map(terms => fake(t,{terms})));
  for (const field of ['text','url','raw']) {
    peers.push(await fake(t,{changeReply(_,r){ r.message.parts[0][field] = 'mixed'; }}));
  }
  await assert.rejects(client(...peers).delegate(SKILL, {}), {code:'no-route'});
  assert.equal(peers.flatMap(p => p.accepted()).length, 0);
});

test('write approval must be explicit and bound to frozen snapshots', async t => {
  const provider = await fake(t,{terms:{requiredContext:['region']}});
  const router = client(provider);
  const input = {request:{amount:1}};
  const memory = {region:{zone:'riverside'}};
  const policy = {effect:'write', allowedContext:['region']};
  const opts = {memory,policy};
  await assert.rejects(router.delegate(SKILL, input, opts), {code:'approval-required'});
  await assert.rejects(router.delegate(SKILL, input, {...opts, approve:()=>1}), {code:'denied'});
  const promise = router.delegate(SKILL, input, {...opts, async approve(view) {
    assert.equal(view.provider, provider.peer.origin);
    assert.equal(view.offer.effect, 'write');
    assert.equal(view.input.request.amount, 1);
    assert.equal(view.context.region.zone, 'riverside');
    assert.throws(() => {view.input.request.amount=9;}, TypeError);
    assert.throws(() => {view.offer.etaMs=0;}, TypeError);
    return true;
  }});
  input.request.amount = 5;
  memory.region.zone = 'other';
  await promise;
  assert.equal(provider.accepted().length,1);
  assert.equal(provider.accepted()[0].data.input.request.amount,1);
  assert.equal(provider.accepted()[0].data.context.region.zone,'riverside');
});

test('rejects offers that expire during approval', async t => {
  const s = await fake(t);
  await assert.rejects(client(s).delegate(SKILL, {}, {approve(){
    t.mock.method(Date,'now',()=>Number.MAX_SAFE_INTEGER);
    return true;
  }}), {code:'expired'});
  assert.equal(s.accepted().length,0);
});

test('rejects duplicate offers even for concurrent attempts', async t => {
  const s = await fake(t,{terms:{offerId:randomUUID()}});
  const router = client(s);
  const all = await Promise.allSettled([router.delegate(SKILL, {}), router.delegate(SKILL, {})]);
  assert.equal(all.find(r => r.status === 'rejected').reason.code,'replay');
  assert.equal(s.accepted().length,1);
});

test('response loss after accept never triggers retry or failover', async t => {
  const primary = await fake(t,{intercept(op,res){
    if (op === 'accept') {res.destroy(); return true;}
  }});
  const backup = await fake(t);
  await assert.rejects(client(primary,backup).delegate(SKILL, {}), e => {
    assert.equal(e.code,'uncertain');
    assert.equal(e.provider,primary.peer.origin);
    assert.equal(e.offerId,primary.accepted()[0].data.offerId);
    assert.equal(e.messageId,primary.accepted()[0].message.messageId);
    return true;
  });
  assert.equal(primary.accepted().length,1);
  assert.equal(backup.accepted().length,0);
});

test('result must match offer and correlation', async t => {
  for (const changed of [{skill:'other.lookup.v1'},{priceMicros:1},{offerId:randomUUID()},
    {inReplyTo:randomUUID()},{output:'text'},{output:{x:Number.MAX_SAFE_INTEGER + 1}}]) {
    const p = await fake(t,{changeReply(op,_,payload){if (op==='accept') Object.assign(payload,changed);}});
    await assert.rejects(client(p).delegate(SKILL, {}), {code:'uncertain'});
  }
});

test('bounds untrusted I/O and rejects duplicate object keys', async t => {
  const peers = await Promise.all(['size','slow','duplicate'].map(mode => fake(t,{intercept(op,res){
    if (op !== 'propose') return;
    res.writeHead(200,{'Content-Type':MIME});
    if (mode === 'size') res.end(' '.repeat(1048577));
    if (mode === 'duplicate') res.end('{"a": 0, "\\u0061": 1}');
    if (mode === 'slow') res.write('{');
    return true;
  }})));
  await assert.rejects(new Router(peers.map(p=>p.peer), {allowLoopback:true, timeoutMs:250})
    .delegate(SKILL,{}), {code:'no-route'});
  assert.equal(peers.flatMap(p=>p.accepted()).length, 0);
});

test('rejects unsafe local inputs before disclosure, ignores unselected memory getters', async t => {
  const s = await fake(t);
  const router = client(s);
  let touched = false;
  const getter = {get secret(){ touched = true; return 'never'; }};
  for (const value of [NaN, Infinity, Number.MAX_SAFE_INTEGER+1, 0n, undefined, getter,
    '\ud800', new Date(), Array(2), {toJSON(){touched = true;}}]) {
    await assert.rejects(router.delegate(SKILL, {value}), {code:'invalid-request'});
  }
  assert.equal(s.seen.length, 0);
  await router.delegate(SKILL, {}, {memory:getter});
  assert.equal(touched, false);
});

test('peer policy intersects the task policy before input disclosure', async t => {
  const blocked = await fake(t);
  const limited = await fake(t,{terms:{requiredContext:['region']}});
  const keys = [];
  const router = new Router([{...blocked.peer, skills:[]}, {...limited.peer, contextKeys:keys}],
    {allowLoopback:true});
  keys.push('region');
  await assert.rejects(router.delegate(SKILL, {}, {
    memory:{region:'Old Town'}, policy:{allowedContext:['region']},
  }), e => {
    assert.equal(e.code, 'no-route');
    assert.deepEqual(e.decisions.map(d=>d.reason), ['peer-policy', 'context-denied']);
    return true;
  });
  assert.equal(blocked.seen.length,0);
  assert.equal(limited.accepted().length,0);
});

test('strict codec preserves punctuation and detects duplicate escaped keys', async () => {
  const {decode} = await import('../dist/wire.js');
  const sample = {punctuation:'\"{}:🦄', nested:[{x:'a:b'}]};
  assert.deepEqual(decode(Buffer.from(JSON.stringify(sample))), sample);
  assert.throws(() => decode(Buffer.from('{"foo":{"a": 0, "\\u0061": 1}}')));
});
