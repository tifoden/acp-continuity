"""Synthetic HTTP harness for the installed Python SDK. No experiment codec imports."""

import base64
import json
import sqlite3
import sys
import threading
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, HTTPServer

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from acp_continuity.signed import (
    PATH,
    SignedProvider,
    SignedSkill,
    pack_data,
    prove_origin,
    push_return,
    publish_directory,
    read_attachment,
    unpack_data,
)

config = json.loads(sys.stdin.readline())
db = sqlite3.connect(config["file"])
db.execute("create table if not exists calls(id text primary key)")


def retrieve(identifier, mime="audio/ogg"):

    conn = HTTPConnection("127.0.0.1", config["filePort"], timeout=3)
    try:
        conn.request(
            "GET",
            "/acp/resources/v1/" + identifier,
            headers={"Authorization": "Bearer " + config["fileToken"]},
        )
        res = conn.getresponse()
        if res.status != 200 or res.getheader("Content-Type") != mime:
            raise ValueError("Resource rejected")
        while chunk := res.read(8192):
            yield chunk
    finally:
        conn.close()


def validate(account, g):
    return g["context"] == {"region": "EU"} and set(g["input"]) == {"query"}


def execute(conn, account, g):
    conn.execute("insert into calls values(?)", (g["id"],))
    return {"text": g["input"]["query"]}


def rich(conn, account, g):
    payload = unpack_data(g["input"])
    (ref,) = payload["attachments"]
    scope = {
        "issuer": account,
        "subject": "project",
        "audience": config["name"],
        "expires": g["expires"],
    }
    content = read_attachment(ref, scope, 100000, ["audio/ogg"], retrieve)
    return pack_data({"length": len(content), "items": payload["data"]["items"]})


def media(conn, account, g):
    payload = unpack_data(g["input"])
    data = payload["data"]
    assets = []
    for name, ref, mime in zip(data["items"], payload["attachments"],
                               ["image/png", "video/mp4"], strict=True):
        scope = dict(issuer=account, subject="project", audience=config["name"],
                     expires=g["expires"])
        content = read_attachment(ref, scope, 100000, [mime],
                                  lambda identifier: retrieve(identifier, mime))
        assets.append(dict(name=name, bytes=len(content), type=mime))
    return pack_data(dict(project=data["project"], assets=assets, checks=data["checks"]))


skills = {
    "org.example.media.v1": SignedSkill(
        "read", (), lambda a, g: not g["context"], media, retention=60
    ),
    "org.example.lookup.v1": SignedSkill(
        "read",
        ("region",),
        validate,
        execute,
        price=config["price"],
        retention=config["retention"],
    ),
    "org.example.second.v1": SignedSkill(
        "read", ("region",), validate, execute, retention=0
    ),
    "org.example.rich.v1": SignedSkill(
        "read", (), lambda a, g: not g["context"], rich, retention=60
    ),
    "org.example.write.v1": SignedSkill(
        "write", ("region",), validate, execute, retention=60
    ),
}
provider = SignedProvider(config, db, skills)
root = Ed25519PrivateKey.generate()
key = lambda k: (
    base64.urlsafe_b64encode(k.public_key().public_bytes_raw()).decode().rstrip("=")
)
old = Ed25519PrivateKey.generate()


def directory(seq, k, revoked):
    entries = [
        {"issuer": config["name"], "origin": "https://service.example", "key": key(k)}
    ]
    return json.loads(publish_directory(root, seq, entries, revoked))


def push(raw):
    push_return(
        "http://127.0.0.1:" + str(config["callbackPort"]),
        config["callbackToken"],
        raw,
        allow_loopback=True,
    )


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != PATH:
            return self.reply(404, b"")
        self.reply(200, provider.manifest())

    def do_POST(self):
        if self.path == PATH + "/proof":
            raw = self.rfile.read(int(self.headers["Content-Length"]))
            return self.reply(
                200,
                prove_origin(
                    raw, "https://service.example", provider.name, provider.key
                ),
            )
        if self.path != PATH:
            return self.reply(404, b"")
        raw = self.rfile.read(int(self.headers["Content-Length"]))
        status, body = provider.receive(self.headers.get("Authorization", ""), raw)
        if status == 200 and config.get("callbackPort") and json.loads(raw)["body"]["op"] == "grant":
            (receipt,) = provider.returns("caller")
            assert receipt == body
            self.reply(202, b"")
            threading.Thread(target=push, args=(receipt,), daemon=True).start()
            return
        self.reply(status, body)


with HTTPServer(("127.0.0.1", 0), Handler) as server:
    print(
        json.dumps(
            {
                "port": server.server_port,
                "root": key(root),
                "first": directory(1, old, []),
                "second": directory(2, provider.key, [key(old)]),
                "bad": directory(3, old, [key(old)]),
                "revived": directory(4, old, []),
            }
        ),
        flush=True,
    )
    server.service_actions = provider.sweep
    server.serve_forever()
