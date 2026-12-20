import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import { once } from 'node:events';
import { checkOrigin, mediaType, validToken } from './transport.js';
import { bounded, check, decode, encode, exact, EXTENSION, keyList, LIMIT, parseRequest,
  proposal, snapshot, type JsonObject } from './wire.js';

export interface Call {
  readonly principal: string;
  readonly skill: string;
  readonly locale: string;
  readonly offerId: string;
  readonly messageId: string;
}

export interface ReadSkill {
  id: string;
  description: string;
  effect?: 'read';
  locales?: readonly string[];
  requiredContext?: readonly string[];
  priceMicros?: number;
  retentionSeconds?: number;
  etaMs?: number;
  validateInput?: (input: JsonObject, context: JsonObject) => boolean;
  validateOutput?: (output: JsonObject) => boolean;
  handler: (input: JsonObject, context: JsonObject, call: Call) => JsonObject | Promise<JsonObject>;
}

export interface ProviderOptions {
  name: string;
  skills: readonly ReadSkill[];
  credentials: readonly {token: string; principal: string; skills: readonly string[]}[];
  ttlSeconds?: number;
  capacity?: number;
}

// Internal CLI only. Keep the public Provider read-only and never accept
// effect escalation via an option on a caller-supplied skill.
const writes = new WeakSet<ReadSkill>();
export function reviewedWrite(source: ReadSkill) {
  writes.add(source);
  return source;
}

function configure(source: ReadSkill) {
  const { id, description, effect = 'read', locales = ['en'], requiredContext = [],
    priceMicros = 0, retentionSeconds = 0, etaMs = 100, handler, validateInput, validateOutput } = source;
  check(typeof description === 'string' && description && typeof handler === 'function');
  check(effect === 'read' && Array.isArray(locales) && locales.length);
  for (const locale of locales) {
    check(typeof locale === 'string');
    proposal(id, {locale});
  }
  keyList(requiredContext);
  check(bounded(priceMicros) && bounded(retentionSeconds) && bounded(etaMs));
  check(validateInput === undefined || typeof validateInput === 'function');
  check(validateOutput === undefined || typeof validateOutput === 'function');
  return Object.freeze({id, effect: writes.has(source) ? "write" : "read", description, locales: [...locales], requiredContext: [...requiredContext],
    priceMicros, retentionSeconds, etaMs, handler, validateInput, validateOutput});
}

type Skill = ReturnType<typeof configure>;
type Account = {principal: string; grants: Set<string>};
type Reservation = {account: Account; skill: Skill; locale: string; expiresAt: number};
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const MIME = 'application/a2a+json';

class Refusal extends Error {
  constructor(readonly status: number, readonly reason: string) { super(reason); }
}

function header(req: IncomingMessage, name: string) {
  const values = req.headersDistinct[name] ?? [];
  check(values.length <= 1);
  return values[0] ?? '';
}

async function read(req: IncomingMessage) {
  if (Number(header(req, 'content-length')) > LIMIT) throw new Refusal(413, 'TOO_LARGE');
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    n += chunk.length;
    if (n > LIMIT) throw new Refusal(413, 'TOO_LARGE');
    chunks.push(chunk);
  }
  check(req.complete);
  return parseRequest(decode(Buffer.concat(chunks)));
}

/** Single-process read provider. Each credential receives explicit skill grants. */
export class Provider {
  readonly #name: string;
  readonly #skills = new Map<string, Skill>();
  readonly #accounts = new Map<string, Account>();
  readonly #pending = new Map<string, Reservation>();
  readonly #ttl: number;
  readonly #capacity: number;

  constructor({name, skills, credentials, ttlSeconds = 60, capacity = 4096}: ProviderOptions) {
    check(typeof name === 'string' && name && Array.isArray(skills) && skills.length);
    check(Number.isInteger(ttlSeconds) && ttlSeconds >= 1 && ttlSeconds <= 120);
    check(Number.isSafeInteger(capacity) && capacity > 0);
    this.#name = name;
    this.#ttl = ttlSeconds;
    this.#capacity = capacity;
    for (const source of skills) {
      const skill = configure(source);
      check(!this.#skills.has(skill.id));
      this.#skills.set(skill.id, skill);
    }
    check(Array.isArray(credentials) && credentials.length);
    for (const {token, principal, skills: allowed} of credentials) {
      check(validToken(token) && !this.#accounts.has(digest(token)));
      check(typeof principal === 'string' && principal && Array.isArray(allowed));
      for (const id of allowed) check(this.#skills.has(id));
      this.#accounts.set(digest(token), {principal, grants:new Set(allowed)});
    }
  }

  #card(origin: string) {
    const card = snapshot({
      name:this.#name, version:'0.4.0-draft.2', description:'ACP Continuity provider',
      supportedInterfaces:[{url:origin + '/acp',protocolBinding:'HTTP+JSON',protocolVersion:'1.0'}],
      capabilities:{extensions:[{uri:EXTENSION, required:true, params:{version:'0.1'}}]},
      securitySchemes:{access:{httpAuthSecurityScheme:{scheme:'Bearer'}}},
      securityRequirements:[{schemes:{access:{list:[]}}}],
      defaultInputModes:['application/json'], defaultOutputModes:['application/json'],
      skills:[...this.#skills.values()].map(s => ({
        id:s.id, name:s.id, description:s.description, tags:[s.effect, ...s.locales],
      })),
    });
    const body = Buffer.from(JSON.stringify(card));
    check(body.length <= LIMIT);
    return body;
  }

