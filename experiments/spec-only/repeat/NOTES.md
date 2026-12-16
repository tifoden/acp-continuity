# ACP Continuity home trial

Run `python3 -B impl/home.py` with one synthetic UTF-8 adapter input through EOF. This is a local, single-delegation POSIX test program. Only literal IPv4 and IPv6 HTTP loopback origins are permitted.

## Sources

I used the offline START.md, PROTOCOL.md, profile.schema.json, openapi.json, the contracts directory (including the answer schema), and fixture bodies under spec/. I wrote manual validation with the Python standard library. No SDK, conformance tests, provider implementation or external references were used.

## Assumptions

- For route skills, district and style are eligible only where listed. The offer can select a subset, including no keys. Every selected value must be a string. Route queries and context strings have no specified minimum length.
- Lookup requires en, an empty context and a query of at most 4,000 code points. The fixed quote describes the provider probe. The home checks the negotiated ceilings. Answer accepts any valid requested locale because no locale list was supplied.
- Peer allowlists contain valid skill IDs and key names. The adapter accepts nonempty bearer strings up to 4,096 characters. The 16-character minimum is specified for the provider probe. The local adapter supplies all policy fields explicitly.
- The synthetic approval callback records a deep copy of the review and uses the configured decision. A missing write callback stops before discovery. A failed response after starting dispatch always preserves reconciliation IDs.
- Invalid candidates and declines have the same routing outcome. HTTP is sequential with a 1.8-second socket timeout and a 7.3-second delegation limit. Slow peers may exhaust the local time budget. Output validation checks source syntax and ticket format. It cannot establish factual accuracy, language or uniqueness across processes.

## Local checks before freeze

An empty object on stdin returned no-route. In-memory simulated card and message exchanges exercised all four skills with allow, deny and omit decisions and invalid output. All checks passed. No socket was opened. Live transport and external conformance remain untested.
