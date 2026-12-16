import { randomUUID } from 'node:crypto';

export type Json = boolean | null | number | string | readonly Json[] | JsonObject;
export type JsonObject = { readonly [key: string]: Json };

export const EXTENSION = 'urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9';
export const LIMIT = 1_048_576;
const SKILL = /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+\.v[1-9][0-9]*$/;
const KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const LOCALE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const REASONS = ['skill', 'locale', 'effect', 'price', 'retention', 'latency', 'busy'];

export interface Policy {
  locale?: string;
  effect?: 'read' | 'write';
  maxPriceMicros?: number;
  maxRetentionSeconds?: number;
  maxEtaMs?: number;
  allowedContext?: readonly string[];
}

export interface Offer {
  readonly op: 'offer';
  readonly inReplyTo: string;
  readonly offerId: string;
  readonly skill: string;
  readonly locale: string;
  readonly effect: 'read' | 'write';
  readonly priceMicros: number;
  readonly retentionSeconds: number;
  readonly etaMs: number;
  readonly requiredContext: readonly string[];
  readonly expiresAt: number;
}

export function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid ACP data');
}

export function object(v: unknown): v is JsonObject {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function exact(value: JsonObject, keys: string[]) {
  check(Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k)));
}

export function bounded(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 2147483647;
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

export function keyList(keys: unknown): asserts keys is readonly string[] {
  check(Array.isArray(keys) && keys.length <= 32 && new Set(keys).size === keys.length);
  for (const key of keys) check(matches(key, KEY));
}

// Count JSON members before and after parsing to catch duplicate keys, even
// when two spellings use different escape sequences for the same character.
function countMembers(text: string) {
  let quoted = false, n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (quoted && c === '\\') i++;
    else if (!quoted && c === ':') n++;
  }
  return n;
}

function validString(value: string) {
  check(value.length <= LIMIT && !/[\ud800-\udfff]/u.test(value));
}

// Snapshot only plain JSON data. Don't invoke toJSON(), getters or inherited
// properties. Freeze nested data so approval cannot change what gets sent.
export function snapshot(value: unknown, memberCount?: number): JsonObject {
  let remaining = LIMIT, members = 0;
  function copy(v: unknown, depth: number): Json {
    check(depth <= 64 && --remaining >= 0);
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'string') {
      validString(v);
      remaining -= v.length;
      check(remaining >= 0);
      return v;
    }
    if (typeof v === 'number') {
      check(Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v)));
      return v;
    }
    check(v && typeof v === 'object');
    const get = (key: string) => {
      const descriptor = Object.getOwnPropertyDescriptor(v, key);
      check(descriptor?.enumerable && 'value' in descriptor);
      return copy(descriptor.value, depth + 1);
    };
    if (Array.isArray(v)) {
      check(v.length <= remaining && Object.keys(v).length === v.length);
      return Object.freeze(Array.from({length: v.length}, (_, i) => get(String(i))));
    }
    check(Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
    const entries = Object.keys(v).map(k => {
      validString(k);
      remaining -= k.length;
      members++;
      return [k, get(k)] as const;
    });
    return Object.freeze(Object.fromEntries(entries));
  }
  check(object(value));
  const result = copy(value, 0);
  check(object(result) && (memberCount === undefined || members === memberCount));
  return result;
}

export function decode(bytes: Buffer) {
  const text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  return snapshot(JSON.parse(text), countMembers(text));
}

export function validSkill(skill: unknown): skill is string {
  return matches(skill, SKILL) && skill.length <= 128;
}

export function proposal(skill: string, policy: Policy) {
  const { locale = 'en', effect = 'read', maxPriceMicros = 0,
    maxRetentionSeconds = 0, maxEtaMs = 30000 } = policy;
  check(validSkill(skill));
  check(matches(locale, LOCALE) && (effect === 'read' || effect === 'write'));
  check(bounded(maxPriceMicros) && bounded(maxRetentionSeconds) && bounded(maxEtaMs));
  return { op: 'propose', skill, locale, effect, maxPriceMicros, maxRetentionSeconds, maxEtaMs };
}

export function selectMemory(memory: JsonObject, keys: readonly string[]) {
  keyList(keys);
  check(object(memory));
  const entries = keys.filter(k => Object.hasOwn(memory, k)).map(k => {
    const descriptor = Object.getOwnPropertyDescriptor(memory, k);
    check(descriptor?.enumerable && 'value' in descriptor);
    return [k, descriptor.value] as const;
  });
  return snapshot(Object.fromEntries(entries));
}

