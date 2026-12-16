# Home client for the 0.1 stdio experiment

Run `ruby impl/home.rb` under Ruby 4.0.6 with one UTF-8 JSON object on stdin, followed by EOF. The only source materials were the supplied protocol, schemas, OpenAPI binding, fixtures and three contract excerpts under `spec/`. Runtime code uses Ruby standard libraries.

## Interpretation and limits

- The adapter permits only literal HTTP loopback origins, with no redirects, environment proxy or ambient credentials. It implements no production TLS mode. The local peer list and policy authorize proposal disclosure. Omitted policy fields use the reference defaults.
- A supplied callback runs once for the winner, including for reads. Denial or a missing callback for a write yields `approval-required`. Invalid input or loss of eligibility before dispatch yields `no-route`. After dispatch, any unconfirmed outcome yields `uncertain` and there is no retry.
- The answer schema title identifies the read-only skill. Only this skill has separate input, context and output schemas. Other skills, including the lookup fixture, use the generic object contract. The lookup quote and echo behavior describe the example provider. No result URLs are fetched or rendered.
- A present generic memory key with a JSON null value is distinct from an absent key. The latter always fails eligibility.
- Negotiations use up to 12 workers with a 4.2-second overall collection window and a 3.5-second per-peer limit. The delegation has a 7.1-second timeout to leave room for process overhead. Slow peers may be skipped independently of their quoted ETA.
- Smoke-tested a loopback lookup with Unicode, strict JSON boundaries and synthetic in-process scenarios for ordering, context, approval, invalid results and loss of connection. IPv6 transport, clock jumps, slow or oversized streams and third-party interoperability remain untested.

## Questions for the specification

Should the adapter explicitly specify the status for a denied read or expiry during approval? Should a present null value always be eligible when the skill permits it? Does the lookup excerpt constrain homes to enforce echo equality, or only define the fixture provider?
