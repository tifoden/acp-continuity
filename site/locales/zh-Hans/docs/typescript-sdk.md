# TypeScript 版 ACP Continuity

npm CLI 使用内置的 Python 桥接器。请安装 uv 或将 ACP_PYTHON 指向 Python 3.11 以上的解释器。MCP 需要 mcp==2.3.0。 [ACP Bridge](https://tifoden.github.io/acp-continuity/docs/bridge/).

这个适用于 Node.js 22 及更高版本的 ESM 软件包实现了 ACP Continuity 0.1 通信协议草案中的主智能体路由器和只读提供方。两者均无需 Python 或其他运行时依赖。

```sh
npm install https://github.com/tifoden/acp-continuity/releases/download/v0.4.0-draft.1/acp-continuity-client-0.4.0-draft.1.tgz
```

## 尝试一次真实交互

在当前目录中用前两条命令运行 Node 测试。可选的跨语言检查还需要 Python 3.11 或更高版本。

```sh
npm ci
npm test
npm run test:interop
```

最后一条命令使用临时令牌，在回环端口上启动 Python 提供方。Node 客户端会发现它的街区查询技能，处理语言区域不匹配的情况，拦截未经授权的上下文请求，最后在一个字段获得授权时成功调用。Python 测试会检查处理函数的每次调用。无需托管机器人服务的账号。

## 在应用中使用

用 `npm pack` 打包前，请先执行 `npm ci`。在需要此软件包的项目中安装生成的 tar 归档。例如，在该项目中运行 `npm install /path/to/acp-continuity-client-0.4.0-draft.1.tgz`。为每个对端配置一个不带末尾斜杠或路径的规范化 HTTPS 源，以及由相应提供方签发的独立 Bearer 令牌。本示例假定提供方已实现互操作性测试所用的查询技能。

```ts
import { Router } from "acp-continuity-client";

const skill = "org.example.district.lookup.v1";
const origin = process.env.ACP_ORIGIN;
const token = process.env.ACP_TOKEN;
if (!origin || !token) throw new Error("Configure the provider first");

const home = new Router([
  { origin, token, skills: [skill], contextKeys: ["district"] }
], { timeoutMs: 10_000 });

const result = await home.delegate(skill, { query: "quiet café" }, {
  policy: { locale: "en-US", allowedContext: ["district"] },
  memory: { district: "Riverside", unrelated: "stays here" }
});

if (typeof result.output.value !== "string") throw new Error("Unexpected result");
console.log(result.provider, result.output.value);
```

使用 `await home.discover()` 可在不发送凭据的情况下查看受支持的技能 ID。返回值按配置顺序为每个对端提供一个 `{provider, skills}`。技能列表为 `null` 表示名片不兼容或无法访问。每次委托时，路由器都会重新获取并检查名片。

## 提供技能

这个本地提供方实现了上面的街区示例。请在单独的 Node 进程中运行，并在两个进程中使用同一个临时令牌。本地客户端须使用打印出的源，并在路由器上明确设置 `allowLoopback: true`。应用关闭时调用 `await server.close()`。

```ts
import { Provider, serve } from "acp-continuity-client";

const id = "org.example.district.lookup.v1";
const token = process.env.ACP_TOKEN;
if (!token) throw new Error("Set a temporary ACP_TOKEN");

const provider = new Provider({
  name: "District demo",
  credentials: [{ token, principal: "demo-account", skills: [id] }],
  skills: [{
    id, description: "Echo a question with its district",
    locales: ["en-US"], requiredContext: ["district"],
    validateInput: (i, c) => typeof i.query === "string" && typeof c.district === "string",
    handler: (i, c) => ({ value: i.query!, area: c.district! }),
    validateOutput: o => typeof o.value === "string" && typeof o.area === "string"
  }]
});

const server = await serve(provider);
console.log(server.origin);
```

提供方可以对外提供多项技能，各自设置不同的 `locales`、`requiredContext`、`etaMs`、`priceMicros` 和 `retentionSeconds`。每份凭据都有明确的授权列表。处理函数可选的第三个参数包含 `principal`、`skill`、`locale`、`offerId` 和 `messageId`。使用已验证的主体选择提供方本地账号。可选的输入和输出校验器同步运行，必须返回字面量 `true`。处理函数可以返回 JSON 对象或 Promise。请使用只读连接器，并落实对外声明的数据保留策略。提供方会拒绝写操作提案。

采用 TLS 部署时，在可信 TLS 终止代理后方，将 `provider.handler("https://agent.example")` 挂载为 Node HTTP 请求监听器。请显式配置对外公布的公开源。在网关设置请求限制和超时。待处理的报价绑定到单一凭据，并在调用应用代码前在内存中核销。采用此实现时，每个源运行一个进程。多工作进程部署需要支持原子操作的共享预留记录存储。默认有效期为 60 秒，最多允许 4,096 份待处理报价，可通过 `ttlSeconds` 和 `capacity` 配置。

若要对 Node 运行独立的符合性测试工具包，请在 `ACP_TEST_TOKEN` 和 `ACP_TEST_OTHER_TOKEN` 中分别设置两份不同的一次性测试凭据。构建后运行 `node test/provider.mjs`，保持标准输入打开。此测试服务公布英文技能 `org.example.lookup.v1`。在另一终端进入仓库根目录，使用相同的凭据，把打印出的源传给 `python3 spec/conformance.py --allow-loopback --origin ORIGIN`。请确保已安装 `jsonschema`。关闭标准输入或发送 SIGTERM 即可结束测试服务。

## 做出路由决策

1. 最多配置 64 个受信任的对端。对端的可选 `skills` 列表限制可以向该对端发送哪些提案。空列表表示拒绝所有技能。路由器绝不跟随重定向。仅在使用 HTTP 回环地址字面量测试时启用 `allowLoopback: true`。
2. 选择带版本号的技能 ID，确保应用了解它的输入和输出契约。第二个参数只传入获准发送的任务输入。获选提供方会收到**该对象的全部内容**。不要把对话记录和凭据放进去。
3. 路由器会并行向符合条件的对端发送技能、语言区域、操作影响和各项限制。这些字段也属于对外披露的信息。默认策略请求英文读操作，费用为零，保留时间为零秒，预估用时不超过 30 秒。
4. 提供方要求的键必须存在于记忆中，并同时得到 `policy.allowedContext` 以及该对端任何 `contextKeys` 限制的允许。任务的允许列表默认为空。每个获准共享的键都包含其完整的嵌套值。因此，应尽可能细分键的范围。
5. 路由器优先选择所需键最少的报价。若数量相同，则依次选择价格更低（百万分之一美元）、保留期限更短（秒）、预估延迟更短（毫秒）以及配置顺序更靠前的对端。`result.decisions` 说明各对端获选、符合条件或被跳过的原因。提供方声明的条件能否落实，取决于其自身执行情况。
6. 只有获选提供方会收到接受消息。应根据技能契约校验 `result.output`，并将其作为不可信数据处理。路由器绝不会执行输出内容或将其写入主智能体记忆。

## 批准写操作

将 `policy.effect = "write"` 与可信的应用回调配合使用。回调收到一份不可更改的快照，其中包含本次操作确切的提供方、条件、输入和上下文。向用户展示这些值，仅在获得批准后返回字面量 `true`。同一回调也可以用于控制敏感读操作。

```ts
import type { Approval, Router } from "acp-continuity-client";

async function submit(home: Router, confirmAction: (a: Approval) => Promise<boolean>) {
  return home.delegate("org.example.draft.save.v1", { title: "Review" }, {
    policy: { effect: "write", maxPriceMicros: 0 },
    approve: confirmAction
  });
}
```

## 处理失败

捕获 `DelegationError` 并检查它的 `code`。SDK 不会转发提供方返回的原始错误文本。

| 错误码 | 含义 |
| --- | --- |
| `invalid-config`、`invalid-request` | 检查源、令牌格式、策略、JSON 值和大小。 |
| `no-route` | 没有符合条件的报价。检查错误对象的 `decisions`。 |
| `approval-required`、`denied`、`expired` | 未批准、拒绝批准或批准太晚。没有发出接受消息。 |
| `replay`、`capacity` | 报价重复或本地重放缓存已满。 |
| `uncertain` | 已尝试接受报价。再次尝试前，使用 `provider`、`offerId` 和 `messageId` 向提供方核实执行结果。切勿自动重试。 |

客户端在每个路由器中最多保留 4,096 个已核销的报价 ID，保存 120 秒。这是一项内存级保护措施。提供方仍需以原子方式保证一次性执行，并自行控制分布式环境中的副作用。尝试接受报价后，路由器绝不会重试或切换到备用提供方。

每次 HTTP 交互都有独立的 `timeoutMs` 限制，默认为 30,000 毫秒。审批时间单独计算，发送前会再次检查报价。每个正文最大 1 MiB，JSON 深度最多为 64。请使用普通 JSON 对象，避免使用 getter、类实例、稀疏数组、不安全的整数或非有限数。Bearer 令牌始终保留在服务端。处理敏感流量时，请关闭 HTTP 调试和载荷日志。
