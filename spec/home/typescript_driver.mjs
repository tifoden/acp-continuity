// Thin adapter to the compiled TypeScript SDK. Run only with the fixture harness.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const moduleUrl = process.argv[2] ? pathToFileURL(process.argv[2])
  : new URL('../../sdk/typescript/dist/index.js', import.meta.url);
const { Router, DelegationError } = await import(moduleUrl);
const task = JSON.parse(readFileSync(0, 'utf8'));
const home = new Router(task.peers, { allowLoopback: true, timeoutMs: 3000 });
const reviews = [];

async function run() {
  const options = { policy: task.policy, memory: task.memory };
  if (task.approval !== 'omit') {
    options.approve = view => {
      reviews.push(view);
      return task.approval === 'allow';
    };
  }
  try {
    const {provider, output, messageId, offer} = await home.delegate(task.skill, task.input, options);
    return {status: 'ok', provider, output, messageId, offerId: offer.offerId, reviews};
  } catch (error) {
    if (!(error instanceof DelegationError)) throw error;
    const { code, provider, offerId, messageId } = error;
    if (code === 'uncertain') return {status: code, provider, offerId, messageId, reviews};
    if (code === 'no-route') return {status: code, reviews};
    if (['approval-required', 'denied'].includes(code)) return {status: 'approval-required', reviews};
    throw error;
  }
}
console.log(JSON.stringify(await run()));
