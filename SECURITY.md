# Security policy

## Report a vulnerability privately

Use [GitHub private vulnerability reporting](https://github.com/tifoden/acp-continuity/security/advisories/new) for a suspected security issue in the protocol, SDKs, reference services, adapters or build process. If the reporting form is unavailable, open a public issue asking only for a private contact channel. Keep vulnerability details out of public issues, pull requests, discussions and CI logs.

Include the following information when available.

- Affected component, kit or commit, wire version, runtime and operating system.
- Roles involved and the expected trust boundary. State what an unauthorized party could learn or do.
- A minimal reproducer using synthetic data in an isolated environment under your control. Identify the first step at which the observed behavior differs from the expected behavior.
- Any known mitigations, related reports or disclosure constraints.

Remove live credentials, session identifiers, private origins, personal data and customer conversations. If a live credential was exposed, revoke or rotate it with the issuer and notify the affected operator. Share only redacted evidence.

## Scope and release status

ACP Continuity is a draft. The current development branch and the latest draft kit are the primary review targets. Include reports about older versions if the behavior may still exist. There is no guaranteed backport window or response time.

Report unexpected cross-account access, disclosure before selection, incorrect offer redemption, permission bypasses, duplicate effects or unsafe handling of untrusted results. If the root cause belongs to a third-party service, use that provider's private reporting channel as well. Coordinate public disclosure through the private report so affected implementers can prepare fixes.

## Safe testing

Use disposable accounts, local fixtures and synthetic questions. The interoperability probes include negative cases and replay checks. Run them only against an authorized test deployment. Do not exercise live write, payment or messaging connectors.

Read the [deployment guidance](docs/DEPLOYMENT.md) before connecting a service. A provider's quoted retention and read-only terms are commitments. The caller cannot verify downstream deletion or enforce connector permissions from the quote alone. Keep credentials scoped to one service and user, and treat returned text and links as untrusted data.
