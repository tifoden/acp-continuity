import { poppyOffer, poppyApproval } from "../poppy.mjs";

// Only pass a response from the host-owned browser, never page-provided data.
export function browserReference(response, origin, sid) {
  if (response.status() !== 403 || new URL(response.url()).origin !== origin)
    return;
  const field = response.headers()["poppy-operation"];
  if (!field || field.length > 2048) return;
  const entries = field
    .split(",")
    .map((v) => /^\s*(sid|ref)="([A-Za-z0-9._~-]+)"\s*$/.exec(v));
  if (entries.length !== 2 || entries.some((x) => !x)) return;
  const dict = Object.fromEntries(entries.map(([, k, v]) => [k, v]));
  if (dict.sid === sid) return dict.ref;
}
export async function browserOperation(ref, endpoint, request, valid) {
  if (!valid()) throw Error("Stale browser");
  const response = await request(endpoint, { body: { ref } }, false);
  if (response.ok) return { status: (await response.json()).status };
  const offer = poppyOffer(await response.json());
  let used = false;
  return {
    offer: structuredClone(offer),
    async record({ terms, reference, approved_at }) {
      if (!valid() || used) throw Error("Stale approval");
      const headers = poppyApproval({ offer, terms, reference, approved_at });
      used = true;
      const result = await request(endpoint, { body: { ref }, headers }, false);
      if (!result.ok) throw Error("Approval refused");
      return { status: "recorded" };
    },
  };
}
export function companyNotices(message) {
  if (message?.role !== "company") return { links: [], disclosures: [] };
  const ext = message.extensions;
  const links = [],
    disclosures = [];
  if (Array.isArray(ext?.links?.items))
    for (const item of ext.links.items) {
      if (typeof item?.url !== "string" || !URL.canParse(item.url)) continue;
      const u = new URL(item.url);
      if (u.protocol === "https:" && !u.username && !u.password)
        links.push({
          url: u.href,
          host: u.host,
          title: typeof item.title === "string" ? item.title : u.href,
        });
    }
  if (Array.isArray(ext?.disclosures?.items))
    for (const item of ext.disclosures.items)
      if (typeof item?.text === "string") disclosures.push(item.text);
  return { links, disclosures };
}
