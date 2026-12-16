# Link one specialist account with OAuth

[account.py](account.py) is an optional native public client built on [Authlib](https://docs.authlib.org/en/latest/client/oauth2.html). It obtains a provider-specific access token, creates an ACP Python router pinned to that provider and exposes a single read-only [answer skill](../../docs/CONTRACTS.md). The ACP wire protocol is unchanged. An operator registers the client and supplies trusted origins independently of the model.

## Try consent in a browser

Run from the repository root on the computer running your browser. The first invocation installs [pinned dependencies](requirements.txt) into an isolated uv environment.

```sh
uv run --no-project --python 3.13 --with-requirements integrations/oauth/requirements.txt python -B integrations/oauth/demo.py
```

The [local fixture](fixture.py) starts a synthetic library and an independent loopback issuer. The issuer simulates a signed-in Sample Reader. Choose **Cancel** to withhold the grant or **Allow read access** to return a single-use code to the application. After approval the demo exchanges the code, rotates the refresh token, asks the library one question over ACP and revokes the grant. The expected answer is “Your sample library account has two books on loan.” No external account or payment is involved.

Run the integration tests without a browser UI. The test client reads the real HTML consent form and submits the choice over HTTP. Other checks exercise code and refresh replay, state, issuer, PKCE, redirect URI, token expiry, audience, scope, subject, revocation and failure handling.

```sh
uv run --no-project --python 3.13 --with-requirements integrations/oauth/requirements.txt python -B integrations/oauth/test_oauth.py
```

## Connect a compatible external issuer

1. Register a public native client using authorization code with PKCE S256, no embedded client secret, and the loopback redirect `http://127.0.0.1:{port}/oauth/callback`. The port is chosen at runtime as described in [RFC 8252 §7.3](https://www.rfc-editor.org/rfc/rfc8252#section-7.3). The client opens the system browser and listens for one callback for up to 120 seconds. It requires the expected [issuer identifier](https://www.rfc-editor.org/rfc/rfc9207) and unpredictable state.
2. Copy [settings.example.json](settings.example.json) to an operator-controlled location. Replace the HTTPS issuer origin, endpoint paths on that origin, registered client ID and HTTPS provider origin. This example requires an issuer with no path, separate fixed endpoint paths and no query strings or redirects. Keep configuration out of model-writable directories. Never allow an agent card or question to select an issuer.
3. Configure exactly the application-defined scope `acp.answer.read` for resource `{provider}/acp`. The client sends this [resource indicator](https://www.rfc-editor.org/rfc/rfc8707) during authorization, code exchange and refresh. The issuer must bind the grant and access token to this audience. The ACP provider must enforce the same audience and authorize only `acp.continuity.answer.v1`.
4. Use the following command and enter a single approved question at the terminal. This sends data to the configured service. The terminal may retain the input and displayed answer. The application requests revocation on exit.

```sh
uv run --no-project --python 3.13 --with-requirements integrations/oauth/requirements.txt python -B integrations/oauth/demo.py --config settings.json
```

The integration accepts uncompressed token endpoint JSON up to 64 KiB, HTTP 200, explicit matching scope, `token_type=Bearer`, an ACP-compatible access token and integer `expires_in` of 1–86,400 seconds. Optional `iss`, `aud` and `resource` fields must exactly match. A refresh token is optional. If issued, every refresh must rotate it. Unsupported responses require a fresh link. This profile excludes OIDC sign-in, dynamic registration, discovery and confidential clients. No commercial issuer was tested.

## Embed in a home application

With this directory on the Python import path, create a link per user and provider. Keep it in trusted application code. Never place it in model context.

```python
from account import Settings, link

def consult(settings: Settings, approved_question: str):
    account = link(settings)
    try:
        return account.ask(approved_question)
    finally:
        account.disconnect()
```

Each request uses a zero-price, zero-retention read with empty context. The full question reaches the selected provider. Review it for private content. Treat answers and source links as untrusted. The adapter checks for exact credential echoes, which cannot detect arbitrary secrets or transformed values. Keep transport tracing and payload logging off.

## Trust and failure boundaries

* [PKCE](https://www.rfc-editor.org/rfc/rfc7636) protects the code exchange. Account authorization does not approve subsequent writes. The demo preserves the SDK's provider-side grant check and maps one authorized subject to a local principal. It checks active state, issuer, audience, client, scope, subject, type and expiry on the resource side. The client cannot infer these from an opaque token. For deployment replace the fixture's in-process lookup with trusted validation, for example authenticated [token introspection](https://www.rfc-editor.org/rfc/rfc7662) over TLS. Never trust decoded, unverified claims.
* The issuer fixture has 60-second codes and access tokens, a ten-minute grant, one-use consent tickets and refresh rotation with family revocation on reuse. It runs on HTTP loopback for local testing only. It has no real sign-in, durable store, abuse controls or multi-user isolation. Never expose it on a network or use real credentials. Use an independently operated issuer with [current OAuth security controls](https://www.rfc-editor.org/rfc/rfc9700).
* The client serializes calls and refreshes before a new question if five seconds or less remain. It never retries an ACP acceptance. If refresh is uncertain, disconnect and link again. Failed [revocation](https://www.rfc-editor.org/rfc/rfc7009) clears local references but requires verification at the issuer. Verify outstanding grants there after a crash or failed exchange too. Credentials are process-local, with no persistent vault or guaranteed memory erasure. Browser history can retain the short-lived callback URL. Follow the [deployment guide](../../docs/DEPLOYMENT.md) for account isolation, downstream permissions and retention.
