import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { Provider, serve, Router, EXTENSION } from '../dist/index.js';
import { encode, proposal } from '../dist/wire.js';

const id = 'org.example.lookup.v1';
const alice = randomUUID(), bob = randomUUID(), unlinked = randomUUID();

test('accepts only bare media types or a single UTF-8 charset on requests', async t => {
  const {origin} = await fixture(t);
  const mime = 'application/a2a+json';
  for (const [type, status] of [
    [mime.toUpperCase() + '; Charset="UTF-8"', 200],
    [mime + '; charset=utf-8', 200],
    [mime + '; charset=iso-8859-1', 415],
    [mime + '; charset=UTF-8; charset=UTF-8', 415],
    [mime + '; profile=anything', 415],
    [[mime,mime], 400],
  ]) {
    const code = await new Promise((resolve, reject) => {
      const req = request(origin + '/acp/message:send', {
        method:'POST', agent:false,
        headers:{'Authorization':'Bearer ' + alice, 'A2A-Version':'1.0',
          'A2A-Extensions':EXTENSION, 'Content-Type':type},
      }, res => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end(encode(proposal(id,{})).body);
    });
    assert.equal(code, status);
  }
});
function provider(skill = {}, opts = {}) {
  return new Provider({
    name:'Lookup',
    skills:[{id, description:'Lookup', handler: input => input, ...skill}],
    credentials:[
      {token:alice, principal:'alice', skills:[id]},
      {token:bob, principal:'bob', skills:[id]},
      {token:unlinked, principal:'other', skills:[]},
    ],
    ...opts,
  });
}

async function fixture(t, skill, opts) {
  const server = await serve(provider(skill, opts));
  t.after(server.close);
  const post = async (payload, token = alice) => {
    const res = await fetch(server.origin + '/acp/message:send', {
      method:'POST', body:encode(payload).body,
      headers:{'Authorization':'Bearer ' + token, 'A2A-Version':'1.0', 'A2A-Extensions':EXTENSION,
        'Content-Type':'application/a2a+json', Accept:'application/a2a+json'},
    });
    const body = await res.json();
    return {status:res.status, data:body.message?.parts[0].data, error:body.error};
  };
  const quote = (policy = {}, token) => post(proposal(id, policy),token);
  const accept = (offerId, token) => post({op:'accept', offerId, input:{query:'Old Town'}, context:{}},token);
  return {post,quote,accept,origin:server.origin};
}

test('Node router and provider exchange scoped data, terms and reconciliation IDs', async t => {
  let seen;
  const {origin} = await fixture(t, {
    locales:['en-US'], requiredContext:['district'], priceMicros:5,
    validateInput: (i,c) => typeof i.query === 'string' && typeof c.district === 'string',
    async handler(i,c,call) { seen = call; return {q:i.query,area:c.district}; },
    validateOutput:o => typeof o.q === 'string',
  });
  const home = new Router([{origin,token:alice}], {allowLoopback:true});
  const result = await home.delegate(id, {query:'café'}, {
    memory:{district:'Riverside',unrelated:'private'},
    policy:{locale:'en-US',maxPriceMicros:5,allowedContext:['district']},
  });
  assert.deepEqual(result.output,{q:'café',area:'Riverside'});
  assert.deepEqual(seen,{principal:'alice',skill:id,locale:'en-US',
    offerId:result.offer.offerId,messageId:result.messageId});
});

test('a credential cannot redeem another offer or bypass grants, even on concurrent accepts', async t => {
  let calls = 0;
  const {quote,accept} = await fixture(t, {async handler(i){ calls++; await Promise.resolve(); return i; }});
  assert.equal((await quote({},unlinked)).data.reason,'skill');
  assert.equal((await quote({},randomUUID())).status,401);
  const {data} = await quote();
  assert.equal((await accept(data.offerId,bob)).status,404);
  const all = await Promise.all([accept(data.offerId),accept(data.offerId)]);
  assert.deepEqual(all.map(r=>r.status).sort(),[200,404]);
  assert.equal(calls,1);
});

test('expired reservations release capacity and cannot execute', async t => {
  const {quote,accept} = await fixture(t, {}, {capacity:1,ttlSeconds:10});
  const {data} = await quote();
  assert.equal((await quote()).data.reason,'busy');
  t.mock.method(Date,'now',()=>data.expiresAt*1000);
  assert.equal((await accept(data.offerId)).status,404);
  assert.equal((await quote()).data.op,'offer');
});

test('wire and skill validation fail closed and the read provider declines writes', async t => {
  let calls = 0;
  assert.throws(()=>provider({effect:'write'}));
  const {post,quote,accept} = await fixture(t, {validateInput:()=>false,handler(){calls++; return {};}});
  assert.equal((await quote({effect:'write'})).data.reason,'effect');
  assert.equal((await post({...proposal(id,{}),input:{}})).status,400);
  const {data} = await quote();
  assert.equal((await accept(data.offerId)).status,400);
  assert.equal((await accept(data.offerId)).status,404);
  assert.equal(calls,0);
});

test('connector failures suppress details and leave no redeemable offer', async t => {
  const {quote,accept} = await fixture(t,{handler(){throw new Error('do not forward');}});
  const {data} = await quote();
  const failure = await accept(data.offerId);
  assert.equal(failure.status,502);
  assert.ok(!JSON.stringify(failure).includes('do not forward'));
  assert.equal((await accept(data.offerId)).status,404);
});
