// Experimental A2A Task binding. Both ends must explicitly opt in.
// The caller provides authenticated Task snapshots from one pinned principal.
import {
  check,
  exact,
  object,
  result,
  EXTENSION,
} from "../../site/engine/wire.js";
const terminal = new Set([
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
  "TASK_STATE_REJECTED",
]);
const active = new Set(["TASK_STATE_SUBMITTED", "TASK_STATE_WORKING"]);
const identifier = (x) =>
  typeof x === "string" && x.length > 0 && x.length <= 256;
export function bindTask({ offer, acceptId, principal, origin }, first) {
  check(
    [
      acceptId,
      principal,
      origin,
      first.id,
      first.contextId,
      offer.offerId,
      offer.skill,
    ].every(identifier),
  );
  check(
    offer.effect === "read" &&
      Number.isSafeInteger(offer.priceMicros) &&
      offer.priceMicros >= 0,
  );
  const { id, contextId } = first;
  const terms = Object.freeze({
    offerId: offer.offerId,
    skill: offer.skill,
    priceMicros: offer.priceMicros,
  });
  let state;
  function observe(identity, task) {
    check(identity.principal === principal && identity.origin === origin);
    check(
      task.id === id && task.contextId === contextId && !terminal.has(state),
    );
    const binding = task.metadata?.[EXTENSION];
    check(binding?.offerId === terms.offerId && binding.acceptId === acceptId);
    const next = task.status?.state;
    check(active.has(next) || terminal.has(next));
    check(!(state === "TASK_STATE_WORKING" && next === "TASK_STATE_SUBMITTED"));
    let output;
    if (next === "TASK_STATE_COMPLETED") {
      check(task.artifacts?.length === 1);
      const parts = task.artifacts[0].parts;
      check(Array.isArray(parts) && parts.length === 1);
      exact(parts[0], ["data"]);
      const data = parts[0].data;
      check(object(data) && data.inReplyTo === acceptId);
      output = result(data, terms);
    } else
      check(
        task.artifacts === undefined ||
          (Array.isArray(task.artifacts) && !task.artifacts.length),
      );
    state = next;
    return output === undefined ? { state } : { state, output };
  }
  return { id, initial: observe({ principal, origin }, first), observe };
}
