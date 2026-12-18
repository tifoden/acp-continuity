// Trusted host factories for two non-negotiating read transports.
// The host pins each authorized skill and owns OAuth / DPoP / session rotation.
import { check } from "../../site/engine/wire.js";
import { receive } from "./native.mjs";

function endpoint(value, loopback) {
  const url = new URL(value);
  check(
    (url.protocol === "https:" ||
      (loopback && url.protocol === "http:" && url.hostname === "127.0.0.1")) &&
      !url.username &&
      !url.password &&
      !url.hash &&
      !url.search,
  );
  return url;
}
const options = () => ({
  redirect: "error",
  signal: AbortSignal.timeout(10000),
  credentials: "omit",
  cache: "no-store",
});

export function a2aRead({ base, authorize, loopback = false }) {
  const url =
    endpoint(base, loopback).href.replace(/\/$/, "") + "/message:send";
  return async (subject) => {
    const messageId = crypto.randomUUID();
    const mime = "application/a2a+json";
    const response = await fetch(url, {
      ...options(),
      method: "POST",
      headers: {
        ...(await authorize(url, "POST")),
        Accept: mime,
        "Content-Type": mime,
        "A2A-Version": "1.0",
        "Accept-Encoding": "identity",
      },
      body: JSON.stringify({
        message: { messageId, role: "ROLE_USER", parts: [{ text: subject }] },
      }),
    });
    const { message, task } = await receive(response, mime);
    check(
      !task &&
        message?.role === "ROLE_AGENT" &&
        typeof message.messageId === "string" &&
        message.messageId !== messageId &&
        message.parts?.length === 1,
    );
    const [part] = message.parts;
    check(
      typeof part.text === "string" &&
        !["data", "raw", "url"].some((k) => k in part),
    );
    return part.text;
  };
}

// Supply a previously authorized Poppy API operation. Only GET is supported.
// Redirects and approval challenges stop here. The operations adapter handles writes.
export function poppyRead({
  url,
  field,
  project,
  authorize,
  loopback = false,
}) {
  const base = endpoint(url, loopback);
  check(/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(field));
  return async (subject) => {
    const target = new URL(base);
    target.searchParams.set(field, subject);
    const headers = await authorize(target.href, "GET");
    const response = await fetch(target, {
      ...options(),
      headers: {
        ...headers,
        Accept: "application/json",
        "Accept-Encoding": "identity",
      },
    });
    const value = await receive(response, "application/json");
    check(!value?.error);
    const answer = project(value);
    check(typeof answer === "string");
    return answer;
  };
}
