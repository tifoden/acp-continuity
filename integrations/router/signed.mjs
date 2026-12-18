import { SignedRouter, SignedRefusal } from "../../site/engine/signed.js";

// Only operator-supplied grants select keys, response contracts and journals.
export async function signedRead(routes, subject, env) {
  const first = routes[0],
    binding = first.signed;
  if (
    !binding ||
    routes.some(
      (r) =>
        r.transport !== "acp" ||
        !r.enabled ||
        r.effect !== "read" ||
        r.skill !== first.skill ||
        r.argument !== first.argument ||
        r.signed?.policy !== binding.policy,
    )
  )
    return { status: "unavailable" };
  const clients = routes.map((r) => ({
    origin: r.url,
    issuer: r.signed.issuer,
    home: r.signed.home,
    token: env[r.secret],
    privateKey: env[r.signed.signingSecret],
    publicKey: r.signed.publicKey,
    allowed: r.signed.allowed ?? [],
    skills: [r.skill],
  }));
  const router = new SignedRouter(clients, {
    allowLoopback: binding.allowLoopback === true,
  });
  const policy = binding.policy;
  let result;
  try {
    result = await router.delegate(
      first.skill,
      { [first.argument ?? "query"]: subject },
      {
        ...policy,
        effect: "read",
        policy: policy.limits,
      },
    );
  } catch (error) {
    if (error instanceof SignedRefusal) return { status: error.status };
    throw error;
  }
  const route = routes.find((r) => r.signed.issuer === result.provider);
  const answer = result.output[policy.outputKey ?? "text"];
  if (
    typeof answer !== "string" ||
    !answer.trim() ||
    answer.length > 6144 ||
    /[\p{Bidi_Control}\0]/u.test(answer) ||
    clients.some(
      (c) => answer.includes(c.token) || answer.includes(c.privateKey),
    )
  )
    throw Error();
  return {
    status: "completed",
    provider: route.provider,
    answer,
    termsSource: "signed",
    receipt: result.receipt.body.id,
    acknowledged: result.acknowledged,
    negotiated: {
      priceMicros: result.price,
      retentionSeconds: result.retention,
      etaMs: result.eta,
    },
  };
}
