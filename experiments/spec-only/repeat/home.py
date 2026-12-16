"""One delegation from stdin. Only synthetic literal loopback peers are supported."""

import copy
from decimal import Decimal
import http.client
import json
import re
import signal
import sys
import time
from urllib.parse import urlsplit
import uuid

EXT = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9"
WIRE = "application/a2a+json"
JSON = "application/json"
MAX = 1048576
ID = r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}"
LOCALE = r"[a-z]{2,3}(?:-[A-Z]{2})?"
KEY = r"[A-Za-z][A-Za-z0-9_.-]{0,63}"
SKILL = r"[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+\.v[1-9][0-9]*"
LOOKUP = "org.example.lookup.v1"
READ = "org.example.route.read.v1"
WRITE = "org.example.route.write.v1"
ANSWER = "acp.continuity.answer.v1"
CONTEXT = {
    LOOKUP: {}, READ: {"district": None, "style": None},
    WRITE: {"district": None}, ANSWER: {"regionHint": 120, "brief": 1000}
}
TERMS = ("priceMicros", "retentionSeconds", "etaMs")
LIMITS = ("maxPriceMicros", "maxRetentionSeconds", "maxEtaMs")


def require(ok):
    if not ok:
        raise ValueError("invalid")


def obj(pairs):
    data = dict(pairs)
    require(len(data) == len(pairs))
    return data


def check_tree(item, depth=0):
    require(depth <= 64)
    if isinstance(item, dict):
        for k, v in item.items():
            k.encode("utf-8")
            check_tree(v, depth + 1)
    elif isinstance(item, list):
        for v in item:
            check_tree(v, depth + 1)
    elif isinstance(item, str):
        item.encode("utf-8")


def number(s):
    n = Decimal(s)
    require(n.is_finite() and n.copy_abs() <= 9007199254740991)
    return int(n) if n == n.to_integral_value() else n


def decode(raw):
    data = json.loads(raw.decode("utf-8"), object_pairs_hook=obj,
                      parse_int=number, parse_float=number, parse_constant=number)
    require(isinstance(data, dict))
    check_tree(data)
    return data


def encode(data):
    return json.dumps(data, ensure_ascii=False, allow_nan=False,
                      separators=(",", ":")).encode("utf-8")


def exact(d, names):
    require(isinstance(d, dict) and set(d) == set(names.split()))


def array(x):
    require(isinstance(x, list))
    return x


def string(s, low=1, high=None):
    require(isinstance(s, str) and low <= len(s) and (high is None or len(s) <= high))


def match(pattern, s):
    string(s)
    require(re.fullmatch(pattern, s))


def amount(x):
    require(type(x) is int and 0 <= x <= 2147483647)
    return x


def configure(task):
    require(task["version"] == "0.1")
    require(task["approval"] in ("omit", "allow", "deny"))
    require(isinstance(task["memory"], dict))
    origins, tokens = set(), set()
    for peer in array(task["peers"]):
        origin, token = peer["origin"], peer["token"]
        match(r"http://(?:127\.0\.0\.1|\[::1\])(?::[1-9][0-9]{0,4})?", origin)
        require(urlsplit(origin).port != 80)
        string(token, 1, 4096)
        match(r"[A-Za-z0-9._~+/-]+=*", token)
        require(origin not in origins and token not in tokens)
        origins.add(origin)
        tokens.add(token)
        for name in array(peer["skills"]):
            string(name, 1, 128)
            match(SKILL, name)
        for key in array(peer["contextKeys"]):
            match(KEY, key)
    skill, params, policy = task["skill"], task["input"], task["policy"]
    require(skill in CONTEXT)
    locale, effect = policy["locale"], policy["effect"]
    match(LOCALE, locale)
    require(effect == ("write" if skill == WRITE else "read"))
    if skill == ANSWER:
        exact(params, "question")
        string(params["question"], 1, 4000)
    else:
        exact(params, "query")
        string(params["query"], 0, 4000 if skill == LOOKUP else None)
        require(locale == ("en" if skill == LOOKUP else "en-US"))
    for key in array(policy["allowedContext"]):
        match(KEY, key)
    return dict(op="propose", skill=skill, locale=locale, effect=effect,
                **{k: amount(policy[k]) for k in LIMITS})


def check_card(card, origin, skill):
    for k in ("name", "description", "version"):
        string(card[k])
    for k in ("defaultInputModes", "defaultOutputModes"):
        for mode in array(card[k]):
            string(mode)
    found = False
    for interface in array(card["supportedInterfaces"]):
        for k in ("url", "protocolBinding", "protocolVersion"):
            string(interface[k])
        if (interface["url"] == origin + "/acp" and
                interface["protocolBinding"] == "HTTP+JSON" and
                interface["protocolVersion"] == "1.0"):
            found = True
    require(found)
    count = 0
    for ext in array(card["capabilities"]["extensions"]):
        string(ext["uri"])
        if ext["uri"] == EXT:
            require(ext["required"] is True and ext["params"]["version"] == "0.1")
            count += 1
        else:
            require(ext.get("required", False) is False)
    require(count == 1)
    seen = set()
    for entry in array(card["skills"]):
        for k in ("id", "name", "description"):
            string(entry[k])
        for tag in array(entry["tags"]):
            string(tag)
        require(entry["id"] not in seen)
        seen.add(entry["id"])
    require(skill in seen)


