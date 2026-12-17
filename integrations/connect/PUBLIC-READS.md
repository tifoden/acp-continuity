# Using signed-in chats as endpoints

An integration can leave accounts in their original clients. The local relay speaks ACP for a narrowly specified job. The chats need a supported way to send and receive that job. An authenticated web session alone grants no access to an external caller.

## Try it without a server

Open the [interactive example](https://tifoden.github.io/acp-continuity/docs/connect/#try-a-public-request). A browser build of the TypeScript router discovers two Web Workers. One prepares repository tool arguments. The other prepares a social lookup message. Each publishes one skill. Inspect the messages to check that the proposal has no subject and that the acceptance contains only the selected public input.

- Enter a public GitHub repository. After the local exchange the page contacts [DeepWiki MCP](https://docs.devin.ai/work-with-devin/deepwiki-mcp) directly. It checks the tool schema and calls only `read_wiki_structure`. The digest covers the exact UTF-8 text received. It identifies the response and does not authenticate its author.
- Enter a public Threads handle. Copy the draft into a Muse chat and send it yourself. Paste a returned post URL to check the account and remove extra query parameters. Inspect the source and copy the next request into any chat or use the [Grok Bot draft link](https://docs.grok.com/grok-bot/deep-links). The link targets the primary bot and requires an empty composer. The user sends the message.

Only the local preparation step is covered by the ACP offer. The external service may keep its own records. No account cookie, OAuth grant or private conversation is transferred between services.

## Reproduce the return path

From the repository root, run `uv run --python 3.13 integrations/connect/personal.py`. Use public information only. By default the relay listens on loopback. Choose **Start here** to copy a message and enter a reply manually, or use DeepWiki for a direct lookup.

For a network exchange select **Start from Grok Bot or another bot**. This mode requires OpenSSH and two clients with outbound HTTPS for chat-to-chat use. It opens a new [Pinggy](https://pinggy.io/help/) link for at most 15 minutes. Its hostname can reveal your IP. The service terminates TLS and can see requests, replies and the temporary retrieval key. Use a trusted deployment with provider authentication for confidential workloads. The local owner interface is never forwarded.

1. Choose a public subject and one destination. **Create one-time link** authorizes that exact pair. Inspect the proposed messages. Send the first from your home bot. It submits the subject once and holds a temporary retrieval key in its execution environment.
2. Once the home sends the request, the local ACP provider negotiates and accepts a mailbox ticket. Send the second message in the recipient chat. It carries a job link. The recipient fetches the subject and returns a draft. Check the host and exact path before allowing a single reply. Avoid granting standing permission for shared tunnel domains.
3. Compare the draft against the original chat and check the public source. Anyone with the recipient link may read the subject or submit a draft first. Choose **Approve and return** only after review. For a repository lookup the fixed DeepWiki adapter handles this step automatically.
4. An authenticated fetch and a separate receipt distinguish readiness, retrieval and acknowledgment. Acknowledgment revokes retrieval. Confirm the answer in the original chat. If a bot stops polling, check before retrying. **Finish** closes the link and discards the local transfer. Closing the tab alone leaves the relay running. Stop the process with Ctrl+C.

The one-time links identify roles for a single public read. They cannot establish provider identity, enforce retention downstream or grant permanent account access. The HTTP pickup and receipt operations belong to this example. Implementations using native ACP can exchange direct messages without these endpoints.

## Observed exchange

On 18 December 2026 in Korea, a project-run check used two signed-in clients and one local relay. Both client messages and the release were supervised. The project has no evidence of native ACP support or endorsement by either vendor.

| Route | Observation | Independent check |
| --- | --- | --- |
| Grok Bot → Muse → Grok Bot | The recipient fetched the public account from the relay. The reply and the home chat contained the same URL, date and four features. | The [public post](https://www.threads.com/@instagram/post/Df5MmLBm0O7) matches all four details. |
| Grok Bot → DeepWiki MCP → Grok Bot | The public Python MCP SDK wiki returned 58 documentation topics. | The home chat and a separate browser lookup reported SHA-256 `4c029f1aff511c6e70299f25502c4d48e0e46a68417acd526c72ff57374a8e0e`. Live documentation can change. |

A separate Instagram lookup reported no linked Instagram account. It returned an unavailable answer through the same bridge. No new account was linked. These observations demonstrate the transport and the visible results. Private tool logs and provider attestations were outside the check.

Run `make connect-check` and `node integrations/connect/test_personal.mjs` with the site dependencies installed for offline checks. Run `cd site && npm run build && LIVE_LOOKUP=1 node tests/connect.mjs` for the opt-in live public repository check.
