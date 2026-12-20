"""Standalone A2A 1.0 HTTP+JSON SendMessage fixture with official protobuf types."""

import sys
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer

from a2a.types import Message, Part, Role, SendMessageRequest, SendMessageResponse
from google.protobuf.json_format import MessageToJson, Parse


class Desk(BaseHTTPRequestHandler):
    def do_POST(self):
        mime = "application/a2a+json"
        if (
            self.path != "/desk/message:send"
            or self.headers.get("A2A-Version") != "1.0"
            or self.headers.get("Content-Type") != mime
            or self.headers.get("Accept") != mime
        ):
            return self.send_error(400)
        n = int(self.headers.get("Content-Length", "0"))
        if not 0 < n <= 65536:
            return self.send_error(400)
        request = Parse(self.rfile.read(n), SendMessageRequest())
        msg = request.message
        if not msg.message_id or msg.role != Role.ROLE_USER or len(msg.parts) != 1:
            return self.send_error(400)
        answer = {"north": "Open until 18:00", "south": "Open until 20:00"}.get(
            msg.parts[0].text, "Closed"
        )
        response = SendMessageResponse(
            message=Message(
                role=Role.ROLE_AGENT,
                message_id=str(uuid.uuid4()),
                parts=[Part(text=answer)],
            )
        )
        data = MessageToJson(response).encode()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    with HTTPServer(
        ("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 0), Desk
    ) as server:
        print(f"http://127.0.0.1:{server.server_port}/desk", flush=True)
        server.serve_forever()