  async #dispatch(req: IncomingMessage) {
    const auth = header(req,'authorization');
    const token = /^Bearer /i.test(auth) ? auth.slice(7) : '';
    const account = validToken(token) && this.#accounts.get(digest(token));
    if (!account) throw new Refusal(401, 'UNAUTHENTICATED');
    if (header(req,'a2a-version') !== '1.0') throw new Refusal(400, 'VERSION_NOT_SUPPORTED');
    if (header(req,'a2a-extensions') !== EXTENSION) throw new Refusal(400, 'EXTENSION_SUPPORT_REQUIRED');
    if (!mediaType(header(req,'content-type'), MIME) ||
      header(req,'content-encoding')) throw new Refusal(415, 'UNSUPPORTED_MEDIA_TYPE');

    const data = await read(req);
    const reply = (payload: JsonObject) => encode({...payload, inReplyTo:data.messageId}, 'ROLE_AGENT').body;
    const now = Math.floor(Date.now()/1000);
    if (data.op === 'propose') {
      const decline = (reason: string) => reply({op:'decline', reason});
      const skill = this.#skills.get(data.skill);
      if (!skill || !account.grants.has(data.skill)) return decline('skill');
      if (!skill.locales.includes(data.locale)) return decline('locale');
      if (data.effect !== skill.effect) return decline('effect');
      if (skill.priceMicros > data.maxPriceMicros) return decline('price');
      if (skill.retentionSeconds > data.maxRetentionSeconds) return decline('retention');
      if (skill.etaMs > data.maxEtaMs) return decline('latency');
      if (this.#pending.size >= this.#capacity) {
        for (const [id,r] of this.#pending) if (r.expiresAt <= now) this.#pending.delete(id);
        if (this.#pending.size >= this.#capacity) return decline('busy');
      }
      const offerId = randomUUID(), expiresAt = now + this.#ttl;
      this.#pending.set(offerId,{account, skill, locale:data.locale, expiresAt});
      return reply({op:'offer', offerId, expiresAt, skill:skill.id, locale:data.locale, effect:skill.effect,
        priceMicros:skill.priceMicros, retentionSeconds:skill.retentionSeconds, etaMs:skill.etaMs,
        requiredContext:skill.requiredContext});
    }

    const {offerId, input, context, messageId} = data;
    const hold = this.#pending.get(offerId);
    if (!hold || hold.account !== account || hold.expiresAt <= now || hold.expiresAt > now + 120)
      throw new Refusal(404, 'OFFER_UNAVAILABLE');
    const {skill, locale} = hold;
    exact(context, skill.requiredContext);
    // No await between lookup and deletion. Claim before running any user code.
    this.#pending.delete(offerId);
    if (skill.validateInput) check(skill.validateInput(input,context) === true);
    try {
      const call = Object.freeze({principal:account.principal, skill:skill.id, locale, offerId, messageId});
      const handler = skill.handler;
      const output = snapshot(await handler(input, context, call));
      if (skill.validateOutput) check(skill.validateOutput(output) === true);
      return reply({op:'result', offerId, skill:skill.id, priceMicros:skill.priceMicros, output});
    } catch {
      throw new Refusal(502, 'EXECUTION_FAILED');
    }
  }

  /** Mount at the origin root. Configure the advertised URL independently of request headers. */
  handler(origin: string, options: {allowLoopback?:boolean} = {}): RequestListener {
    checkOrigin(origin, options.allowLoopback === true);
    const card = this.#card(origin);
    return async (req, res) => {
      res.setHeader('Cache-Control','no-store');
      try {
        if (req.method === 'GET' && req.url === '/.well-known/agent-card.json') {
          res.writeHead(200,{'Content-Type':'application/json'}).end(card);
          return;
        }
        if (req.method !== 'POST' || req.url !== '/acp/message:send') throw new Refusal(404,'NOT_FOUND');
        const body = await this.#dispatch(req);
        res.writeHead(200,{'Content-Type':MIME}).end(body);
      } catch (error) {
        if (res.destroyed || res.headersSent) return;
        const {status,reason} = error instanceof Refusal ? error : new Refusal(400,'INVALID_REQUEST');
        if (status === 401) res.setHeader('WWW-Authenticate','Bearer');
        if (!req.complete) res.setHeader('Connection','close');
        const domain = ['VERSION_NOT_SUPPORTED','EXTENSION_SUPPORT_REQUIRED'].includes(reason)
          ? 'a2a-protocol.org' : 'acp-continuity';
        res.writeHead(status,{'Content-Type':MIME}).end(JSON.stringify({error:{
          code:status, message:reason, details:[{'@type':'type.googleapis.com/google.rpc.ErrorInfo',reason,domain}],
        }}));
      }
    };
  }
}

/** Start an ephemeral IPv4 loopback HTTP server for development. */
export async function serve(provider: Provider, port = 0) {
  const server = createServer({requestTimeout:15000,headersTimeout:10000});
  server.listen(port, '127.0.0.1');
  await once(server,'listening');
  try {
    const address = server.address();
    check(address && typeof address === 'object');
    const origin = 'http://127.0.0.1:' + address.port;
    server.on('request',provider.handler(origin,{allowLoopback:true}));
    return {origin, close:() => new Promise<void>(resolve => server.close(() => resolve()))};
  } catch (error) {
    server.close();
    throw error;
  }
}
