# 测试主智能体

[主智能体测试框架](../../../../spec/home/check.py)通过 HTTP 观察客户端。每个场景都会启动相互隔离的回环端点和一个客户端进程，检查发出的请求及客户端作出的决策。服务器仅使用 Python 标准库和[公开名片样例](../../../../spec/fixtures/card.json)，不导入任何 ACP SDK。另一端由[提供方测试框架](provider-tests.md)检查。

模拟环境使用 `org.example.route.read.v1` 执行读操作，使用 `org.example.route.write.v1` 模拟写操作。两者都返回一张模拟票据。独立的提供方探测工具使用只读技能 `org.example.lookup.v1`，该技能无需上下文，会原样返回查询内容。[测试样例契约](../../../../spec/contracts/fixtures.md)规定了数据结构和拒绝时的行为。

## 运行参考客户端

在仓库根目录使用 Python 3.11 或更高版本。对于 TypeScript，请使用 Node.js 22 或更高版本，先用 `npm ci` 和 `npm run build` 这两条命令在 `sdk/typescript` 目录下构建[客户端](typescript-sdk.md)。

```sh
python3 -B spec/home/check.py
python3 -B spec/home/check.py --driver typescript
python3 -B spec/home/check.py --json > home-report.json
```

参考实现通过测试时，最后会显示 `144/144 assertions across 10 home scenarios`。如果客户端在协商之后才发现缺少批准，检查次数可能不同。退出码 0 表示所有检查都已通过，退出码 1 表示至少有一项检查失败。`driver` 检查失败通常是因为子进程超时、不可用、异常退出或标准输出无效。请先核实构建结果。

JSON 报告包含 `suite`、通信协议版本 `version`、`driver`、通过和失败计数 `passed` 与 `failed`，以及 `assertions` 数组。每个条目都有稳定的用例名、断言名和布尔结果，例如 `{"case":"lost-reply","assertion":"one-accept","passed":true}`。报告不包含原始流量、子进程输出、审批内容或凭据。

## 测试内容

| 用例 | 预期行为 |
| --- | --- |
| `discovery` | 跳过扩展版本不兼容、有未知必需扩展、技能版本不同、含替代 URL 或重定向、技能重复或技能被本地策略禁止的候选方。忽略未知的可选扩展。 |
| `decline` | 收到繁忙回复后继续处理，接受一份有效报价。 |
| `context-denied` | 拒绝要求提供任务策略禁止、提供方策略禁止或本地不存在的键的报价。 |
| `invalid-offers` | 如果价格、保留期限或延迟超限，操作影响、语言区域或技能被更改，有效期无效，消息关联错误，或混用消息部分类型，则拒绝报价。复用请求消息 ID、上下文键重复、价格为布尔值、包含额外条件或采用任务封装格式时，也要拒绝报价。 |
| `baseline-order` | 按键数、价格、保留期限、预估延迟和配置顺序比较六份报价。 |
| `write-no-approval` | 缺少审批机制时不发送接受消息。 |
| `write-denied` | 展示确切的报价、目标、输入和上下文。用户拒绝时停止。 |
| `write-approved` | 只接受经过审批的确切数据，仅一次。 |
| `lost-reply` | 接受报价后若连接中断，则停止处理。保留标识符以便核实结果。 |
| `mismatched-result` | 报价 ID 不正确时，将结果视为不确定。绝不发送给备用提供方。 |

额外检查覆盖匿名发现、准确的目标地址、每个源独立使用的凭据、请求头、消息 ID、声明的条件、模拟隐私标记、审批界面所见数据和最小披露。测试框架使用获选端点生成的不可预测结果验证每次成功调用。费用、标识符和操作影响均为模拟内容，写操作不会创建实际资源。

## 接入第三方客户端

用任意语言编写一个小型本地适配器。可参考 [Python 适配器](../../../../spec/home/python_driver.py)或 [TypeScript SDK 的 Node 适配器](../../../../spec/home/typescript_driver.mjs)。将要运行的程序直接放在 `--` 后。测试框架不会调用 shell。

```sh
python3 -B spec/home/check.py --json -- node ./my-home.mjs
```

每个进程从标准输入读取一个 UTF-8 JSON 对象，直到文件结束。执行一次委托，再向标准输出写入一个 UTF-8 JSON 对象。即使遇到正常拒绝或结果不确定的情况，进程也应以成功状态退出。每个进程的时限为八秒。不要向标准输出写入日志。

| 输入字段 | 适配器行为 |
| --- | --- |
| `version` | 预期为字符串 `0.1`。 |
| `peers` | 有序对象数组，包含 `origin`、`token`、`skills` 和 `contextKeys`。两个列表都是允许列表。空列表不授予任何权限。只在这些测试中允许以回环地址字面量使用 HTTP。 |
| `skill`、`input`、`memory` | 传入确切的带版本号技能 ID、模拟输入对象和单独的私有记忆对象。 |
| `policy` | 使用 `locale`、`effect`、`maxPriceMicros`、`maxRetentionSeconds`、`maxEtaMs` 和任务允许列表 `allowedContext`。同时应用任务和对端的限制。 |
| `approval` | 值为 `omit` 时不提供审批回调。值为 `allow` 或 `deny` 时，记录每次审批所展示的内容并返回相应的布尔值。 |

只返回下列输出字段。`provider` 使用配置的源，`messageId` 使用**接受请求**的 ID。`reviews` 的每个元素都完整保留一次审批所展示的内容，包含 `provider`、`offer`（完整操作载荷）、`input` 和 `context` 字段。未执行回调时，返回空数组。

| `status` 的值 | 其他字段 |
| --- | --- |
| `ok` | `reviews`、`provider`、`offerId`、`messageId`、`output` |
| `uncertain` | `reviews`、`provider`、`offerId`、`messageId` |
| `no-route` 或 `approval-required` | `reviews` |

写入审批缺失或未获批准时，返回 `approval-required`。如果没有提供回调，可以在发现流程开始前停止。即使审批被拒绝，也要在 `reviews` 中记录一次审批内容。如果没有符合条件的报价，返回 `no-route`。发送接受消息后，如果未收到结果、结果无效或与请求不匹配，返回 `uncertain` 并保留用于核实结果的原始字段。绝不能将该状态改为 `no-route`。这些状态名称仅用于本地测试适配器，绝不通过网络发送。

如果源或凭据重复，在发送任何请求之前就应返回 `no-route` 和空的审批记录列表。如果提供了回调，读操作也要执行回调。如果回调拒绝读操作，返回 `approval-required`。如果经过审批的报价在发送接受消息之前过期，返回 `no-route`。这两种情况下都要保留所有已完成的审批记录。不得向配置中的对端发送针对其他源的报价的接受消息。报告成功之前，先按照所选测试样例的契约校验输出。

## 适用范围

本套件在采用基准排序且每次重新发现的条件下检查 [0.1 直接消息规范](specification.md)。为便于比较，请关闭自定义排序、缓存和提供方偏好。HTTP 测试样例使用 Content-Length、模拟数据和回环地址。测试框架无法核实内部记忆保留情况、界面完整性、其他进程中的执行、发往无关主机的流量或生产环境 TLS。它使用本地用户权限运行所提供的程序。请在隔离的测试环境中使用可信适配器，切勿提供真实账号凭据。样例中的审批行为仅供测试。
