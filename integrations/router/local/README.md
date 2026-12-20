# ACP Router for existing MCP hosts

Give one MCP host a reviewed subset of tools from several servers. Node.js 22.13+ runs the router. A local upstream still needs its own runtime. No daemon, model key or shared account is required.

## Start

```sh
npm install acp-continuity-router@0.1.0
npx acp-router init
```

Choose trusted server numbers in preference order, then the read tools to expose. Type `save` and add the printed entry to your host's MCP configuration. Restart the host. Disable overlapping direct tools there to avoid duplicate entries, keeping the source definitions available to the router. Use a separate source file if necessary. Install in a stable directory. Run `npx acp-router config` after moving it.

`scan` only reads local settings. It never executes commands, contacts servers or prints arguments, headers or secrets. It checks user configurations for Claude Code, Claude Desktop, Cursor, VS Code, Gemini CLI, Windsurf and Codex. Use `--from PATH` repeatedly for explicit JSON, JSONC or TOML sources. Project files require an explicit path. Supported maps are mcpServers, servers and mcp_servers. Inspect every selected definition first. Selecting a server can run arbitrary code with your permissions.

## Try a public lookup

```sh
npx acp-router demo --config demo.json
npx acp-router list --config demo.json
```

This connects to the three public documentation endpoints in [example.json](example.json) and saves one read per endpoint. Use public queries only. Copy the printed host entry and ask for the Workers compatibility date setting and the Azure Functions timeout setting. The host chooses the matching tools and combines responses. No account or private document is involved. The demo stores a reference to the installed example file.

## Deployment and scope

Use `serve --config FILE` over stdio, or import `scan`, `snapshot`, `grant`, `connect` and `open` from core.mjs. The host sees the input schema and description. Identical tool names, descriptions and schemas share one route in selection order. The existing Router selector chooses one provider. Different contracts stay separate. Each request rechecks the file and live tool signature. No automatic retry or silent second provider. Re-run init after changes. Stop the host and remove its entry and grants to disconnect.

The owner approves ongoing reads, not writes. Only connect providers independently restricted to reads. Tool hints and descriptions are untrusted. Missing hints require your review. Do not send private arguments on a shell command line. Responses can contain malicious instructions. Use the separate consent-gated bridge for actions. No native ACP offers, cross-service OAuth import or claims about retention apply to these direct MCP routes.

The default grant file is ~/.acp/router.json. Protect it and the original settings. Credentials remain at the source. Standard JSON env, headers, Codex http_headers, env_http_headers, bearer_token_env_var and simple `${env:NAME}` or `${NAME}` substitutions are supported. Secrets are read at startup. Restart after rotation. Browser sessions, custom launchers, SSE-only endpoints and dynamic IDE inputs may need a separate connector. Relative commands run from the source directory. Only use HTTPS or literal loopback HTTP.

## Container

From this directory build the image and keep its private volume. The example uses only public HTTP servers.

```sh
docker build -t acp-router:0.1.0 .
docker volume create acp-config
docker run --rm -v acp-config:/home/node acp-router:0.1.0 demo --config /home/node/router.json
docker run --rm -i --read-only -v acp-config:/home/node:ro acp-router:0.1.0 serve --config /home/node/router.json
```

Use the last command as the host's executable and arguments. For your own HTTP definitions mount a dedicated file read-only at the same path on both runs, replace demo with `init --from /settings.json` and use `-it` during setup. Host-local binaries are unavailable inside the container unless installed there. Never mount a home directory or the Docker socket.
