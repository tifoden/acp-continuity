// Generated with site/engine/build.mjs from sdk/typescript/src/index.ts.
import { discover, pin, send } from './ports.js';
import { check, encode, fresh, parseOffer, proposal, result, selectMemory, snapshot } from './wire.js';
export { EXTENSION } from './wire.js';
export class DelegationError extends Error {
    code;
    provider;
    offerId;
    messageId;
    decisions;
    constructor(code, provider, offerId, messageId, decisions) {
        super('ACP delegation failed (' + code + ')');
        this.code = code;
        this.provider = provider;
        this.offerId = offerId;
        this.messageId = messageId;
        this.decisions = decisions;
        this.name = 'DelegationError';
    }
}
function compare(a, b) {
    const x = a.offer, y = b.offer;
    // Stable sort preserves configured peer order on ties.
    return x.requiredContext.length - y.requiredContext.length || x.priceMicros - y.priceMicros
        || x.retentionSeconds - y.retentionSeconds || x.etaMs - y.etaMs;
}
function local(code, action) {
    try {
        return action();
    }
    catch {
        throw new DelegationError(code);
    }
}
export class Router {
    #peers;
    #timeout;
    #spent = new Map();
    constructor(peers, options = {}) {
        this.#peers = local('invalid-config', () => pin(peers, options.allowLoopback ?? false));
        this.#timeout = local('invalid-config', () => {
            const timeout = options.timeoutMs ?? 30000;
            check(Number.isSafeInteger(timeout) && timeout >= 1 && timeout <= 120000);
            return timeout;
        });
    }
    /** No authentication. A null skills list means the peer was unavailable or incompatible. */
    async discover() {
        return Promise.all(this.#peers.map(async (peer) => ({
            provider: peer.origin, skills: await discover(peer, this.#timeout).catch(() => null),
        })));
    }
    #claim(provider, offer) {
        const now = Date.now();
        for (const [key, expiry] of this.#spent)
            if (expiry <= now)
                this.#spent.delete(key);
        if (!fresh(offer))
            throw new DelegationError('expired');
        const key = provider + '/' + offer.offerId;
        if (this.#spent.has(key))
            throw new DelegationError('replay');
        if (this.#spent.size >= 4096)
            throw new DelegationError('capacity');
        this.#spent.set(key, now + 120000);
    }
    /** Discovers and negotiates in parallel. At most one accept is ever attempted. */
    async delegate(skill, input, options = {}) {
        const { desired, args, memory, approve } = local('invalid-request', () => {
            const { policy = {}, memory = {}, approve } = options;
            check(approve === undefined || typeof approve === 'function');
            return {
                desired: proposal(skill, policy),
                args: snapshot(input),
                memory: selectMemory(memory, policy.allowedContext ?? []),
                approve,
            };
        });
        if (desired.effect === 'write' && !approve)
            throw new DelegationError('approval-required');
        const quotes = await Promise.all(this.#peers.map(async (peer) => {
            if (peer.skills && !peer.skills.includes(skill))
                return 'peer-policy';
            try {
                if (!(await discover(peer, this.#timeout)).includes(skill))
                    return 'unavailable-or-unsupported';
                const offer = parseOffer(await send(peer, this.#timeout, encode(desired)), desired);
                if (typeof offer === 'string')
                    return offer;
                const allowed = offer.requiredContext.every(key => Object.hasOwn(memory, key) && (!peer.contextKeys || peer.contextKeys.includes(key)));
                return allowed ? { peer, offer } : 'context-denied';
            }
            catch {
                // Do not relay diagnostics, card metadata, or network error text to the caller.
                return 'invalid-or-unreachable';
            }
        }));
        const eligible = quotes.filter((q) => typeof q !== 'string' && fresh(q.offer));
        const best = eligible.sort(compare)[0];
        const decisions = quotes.map((quote, i) => ({
            provider: this.#peers[i].origin,
            reason: typeof quote === 'string' ? quote : quote === best ? 'selected'
                : eligible.includes(quote) ? 'eligible' : 'expired',
        }));
        if (!best)
            throw new DelegationError('no-route', undefined, undefined, undefined, decisions);
        const { peer, offer } = best;
        const provider = peer.origin;
        const context = selectMemory(memory, offer.requiredContext);
        const commit = local('invalid-request', () => encode({
            op: 'accept', offerId: offer.offerId, input: args, context,
        }));
        if (approve) {
            const view = Object.freeze({ provider, offer, input: args, context });
            try {
                check(await approve(view) === true);
            }
            catch {
                throw new DelegationError('denied');
            }
        }
        // Recheck expiry after approval. Reserve before any await or network I/O.
        this.#claim(provider, offer);
        try {
            const data = await send(peer, this.#timeout, commit);
            return { provider, offer, messageId: commit.id, output: result(data, offer), decisions };
        }
        catch {
            // A lost reply might mean the operation already ran.
            throw new DelegationError('uncertain', provider, offer.offerId, commit.id, decisions);
        }
    }
}
