import Ajv from "ajv/dist/2020.js";
import schema from "../../spec/profile.schema.json";
import { decode, LIMIT } from "../engine/wire.js";

const ajv = new Ajv({
  strict: false,
  ownProperties: true,
  validateFormats: false,
});
const validators = Object.fromEntries(
  ["Card", "Request", "Reply", "Error"].map((kind) => [
    kind,
    ajv.compile({ $defs: schema.$defs, $ref: "#/$defs/" + kind }),
  ]),
);

export function parse(text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > LIMIT) throw new Error("Size limit");
  return decode(bytes);
}
export function checkBody(value, kind) {
  const validate = validators[kind];
  if (validate(value)) return null;
  // Show the deepest relevant field, never a submitted value.
  const errors = validate.errors;
  const op = value?.message?.parts?.[0]?.data?.op;
  const matching =
    typeof op === "string" &&
    ["propose", "decline", "offer", "accept", "result"].includes(op)
      ? errors.filter((e) =>
          e.schemaPath.startsWith(
            "#/$defs/" + op[0].toUpperCase() + op.slice(1) + "/",
          ),
        )
      : [];
  const selected = (matching.length ? matching : errors).sort(
    (a, b) => b.instancePath.length - a.instancePath.length,
  )[0];
  return (selected.instancePath || "/") + " · " + selected.keyword;
}
