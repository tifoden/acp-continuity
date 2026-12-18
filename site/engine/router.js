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
function budget(value) {
    if (value === undefined)
        return Infinity;
    check(Number.isSafeInteger(value) && value >= 1 && value <= 120000);
    return value;
}
function checkTime(deadline) {
    if (performance.now() >= deadline)
        throw new DelegationError('deadline');
}
async function before(deadline, action) {
    if (deadline === Infinity)
        return action();
    checkTime(deadline);
    let timer;
    try {
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new DelegationError('deadline')), Math.ceil(deadline - performance.now()));
        });
        const value = await Promise.race([action(), timeout]);
        checkTime(deadline);
        return value;
    }
    finally {
        clearTimeout(timer);
    }
}
async function collect(peers, deadline, totalDeadline, first, quote) {
    const controller = new AbortController();
    const quotes = new Array(peers.length);
    let skipped = 'quote-timeout';
    try {
        await before(deadline, () => new Promise((resolve, reject) => {
            let pending = peers.length;
            peers.forEach((peer, i) => {
                quote(peer, controller.signal).then(value => {
                    if (controller.signal.aborted || performance.now() >= deadline)
                        return;
                    quotes[i] = value;
                    if (first && typeof value !== 'string' && fresh(value.offer)) {
                        skipped = 'not-awaited';
                        controller.abort();
                        resolve();
                    }
                    else if (--pending === 0)
                        resolve();
                }).catch(reject);
            });
        }));
    }
    catch (error) {
        // Preserve a total timeout even if the timer fires just before the next clock tick.
        if (deadline === totalDeadline || !(error instanceof DelegationError && error.code === 'deadline'))
            throw error;
    }
    finally {
        controller.abort();
    }
    return peers.map((_, i) => quotes[i] ?? skipped);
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
export * from './signed.js';
import { SignedRouter } from './signed.js';
export class Router {
    static signed(...args) { return new SignedRouter(...args); }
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
        const start = performance.now();
        const { desired, args, memory, approve, deadline, quoteEnd, first } = local('invalid-request', () => {
            const { policy = {}, memory = {}, approve, firstAcceptable = false } = options;
            check(approve === undefined || typeof approve === 'function');
            check(typeof firstAcceptable === 'boolean');
            const deadline = start + budget(options.totalTimeoutMs);
            return {
                deadline, first: firstAcceptable,
                quoteEnd: Math.min(deadline, start + budget(options.quoteTimeoutMs)),
                desired: proposal(skill, policy),
                args: snapshot(input),
                memory: selectMemory(memory, policy.allowedContext ?? []),
                approve,
            };
        });
        if (desired.effect === 'write' && !approve)
            throw new DelegationError('approval-required');
        const quotes = await collect(this.#peers, quoteEnd, deadline, first, async (peer, signal) => {
            if (peer.skills && !peer.skills.includes(skill))
                return 'peer-policy';
            try {
                if (!(await discover(peer, this.#timeout, signal)).includes(skill))
                    return 'unavailable-or-unsupported';
                signal.throwIfAborted();
                checkTime(quoteEnd);
                const offer = parseOffer(await send(peer, this.#timeout, encode(desired), signal), desired);
                if (typeof offer === 'string')
                    return offer;
                const allowed = offer.requiredContext.every(key => Object.hasOwn(memory, key) && (!peer.contextKeys || peer.contextKeys.includes(key)));
                return allowed ? { peer, offer } : 'context-denied';
            }
            catch {
                // Do not relay diagnostics, card metadata, or network error text to the caller.
                return 'invalid-or-unreachable';
            }
        });
        checkTime(deadline);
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
                check(await before(deadline, () => approve(view)) === true);
            }
            catch (error) {
                if (error instanceof DelegationError && error.code === 'deadline')
                    throw new DelegationError('deadline');
                throw new DelegationError('denied');
            }
        }
        // Recheck expiry after approval. Reserve before any await or network I/O.
        checkTime(deadline);
        this.#claim(provider, offer);
        const controller = new AbortController();
        try {
            return await before(deadline, async () => {
                const data = await send(peer, this.#timeout, commit, controller.signal);
                return { provider, offer, messageId: commit.id, output: result(data, offer), decisions };
            });
        }
        catch {
            // A lost reply might mean the operation already ran.
            throw new DelegationError('uncertain', provider, offer.offerId, commit.id, decisions);
        }
        finally {
            controller.abort();
        }
    }
}
