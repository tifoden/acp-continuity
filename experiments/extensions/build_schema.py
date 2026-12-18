"""Rebuild the standalone public JSON Schema."""

import json
from pathlib import Path


def obj(**fields):
    return {
        "type": "object",
        "properties": fields,
        "required": list(fields),
        "additionalProperties": False,
    }


def arr(items, limit=32):
    return {"type": "array", "items": items, "maxItems": limit, "uniqueItems": True}


def string(pattern):
    return dict(
        type="string", pattern="^" + pattern + "$", **{"not": {"pattern": "[\\r\\n]"}}
    )


def ref(key):
    return {"$ref": "#/$defs/" + key}


def choice(*names):
    return {"oneOf": list(map(ref, names))}


key = string("[A-Za-z][A-Za-z0-9_.-]{0,63}")
uid = string("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
skill = {
    **string("[a-z][a-z0-9_-]*(?:[.][a-z][a-z0-9_-]*)+[.]v[1-9][0-9]*"),
    "maxLength": 128,
}
effect = {"enum": ["read", "write"]}
count = {"type": "integer", "minimum": 0, "maximum": 2147483647}
revision = {**count, "minimum": 1}
digest = string("[0-9a-f]{64}")
fields = {
    "type": "object",
    "maxProperties": 32,
    "propertyNames": key,
    "additionalProperties": {"type": "string", "maxLength": 4096},
}
boolean = {"type": "boolean"}
features = arr({"enum": ["negotiation", "policy", "receipt", "delivery", "workflow"]})
defs = {"Manifest": obj(version={"const": 1}, issuer=key, features=features)}


def msg(op, **fields):
    return obj(**{"op": {"const": op}, "from": key, "to": key}, **fields)


defs.update(
    Quote=msg(
        "quote",
        id=uid,
        skill=skill,
        effect=effect,
        maxPrice=count,
        maxRetention=count,
        maxEta=count,
    ),
    Offer=msg(
        "offer",
        id=uid,
        quote=uid,
        skill=skill,
        effect=effect,
        price=count,
        retention=count,
        eta=count,
        keys=arr(key),
        expires=count,
    ),
    Decline=msg("decline", quote=uid),
    Grant=msg(
        "grant",
        id=uid,
        step=uid,
        offer=uid,
        terms=digest,
        input=fields,
        context=fields,
        expires=count,
        revision=revision,
        approved=boolean,
    ),
    Receipt=msg(
        "receipt",
        id=uid,
        grant=uid,
        step=uid,
        request=digest,
        price=count,
        revision=revision,
        output=fields,
        completed=count,
    ),
    Fetch=msg("fetch", grant=uid),
    Ack=msg("ack", grant=uid, receipt=uid, digest=digest),
    Step=obj(
        id=key,
        skill=skill,
        effect=effect,
        input=fields,
        after=arr(key, 128),
        take=arr(obj(source=key, field=key, target=key)),
        publish=boolean,
    ),
    Plan=obj(version={"const": 1}, steps={**arr(ref("Step"), 128), "minItems": 1}),
)
defs["Envelope"] = obj(
    body=choice("Quote", "Offer", "Decline", "Grant", "Receipt", "Fetch", "Ack"),
    sig=string("[A-Za-z0-9_-]{85}[AQgw]"),
)
schema = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$defs": defs,
    **choice("Manifest", "Envelope", "Plan"),
}
Path(__file__).resolve().parents[2].joinpath("spec/extensions/schema.json").write_text(
    json.dumps(schema, indent=2) + "\n"
)
