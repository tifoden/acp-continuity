# Release notes

## 0.1.1 adoption kit · 2026-12-16

* Protocol version, extension URI, five payload shapes, price units and explicit disclosure rules remain at 0.1. No client migration is required for existing skills.
* Node.js 22+ now hosts read-only providers in addition to the existing home client. Python continues to support both sides and explicit write grants.
* The `ask_specialist` MCP server exposes locally configured domains through one tool. The `acp-adapt` CLI maps existing authorized HTTP JSON endpoints to the common answer skill. Neither adapter requires the upstream bot to implement ACP.
* Independent home tests join the provider checks. A runnable matrix exercises every Python and TypeScript pairing. New governance and discussion drafts make the proposed change process inspectable.
* Python now rejects encoded request bodies to enforce the no-content-coding requirement consistently with Node. Both versions retain single-process reservations.

## 0.1 initial kit · 2026-12-16

Introduced the direct-message specification, schema and OpenAPI binding, Python home and provider, TypeScript home, MCP stdio tool bridge, A2A SDK example, provider probe and interactive lab.