export function skills(card: JsonObject, origin: string): readonly string[] {
  check(Array.isArray(card.supportedInterfaces) && card.supportedInterfaces.some(
    i => object(i) && i.url === origin + '/acp' && i.protocolBinding === 'HTTP+JSON'
      && i.protocolVersion === '1.0'));
  check(object(card.capabilities));
  const extensions = card.capabilities.extensions;
  check(Array.isArray(extensions));
  let supported = false;
  for (const e of extensions) {
    check(object(e) && typeof e.uri === 'string');
    if (e.uri === EXTENSION) {
      check(!supported && e.required === true && object(e.params) && e.params.version === '0.1');
      supported = true;
    } else {
      check(e.required === undefined || e.required === false);
    }
  }
  check(supported && Array.isArray(card.skills));
  const ids = card.skills.map(s => {
    check(object(s) && typeof s.id === 'string');
    return s.id;
  });
  check(ids.length && new Set(ids).size === ids.length);
  return ids.filter(validSkill);
}

export function encode(data: JsonObject, role: 'ROLE_USER' | 'ROLE_AGENT' = 'ROLE_USER') {
  const id = randomUUID();
  const body = Buffer.from(JSON.stringify(snapshot({ message: {
    messageId: id, role, extensions: [EXTENSION],
    parts: [{mediaType: 'application/json', data}],
  }})));
  check(body.length <= LIMIT);
  return { id, body };
}

function unpack(response: JsonObject, role: 'ROLE_USER' | 'ROLE_AGENT') {
  const m = response.message;
  check(!Object.hasOwn(response, 'task') && object(m) && matches(m.messageId, UUID));
  check(m.role === role && Array.isArray(m.extensions)
    && m.extensions.length === 1 && m.extensions[0] === EXTENSION);
  check(Array.isArray(m.parts) && m.parts.length === 1);
  const part = m.parts[0];
  check(object(part) && part.mediaType === 'application/json' && object(part.data));
  check(!['text', 'url', 'raw'].some(field => Object.hasOwn(part, field)));
  return { messageId: m.messageId, data: part.data };
}

export function reply(response: JsonObject, id: string) {
  const {messageId, data} = unpack(response, 'ROLE_AGENT');
  check(messageId !== id && data.inReplyTo === id);
  return data;
}

export function parseRequest(body: JsonObject) {
  const {messageId, data} = unpack(body, 'ROLE_USER');
  if (data.op === 'propose') {
    exact(data, ['op','skill','locale','effect','maxPriceMicros','maxRetentionSeconds','maxEtaMs']);
    check(validSkill(data.skill) && matches(data.locale, LOCALE));
    check(data.effect === 'read' || data.effect === 'write');
    check(bounded(data.maxPriceMicros) && bounded(data.maxRetentionSeconds) && bounded(data.maxEtaMs));
    return {messageId, op: 'propose' as const, skill: data.skill, locale: data.locale,
      effect: data.effect, maxPriceMicros: data.maxPriceMicros,
      maxRetentionSeconds: data.maxRetentionSeconds, maxEtaMs: data.maxEtaMs};
  }
  exact(data, ['op','offerId','input','context']);
  check(data.op === 'accept' && matches(data.offerId, UUID) && object(data.input) && object(data.context));
  keyList(Object.keys(data.context));
  return {messageId, op: 'accept' as const, offerId: data.offerId, input: data.input, context: data.context};
}

export function fresh(offer: Offer) {
  const now = Math.floor(Date.now() / 1000);
  return Number.isSafeInteger(offer.expiresAt) && offer.expiresAt > now && offer.expiresAt <= now + 120;
}

export function parseOffer(data: JsonObject, desired: ReturnType<typeof proposal>): Offer | string {
  if (data.op === 'decline') {
    exact(data, ['op', 'inReplyTo', 'reason']);
    check(typeof data.reason === 'string' && REASONS.includes(data.reason));
    return 'declined-' + data.reason;
  }
  exact(data, ['op', 'inReplyTo', 'offerId', 'skill', 'locale', 'effect', 'priceMicros',
    'retentionSeconds', 'etaMs', 'requiredContext', 'expiresAt']);
  check(data.op === 'offer' && matches(data.offerId, UUID));
  check(data.skill === desired.skill && data.locale === desired.locale && data.effect === desired.effect);
  check(bounded(data.priceMicros) && data.priceMicros <= desired.maxPriceMicros);
  check(bounded(data.retentionSeconds) && data.retentionSeconds <= desired.maxRetentionSeconds);
  check(bounded(data.etaMs) && data.etaMs <= desired.maxEtaMs);
  keyList(data.requiredContext);
  const offer = data as unknown as Offer;
  check(fresh(offer));
  return offer;
}

export function result(data: JsonObject, offer: Offer) {
  exact(data, ['op', 'inReplyTo', 'offerId', 'skill', 'priceMicros', 'output']);
  check(data.op === 'result' && data.offerId === offer.offerId && data.skill === offer.skill
    && data.priceMicros === offer.priceMicros && object(data.output));
  return data.output;
}
