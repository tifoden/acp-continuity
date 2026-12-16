# Serve and call a skill from Node.js

Build a read-only library catalog and ask it whether a book is available at the user's preferred branch. The provider and home run in one Node process with an HTTP boundary between them. The example uses JavaScript modules and the compiled TypeScript SDK.

## Build the SDK

Use Node.js 22 or newer with npm. If you already cloned the repository, start at its root and skip the first two commands.

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
cd sdk/typescript
npm ci
npm run build
```

Stay in `sdk/typescript`. The build creates `dist/index.js`. You can import it directly without publishing a package or installing a global compiler.

## Define the service and its client

Save this as `catalog.mjs` in `sdk/typescript`. The example contract `org.example.library.stock.v1` takes a catalog ID, requires a branch and returns a boolean. The sample checks both sides of that agreement.

```javascript
import { randomBytes } from "node:crypto";
import { Provider, Router, serve } from "./dist/index.js";

const id = "org.example.library.stock.v1";
const token = randomBytes(32).toString("hex");
const stock = new Map([["Juniper", ["A17"]], ["Willow", []]]);
const valid = out => Object.keys(out).length === 1 &&
  typeof out.available === "boolean";

const library = new Provider({
  name: "Library catalog",
  credentials: [{ token, principal: "reader", skills: [id] }],
  skills: [{
    id,
    description: "Check a title at one branch",
    requiredContext: ["branch"],
    validateInput: (data, ctx) => Object.keys(data).length === 1 &&
      data.bookId === "A17" && stock.has(ctx.branch),
    handler: (data, ctx) => ({
      available: stock.get(ctx.branch).includes(data.bookId)
    }),
    validateOutput: valid
  }]
});

const server = await serve(library);
try {
  const peer = { origin: server.origin, token, skills: [id], contextKeys: ["branch"] };
  const home = new Router([peer], { allowLoopback: true });
  const memory = { branch: "Juniper", readingList: ["A17", "B16"] };
  const result = await home.delegate(id, { bookId: "A17" }, {
    memory,
    policy: { allowedContext: ["branch"] }
  });
  if (!valid(result.output)) throw new Error("Invalid stock result");
  console.log(memory.branch, result.output.available ? "in stock" : "unavailable");
} finally {
  await server.close();
}
```

## Run a lookup

```sh
node catalog.mjs
```

```text
Juniper in stock
```

Set `memory.branch` to `"Willow"` and try again. The same skill now returns `Willow unavailable`. Only the catalog ID and the selected branch reach the handler. The home keeps the reading list.

## Know which permission applies

The provider's credential grants access to one skill. At home, `contextKeys` limits disclosure to this provider and `allowedContext` limits disclosure for this task. Both must permit the branch. Set either list to `[]` and the router rejects the offer with code `no-route`.

The Node provider supports reads. An application calling a write-capable provider must collect local approval. If an acceptance fails with code `uncertain`, preserve the provider and message identifiers and check the outcome before taking further action.

See the [TypeScript SDK reference](https://github.com/tifoden/acp-continuity/blob/main/sdk/typescript/README.md) for package installation, deployment and error handling.
