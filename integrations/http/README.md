# Add ACP to an existing HTTP bot

An operator can expose one authorized JSON endpoint as a read-only specialist using a local configuration file. The existing service keeps its account, connector runtime and API. This adapter maps requests to [the common answer contract](../../docs/CONTRACTS.md). The [consult gateway](../consult/README.md) lets an unchanged stdio MCP host call a pool of those specialists.

```text
MCP host → ask_specialist(domain, question) → local ACP home
                                               ├─ discovery and quote → adapter A
                                               ├─ discovery and quote → adapter B
                                               └─ accept on B → its existing bot API
```

## Verify without accounts

```sh
uv run --no-project --python 3.13 --with mcp==2.3.0 python -B integrations/http/pilot.py
```

This [pilot](pilot.py) runs a real MCP client and server, three ACP providers and three local JSON services. Two providers compete for the same domain. The shortest eligible quote wins. The test requires exactly one request to the selected native service with only the question and its own credential. It also checks that unused native response fields never reach MCP. All answers are synthetic.

## Configure one existing service

First verify the service is authorized for this user, supports a read-only mode and can meet its price and retention commitments. The adapter cannot enforce downstream tool permissions or deletion. Do not bind a general agent that can send messages or mutate data on request.

1. Copy [bot.json](bot.json) for a simple question/answer JSON service or [chat.json](chat.json) for a non-streaming chat-shaped service. Set the HTTPS origin, path, locale, terms and body shape. The examples use a reserved domain. No commercial endpoint is assumed to support either format.
2. Set `ACP_ACCESS_TOKEN` for this local ACP endpoint. For `auth: "bearer"` supply a **different** `ACP_UPSTREAM_TOKEN` valid only at the native service. With `auth: "none"` leave the upstream variable unset. Never put credentials in the mapping or tool arguments. Use a dedicated process and credential pair per user and per service.
3. Run the installed wheel's command or the equivalent source command.

```sh
acp-adapt /absolute/path/bot.json --port 8781
# From the checkout without installing the wheel
PYTHONPATH=src python3 -B -m acp_continuity.adapt /absolute/path/bot.json --port 8781
```

4. In a **separate** MCP server environment supply `ACP_CONSULT_TOKEN_MAP` equal to this provider's `ACP_ACCESS_TOKEN`. Do not give that process the upstream secret. Save the following as a trusted local file and pass `--config /absolute/path/peers.json --allow-loopback` to [the stdio gateway](../consult/server.py). Both processes must run on the same trusted machine for this loopback setup.

```json
{
  "locale": "en-US",
  "peers": [
    {"domain":"places", "alias":"map", "origin":"http://127.0.0.1:8781"}
  ]
}
```

Add a second provider with a new alias, port and credentials under the same domain to enable automatic comparison. Use different domains to control which specialists can see each kind of proposal. A current host sees the new domain enum after restarting the gateway. The built-in gateway sends no remembered context and permits only free, zero-retention reads. Never lower declared terms to pass a filter.

## Mapping rules

* Fixed POST to one endpoint. No redirects, dynamic paths, query strings, arbitrary headers or provider-supplied executable code. The CLI binds only to 127.0.0.1. For the upstream connection the optional `--allow-loopback` flag permits a local test service.
* The `request` object must contain exactly one object equal to `{"$input":"question"}` as a nested value. The adapter replaces that object with the question as a JSON string. It cannot change a header, destination, model or role. Treat the question as untrusted even downstream.
* `textPath` is a nonempty array of object keys and zero-based array indices. It selects one text field in a successful JSON object. The adapter returns that text and an empty source array. If verified citations or domain fields matter, use a [native handler](../../examples/answer.py) with explicit validation.
* `readOnly: true` is the operator's attestation. Specify the actual `priceMicros`, `retentionSeconds` and `etaMs`. The adapter supports one linked account, one locale and one completed answer per request. It does not implement OAuth, variable-price settlement, thread continuity, streaming or agent callbacks. Keep a trusted deployment boundary and use [deployment controls](../../docs/DEPLOYMENT.md).
