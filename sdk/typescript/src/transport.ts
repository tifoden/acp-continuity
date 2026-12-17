import * as http from 'node:http';
import * as https from 'node:https';
import { check, decode, EXTENSION, keyList, LIMIT, reply, skills, validSkill, type JsonObject } from './wire.js';

export type Peer = Readonly<{
  origin: string;
  token: string;
  skills?: readonly string[];
  contextKeys?: readonly string[];
}>;
const MIME = 'application/a2a+json';

export function mediaType(value: string | undefined, expected: string) {
  if (value === undefined) return false;
  const match = /^[ \t]*([^ \t;]+)(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?[ \t]*$/i.exec(value);
  return match?.[1]?.toLowerCase() === expected;
}

export function checkOrigin(origin: string, allowLoopback: boolean) {
  const url = new URL(origin);
  check(typeof origin === 'string' && url.origin === origin && url.port !== '0');
  check(url.protocol === 'https:' || (url.protocol === 'http:' && allowLoopback === true
    && ['127.0.0.1','[::1]'].includes(url.hostname)));
}

export function validToken(token: string) {
  return typeof token === 'string' && token.length <= 4096 && /^[a-zA-Z0-9._~+/-]{16,}={0,2}$/.test(token);
}

export function pin(peers: readonly Peer[], allowLoopback: boolean): Peer[] {
  check(Array.isArray(peers) && peers.length > 0 && peers.length <= 64);
  const origins = new Set<string>(), tokens = new Set<string>();
  return Array.from(peers, (source: Peer) => {
    check(Object.keys(source).every(k => ['origin','token','skills','contextKeys'].includes(k)));
    const {origin, token, skills, contextKeys} = source;
    checkOrigin(origin, allowLoopback);
    check(!origins.has(origin) && validToken(token) && !tokens.has(token));
    origins.add(origin);
    tokens.add(token);
    if (skills !== undefined) check(Array.isArray(skills) && skills.every(validSkill));
    if (contextKeys !== undefined) keyList(contextKeys);
    return {
      origin, token,
      ...(skills === undefined ? {} : {skills: [...skills]}),
      ...(contextKeys === undefined ? {} : {contextKeys: [...contextKeys]}),
    };
  });
}

// One request per socket. No redirects, transparent retries or card-specified URLs.
function request(peer: Peer, timeoutMs: number, body?: Buffer, signal?: AbortSignal): Promise<JsonObject> {
  const url = new URL(peer.origin + (body ? '/acp/message:send' : '/.well-known/agent-card.json'));
  const client = url.protocol === 'https:' ? https : http;
  const mime = body ? MIME : 'application/json';
  const headers: http.OutgoingHttpHeaders = { Accept: mime };
  if (body) Object.assign(headers, {
    'A2A-Version': '1.0', 'A2A-Extensions': EXTENSION, Authorization: 'Bearer ' + peer.token,
    'Content-Type': mime, 'Content-Length': body.length,
  });
  return new Promise((resolve, reject) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const req = client.request(url, {
      method: body ? 'POST' : 'GET', headers, agent: false, rejectUnauthorized: true,
      maxHeaderSize: 16 * 1024, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    req.on('error', reject);
    req.once('response', async res => {
      try {
        const types = res.headersDistinct['content-type'];
        check(res.statusCode === 200 && types?.length === 1 && mediaType(types[0], mime));
        check(!res.headers['content-encoding'] || res.headers['content-encoding'] === 'identity');
        check(Number(res.headers['content-length'] ?? 0) <= LIMIT);
        const chunks: Buffer[] = [];
        let length = 0;
        for await (const chunk of res) {
          length += chunk.length;
          check(length <= LIMIT);
          chunks.push(chunk);
        }
        check(res.complete);
        resolve(decode(Buffer.concat(chunks)));
      } catch (error) {
        res.destroy();
        reject(error);
      }
    });
    req.end(body);
  });
}

export async function discover(peer: Peer, timeoutMs: number, signal?: AbortSignal) {
  const ids = skills(await request(peer, timeoutMs, undefined, signal), peer.origin);
  return ids.filter(id => peer.skills === undefined || peer.skills.includes(id));
}

export async function send(peer: Peer, timeoutMs: number, message: {body: Buffer, id: string}, signal?: AbortSignal) {
  return reply(await request(peer, timeoutMs, message.body, signal), message.id);
}
