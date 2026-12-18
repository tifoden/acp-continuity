// UCP defines the wire format of its own checkout, Ask and payment handlers.
// Match only profiles and transports implemented by the trusted host.
export async function negotiate(origin, platform, origins) {
  const r = await fetch(origin + "/.well-known/ucp", {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw Error("No UCP profile");
  let { ucp } = await r.json();
  if (ucp?.version !== platform.version) {
    const url = new URL(ucp?.supported_versions?.[platform.version]);
    if (url.origin !== origin || url.username || url.password || url.hash)
      throw Error("Wrong UCP origin");
    const alternate = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!alternate.ok) throw Error("No common UCP version");
    ucp = (await alternate.json()).ucp;
  }
  if (!platform.version || ucp?.version !== platform.version)
    throw Error("Wrong UCP version");
  function intersect(type) {
    return Object.entries(platform[type] ?? {}).flatMap(([name, local]) => {
      const candidates = ucp[type]?.[name];
      if (!Array.isArray(candidates)) return [];
      return candidates
        .filter((x) =>
          local.some(
            (y) =>
              x.version &&
              x.version === y.version &&
              x.transport === y.transport,
          ),
        )
        .map((entry) => ({ name, entry }));
    });
  }
  const services = intersect("services").filter(({ entry }) => {
    if (!URL.canParse(entry.endpoint)) return false;
    const u = new URL(entry.endpoint);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.hash &&
      origins.includes(u.origin)
    );
  });
  const capabilities = intersect("capabilities");
  const handlers = intersect("payment_handlers");
  return { version: platform.version, services, capabilities, handlers };
}
