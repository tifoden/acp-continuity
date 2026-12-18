# Optional trust and data bindings for Extensions v1

This document specifies two optional conventions. The [v1 envelope](README.md) and the 0.1 wire schema do not change. Support is agreed through operator configuration and a versioned skill contract. Existing skills do not acquire attachment access.

## Signed directory

Use a separate offline Ed25519 authority key per trust domain. Provision its raw public key outside discovery. All keys and signatures below use unpadded base64url. Apply the canonical encoding and 65536-byte limit of v1. Sign the indicated ASCII domain, LF and canonical body. A directory signature never authorizes use of a personal account.

1. The operator admits an exact HTTPS origin and issuer ID after an independent identity check. Reject unapproved destinations before any network connection. Enforce outbound address policy at the network boundary. Never follow redirects. Use separate verification for the legal entity and domain ownership.
2. POST an unauthenticated JSON object with issuer, origin and a fresh lowercase UUIDv4 nonce to that origin at /acp/extensions/v1/proof. The origin returns body and sig. The body is the request plus key, the raw 32-byte Ed25519 verification key. Domain is ACP-ORIGIN-1. The verifier requires a match on all fields and a valid signature with that key. This proves recent control of the signing key at the HTTPS endpoint.
3. Publish a signed directory at /.well-known/acp-directory-v1.json. The domain is ACP-DIRECTORY-1. Body contains only sequence, issued, expires, entries and revoked. Times are integer Unix seconds. Require 0 < sequence <= 2147483647 and issued <= now < expires <= issued + 86400. Each entry contains issuer, origin and key as above. Each of these three columns must be unique. Use the v1 key grammar for issuer. Revoke by listing raw keys in revoked and removing their entries. Never reissue revoked keys. A replacement requires fresh proof and an increased sequence.
4. Verify the pinned signature before accepting entries. Store the highest sequence and body SHA-256 atomically per authority. Reject a lower sequence and a changed digest at the same sequence. Replicas require a shared, strongly consistent checkpoint. An isolated database cannot prevent cross-replica rollback. Keep revocations cumulative. Revalidate before disclosure and recovery. A removed identity or changed key stops an outstanding transaction pending operator reconciliation. Rotate the authority itself out of band.
5. Join entries only to existing local permissions keyed by both issuer and origin. Tokens, caller signing keys, allowed context, skill IDs, thread access and spending authority are assigned locally. Never derive these from a directory listing.

## Recovery terms

maxRetention limits provider storage. A home may also require a minimum recovery interval. Reject an offer below that minimum before sending input. Zero means inline only. Never fetch or resubmit a lost zero-retention result. Positive retention permits Fetch until acknowledgment or expiry, whichever comes first. It cannot guarantee availability. Keep separate limits for the home journal and for attached objects. Enforce authorization before replay or publication. Acknowledgment removes the recovery copy at the provider, not the home copy, source object or prior backups.

## Structured input and output

A participating skill uses a single literal acpData field in input or output. Its value is a canonical JSON string of at most 4096 Unicode scalar values encoding exactly data and attachments. data is a JSON object with nesting, arrays, strings, booleans, null and safe integers. Use strings for decimal amounts requiring precision. Apply RFC 8785 key ordering by UTF-16 code units inside this string and reject duplicate keys. Larger documents use a reference with mediaType application/json. This does not raise the envelope limit.

Each of up to 16 distinct attachment IDs binds these fields inside the signed grant or receipt.

| Field | Rule |
| --- | --- |
| id | Lowercase UUIDv4. Opaque and never a URL. |
| issuer, audience, subject | v1 key strings. Sender, intended recipient and locally authorized resource scope. |
| expires | Exclusive Unix seconds. Positive signed 32-bit integer. Input references expire no later than the grant. |
| mediaType | Lowercase type/subtype without parameters. Each part uses letters, digits, dot, plus or hyphen. |
| size | Exact bytes, 1 through 2147483647. Receivers impose a smaller local limit. |
| sha256 | 64 lowercase hexadecimal digits over the original bytes. |

Resolve the issuer to a trusted resource origin locally. Use GET /acp/resources/v1/{id} over HTTPS with a separate scoped credential and identity encoding. Authenticate the caller and check current authorization for the exact object, issuer, audience and subject before sending bytes. Return 404 for missing, expired or unauthorized resources. Revoke by withdrawing the mapping. Never send account tokens, paths or arbitrary download URLs in the task.

Require status 200, exact allowed media type, no redirects and no transparent compression. Enforce size and expiry while streaming and verify the hash before exposing content to a parser or model. Treat the bytes as untrusted even after verification. A digest establishes equality to the referenced content. It cannot establish content safety.