def http_exchange(peer, body=None):
    url = urlsplit(peer["origin"])
    conn = http.client.HTTPConnection(url.hostname, url.port or 80, timeout=1.8)
    media = JSON if body is None else WIRE
    try:
        if body is None:
            conn.request("GET", "/.well-known/agent-card.json", headers={"Accept": JSON})
        else:
            headers = {"Authorization": "Bearer " + peer["token"], "A2A-Version": "1.0",
                       "A2A-Extensions": EXT, "Content-Type": WIRE, "Accept": WIRE,
                       "Cache-Control": "no-store"}
            conn.request("POST", "/acp/message:send", body, headers)
        with conn.getresponse() as response:
            require(response.status == 200)
            require(response.getheader("Content-Encoding") is None)
            ctype = response.getheader("Content-Type", "").lower().strip()
            match(re.escape(media) + r'(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?', ctype)
            size = response.getheader("Content-Length")
            if size is not None:
                match("[0-9]+", size)
                require(int(size) <= MAX and response.getheader("Transfer-Encoding") is None)
            raw = response.read(MAX + 1)
            require(len(raw) <= MAX and (size is None or len(raw) == int(size)))
            return decode(raw)
    finally:
        conn.close()


def request(data):
    mid = str(uuid.uuid4())
    part = {"mediaType": JSON, "data": data}
    body = encode({"message": {"messageId": mid, "role": "ROLE_USER",
                               "extensions": [EXT], "parts": [part]}})
    require(len(body) <= MAX)
    return mid, body


def reply(envelope, mid, op, reserved=()):
    require("task" not in envelope)
    msg = envelope["message"]
    require(msg["role"] == "ROLE_AGENT" and msg["extensions"] == [EXT])
    rid = msg["messageId"]
    match(ID, rid)
    require(rid != mid and rid not in reserved)
    part, = array(msg["parts"])
    require(part["mediaType"] == JSON and not {"text", "url", "raw"}.intersection(part))
    data = part["data"]
    require(data["inReplyTo"] == mid and data["op"] == op)
    return data, rid


def live(offer):
    now = int(time.time())
    expiry = offer["expiresAt"]
    return type(expiry) is int and now < expiry <= now + 120


def candidate(task, proposal, idx, peer):
    skill = task["skill"]
    check_card(http_exchange(peer), peer["origin"], skill)
    mid, body = request(proposal)
    offer, rid = reply(http_exchange(peer, body), mid, "offer")
    exact(offer, "op inReplyTo offerId skill locale effect priceMicros retentionSeconds etaMs requiredContext expiresAt")
    match(ID, offer["offerId"])
    require(offer["offerId"] not in (mid, rid) and live(offer))
    for k in ("skill", "locale", "effect"):
        require(offer[k] == proposal[k])
    for term, limit in zip(TERMS, LIMITS):
        require(amount(offer[term]) <= proposal[limit])
    keys = array(offer["requiredContext"])
    require(len(keys) <= 32 and len(keys) == len(set(keys)))
    context = {}
    for k in keys:
        match(KEY, k)
        require(k in peer["contextKeys"] and k in task["policy"]["allowedContext"])
        bound = CONTEXT[skill][k]
        value = task["memory"][k]
        string(value, 1 if bound else 0, bound)
        context[k] = value
    rank = (len(keys), *(offer[k] for k in TERMS), idx)
    return rank, peer, offer, context, rid


def validate_output(skill, params, output):
    if skill == LOOKUP:
        exact(output, "value")
        require(output["value"] == params["query"])
    elif skill == ANSWER:
        exact(output, "text sources")
        string(output["text"], 1, 16000)
        require(len(array(output["sources"])) <= 12)
        for source in output["sources"]:
            exact(source, "title url")
            string(source["title"], 1, 240)
            string(source["url"], 1, 2048)
            match(r"https://[^\s/?#@]+(?:[/?#][^\s]*)?", source["url"])
    else:
        exact(output, "ticket")
        match(ID, output["ticket"])


def delegate(task, state):
    proposal = configure(task)
    approval, params = task["approval"], task["input"]
    if proposal["effect"] == "write" and approval == "omit":
        state["status"] = "approval-required"
        return
    offers = []
    for idx, peer in enumerate(task["peers"]):
        if task["skill"] in peer["skills"]:
            try:
                offers.append(candidate(task, proposal, idx, peer))
            except Exception:
                # Declines, malformed replies and failed discovery affect this peer alone.
                continue
    eligible = (item for item in offers if live(item[2]))
    _, peer, offer, context, offer_reply = min(eligible, key=lambda x: x[0])
    oid, origin = offer["offerId"], peer["origin"]
    mid, frozen = request(dict(op="accept", offerId=oid, input=params, context=context))
    if approval != "omit":
        view = dict(provider=origin, offer=offer, input=params, context=context)
        state["reviews"].append(copy.deepcopy(view))
        if approval != "allow":
            state["status"] = "approval-required"
            return
    if not live(offer):
        return
    state.update(status="uncertain", provider=origin, offerId=oid, messageId=mid)
    result, _ = reply(http_exchange(peer, frozen), mid, "result",
                      (offer["inReplyTo"], offer_reply, oid))
    exact(result, "op inReplyTo offerId skill priceMicros output")
    require(result["offerId"] == oid and result["skill"] == offer["skill"])
    require(amount(result["priceMicros"]) == offer["priceMicros"])
    validate_output(offer["skill"], params, result["output"])
    state.update(status="ok", output=result["output"])


class Deadline(BaseException):
    pass


def timeout(*_):
    raise Deadline()


def main():
    state = {"status": "no-route", "reviews": []}
    signal.signal(signal.SIGALRM, timeout)
    signal.setitimer(signal.ITIMER_REAL, 7.3)
    try:
        delegate(decode(sys.stdin.buffer.read()), state)
    except (Deadline, Exception):
        # Preserve reconciliation fields whenever dispatch may have occurred.
        pass
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
    sys.stdout.buffer.write(encode(state) + b"\n")


if __name__ == "__main__":
    main()
