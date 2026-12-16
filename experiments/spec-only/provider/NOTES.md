# Independent HTTP provider

Sources were the supplied ACP Continuity 0.1 draft, profile schema, OpenAPI binding, fixtures, lookup and answer contract excerpts, and answer schema. The supplied stdio excerpt addresses a home adapter. This process implements only the HTTP provider role. No external references were followed.

Run `go test -trimpath ./...` here. With two distinct synthetic bearer values in `ACP_TEST_TOKEN` and `ACP_TEST_OTHER_TOKEN`, start `go run -trimpath .`. The first stdout line is the public test origin. Each validated and consumed execution increments a single stderr count (`executions=N`). Only standard library code is used.

## Local choices

* This is a loopback lab. Two independent principals can request both skills in English (`en`), read only, at zero cost and retention, with a 100 ms estimate and 60 second offer lifetime.
* Lookup accepts exactly a string query, including the empty string. Answer takes its ID from the schema title, always requests only regionHint, and reports that verified information is unavailable for the supplied region. No model, external source, or connector is used.
* Outstanding offers live in memory. New proposals prune expired entries and receive a busy decline at 4,096 pending offers. Restart invalidates all offers. Invalid input fails before consumption. Execution leaves no stored input, context or result. An oversized encoded result fails with 502.
* Tests use synthetic HTTP requests against the handler, a simulated expiry boundary, repeated concurrent accepts, Unicode and exact decimal checks. They do not establish compatibility with any other implementation.

## Questions for deployment

* May media types include parameters such as charset? This provider expects the single bare type in both Content-Type and Accept. It rejects content coding.
* Should lookup allow unrelated input keys? Is there a maximum query size below the body limit so that a result always fits?
* Which input validation failures should consume an offer? The draft allows several implementations. Treat any failed acceptance as unconfirmed at the home.
* The provider checks request ID syntax and uses independent reply IDs. Should repeated proposal IDs be detected across requests, and for how long? Offer consumption is independent of message ID.
