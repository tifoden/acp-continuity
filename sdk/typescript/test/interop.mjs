import assert from 'node:assert/strict';
import { Router } from '../dist/index.js';

const origin = process.env.ACP_ORIGIN;
const token = process.env.ACP_TOKEN;
const skill = 'org.example.district.lookup.v1';
const router = new Router([{origin, token}], {allowLoopback: true, timeoutMs: 2000});
assert.deepEqual(await router.discover(), [{provider: origin, skills: [skill]}]);
const input = {query: 'quiet café'};
const memory = {district: 'Riverside', unrelated: 'stays here'};
const policy = {locale: 'en-US', allowedContext: ['district']};

// First the locale is declined. Next the local context policy blocks disclosure.
await assert.rejects(router.delegate(skill, input), {code: 'no-route'});
await assert.rejects(router.delegate(skill, input, {memory, policy: {locale: 'en-US'}}),
  {code: 'no-route'});
const result = await router.delegate(skill, input, {memory, policy});
assert.equal(result.provider, origin);
assert.deepEqual(result.output, {value: input.query, area: memory.district});
