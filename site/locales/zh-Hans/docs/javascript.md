# 在 Node.js 中提供和调用技能

搭建一个只读的馆藏目录，查询用户偏好的分馆是否有某本书。提供方和主智能体在同一个 Node 进程中运行，彼此通过 HTTP 通信。示例使用 JavaScript 模块和编译后的 TypeScript SDK。

## 构建 SDK

请使用 Node.js 22 或更高版本以及 npm。如果已经克隆了仓库，请从仓库根目录开始，跳过前两条命令。

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
cd sdk/typescript
npm ci
npm run build
```

留在 `sdk/typescript` 目录下。构建过程会生成 `dist/index.js`。可以直接导入该文件，无需发布软件包或全局安装编译器。

## 定义服务及其客户端

把以下代码保存为 `catalog.mjs`，放在 `sdk/typescript` 目录下。示例契约 `org.example.library.stock.v1` 接收馆藏目录 ID，要求提供分馆，并返回一个布尔值。示例会在双方分别校验这份约定。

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

## 执行查询

```sh
node catalog.mjs
```

```text
Juniper in stock
```

将 `memory.branch` 设为 `"Willow"` 后再试一次。同一技能现在会返回 `Willow unavailable`。处理函数只会收到馆藏目录 ID 和选定的分馆。阅读清单留在主智能体。

## 了解各项权限的作用

提供方的凭据只授权访问一项技能。在主智能体一侧，`contextKeys` 限制可以向此提供方披露的内容，`allowedContext` 则限制本次任务可披露的内容。两者都必须允许共享分馆。将任一列表设为 `[]`，路由器就会拒绝该报价并返回错误码 `no-route`。

Node 提供方支持读操作。调用具备写入能力的提供方时，应用必须在本地取得批准。如果接受报价时出现错误码 `uncertain`，请保留提供方信息和消息标识符，核实执行结果后再采取后续行动。

软件包安装、部署和错误处理详见 [TypeScript SDK 参考文档](https://github.com/tifoden/acp-continuity/blob/main/sdk/typescript/README.md)。
