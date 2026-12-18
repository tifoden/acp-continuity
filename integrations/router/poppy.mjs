// Poppy 1.0 Operations HTTP subset. Never issue an unapproved initial mutation.
// The host pins the company, account and original request in its local vault.
import { same } from "./operations.mjs";
const id = (s) => typeof s === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(s);
export function poppyOffer(challenge) {
  const o = challenge?.operation;
  if (
    challenge?.error !== "approval_required" ||
    !id(o?.operation_id) ||
    !id(o.revision) ||
    !o.terms ||
    typeof o.terms !== "object" ||
    Array.isArray(o.terms) ||
    typeof o.expires_at !== "string" ||
    !/(Z|[+-]\d\d:\d\d)$/.test(o.expires_at) ||
    !Number.isFinite(Date.parse(o.expires_at))
  )
    throw Error("Invalid company operation");
  return structuredClone(o);
}
export function poppyApproval(
  { offer, terms, reference, approved_at },
  now = Date.now(),
) {
  const o = poppyOffer({ error: "approval_required", operation: offer });
  if (
    !same(o.terms, terms) ||
    !id(reference) ||
    !Number.isSafeInteger(approved_at) ||
    approved_at <= 0 ||
    approved_at > now ||
    now >= Date.parse(o.expires_at)
  )
    throw Error("Approval mismatch");
  return {
    "Poppy-Approval":
      'operation_id="' +
      o.operation_id +
      '", revision="' +
      o.revision +
      '", approver="user", approved_at=' +
      Math.floor(approved_at / 1000) +
      ', reference="' +
      reference +
      '"',
  };
}
export function poppyBinding({ binding, load, dispatch }) {
  return {
    binding,
    connected: true,
    atomicIdempotency: true,
    async preflight(terms) {
      const o = poppyOffer(await load(terms.company_operation));
      if (o.operation_id !== terms.company_operation)
        throw Error("Unexpected operation");
      return {
        terms: {
          ...o.terms,
          company_operation: o.operation_id,
          company_revision: o.revision,
          company_expiry: o.expires_at,
        },
      };
    },
    async execute(terms, approval) {
      const { company_operation, company_revision, company_expiry, ...actual } =
        terms;
      const offer = poppyOffer(await load(company_operation));
      if (
        offer.operation_id !== company_operation ||
        offer.revision !== company_revision ||
        offer.expires_at !== company_expiry
      )
        return { status: "failed" };
      const headers = poppyApproval({
        offer,
        terms: actual,
        reference: approval.revision,
        approved_at: approval.approved_at,
      });
      return dispatch(company_operation, headers);
    },
  };
}
