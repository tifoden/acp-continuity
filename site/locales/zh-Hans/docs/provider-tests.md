# ACP Continuity 0.1 互操作性工具包

开发新实现时，请先阅读[最小实现指南](baseline.md)。使用[主智能体测试框架](home-tests.md)检查调用方，再运行 `make matrix` 执行双语言交互测试。

依据[协议](specification.md)实现通信的任一方。使用本工具包检查实际通过网络传输的内容。使用其他语言编写的提供方无需安装 ACP SDK 即可运行同一套检查。

| 文件 | 用途 |
| --- | --- |
| [openapi.json](../../../../spec/openapi.json) | 用于公开发现和经身份验证的直接消息的 OpenAPI 3.1.1 契约 |
| [profile.schema.json](../../../../spec/profile.schema.json) | 用于完整 HTTP 正文和单项操作的 JSON Schema 2020-12 |
| [fixtures/](../../../../spec/fixtures/) | 七份完整的示例正文和一组可移植的 42 个拒绝用例 |
| [conformance.py](../../../../spec/conformance.py) | 独立的测试样例校验器和 HTTP 探测工具，可选用内置的参考提供方启动器 |

所有命令均从仓库根目录运行。探测工具只需 Python 3.11 或更高版本以及 `jsonschema`。示例使用 `uv` 隔离测试依赖。

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B spec/conformance.py --reference
uv run --no-project --python 3.13 --with openapi-spec-validator==0.8.5 openapi-spec-validator spec/openapi.json
```

第一条命令先检查测试样例，再启动一个带有两个账号的临时回环服务器，通过 HTTP 对其进行测试，最后关闭服务器。省略 `--reference` 即可只校验本地测试样例。

```text
PASS  7 golden bodies and 42 negative vectors
PASS  15 HTTP exchanges, account isolation checked
```

将 `--check-charset` 与 `--reference` 或 `--origin` 一起使用，可增加一次正文为 UTF-8 但声明其他编码的提案。该可选检查要求返回 HTTP 415。所有运行均会验证完整的响应媒体类型。另请参阅[时间限制](../../../../spec/ROUTING.md)、[操作恢复](../../../../spec/OPERATIONS.md)和[技能契约示例](../../../../examples/contracts/)。

开发新实现时，请下载[仅含规范的 ZIP 压缩包](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip)和 [SHA-256 校验和](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip.sha256)。压缩包包含通信规则、OpenAPI 文档、模式文件、七份示例正文和本地测试契约。只向实现者提供解压后的资料。先固定实现者的源代码版本，再向其提供可执行的测试。要在本地生成相同的压缩包，请运行 `python3 -B spec/bundle.py`。

## 测试其他提供方

**使用专用的测试部署。** 探测工具会提交格式错误的消息，并故意尝试两次核销同一份只读报价。请为此设置一个不访问连接器、不产生副作用、不收费且不保留数据的临时技能。

| 设置 | 测试样例要求 |
| --- | --- |
| 公布的技能 | `org.example.lookup.v1` |
| 语言区域和操作影响 | `en` 和 `read` |
| 报价 | 0 微美元，保留 0 秒，预估 100 毫秒，`requiredContext` 为空列表 |
| 处理函数 | 收到字符串查询后返回 `{"value": input.query}`，保留 Unicode 字符 |
| 不可用的技能 | 拒绝 `org.example.unavailable.v1`，原因为 `skill` |
| 无法满足的预估时间 | 拒绝 `maxEtaMs = 0`，原因为 `latency` |

通过所在环境的密钥管理器提供 `ACP_TEST_TOKEN`。检查账号隔离时，还要提供 `ACP_TEST_OTHER_TOKEN`，对应同一提供方下的**另一个**账号。两个账号均只授权访问此测试样例。如果缺少第二个令牌，探测工具会明确报告已跳过隔离检查。

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B spec/conformance.py --origin https://provider.example
```

将保留的示例源替换为测试源，不带路径或末尾斜杠。只有明确指定 `--allow-loopback` 且主机为地址字面量 `127.0.0.1` 或 `[::1]` 时，才允许使用 HTTP。探测工具采用直连，套接字超时为五秒。它绝不跟随名片或重定向中的 URL，只在需要身份验证的 POST 请求中发送凭据，不打印实际交互的正文或凭据。

在线检查覆盖固定源上的发现、身份验证缺失、版本不兼容、扩展缺失、过早提交输入、混用消息部分类型、整数类型无效、技能或延迟不符合要求时的拒绝、额外上下文、跨账号核销、成功执行以及更换消息 ID 后的重放。[测试样例契约](../../../../spec/contracts/fixtures.md)规定了具体的 HTTP 错误码。探测工具每次运行时都会更换查询内容，验证查询是否完整原样返回，并核对响应 ID、报价有效期和报价条件。失败时退出码非零。通过测试仅表明满足本草案的只读测试样例要求。请另行测试写入审批、并发执行、真实连接器访问和数据处理保证。

## 实现校验器

保留 OpenAPI 文档、Schema 和测试样例的相对目录结构，以便正确解析相对引用。如果已知消息方向，可直接使用对应定义校验。

| 正文 | 相对于当前目录的引用 |
| --- | --- |
| GET 成功响应 | `profile.schema.json#/$defs/Card` |
| POST 请求 | `profile.schema.json#/$defs/Request` |
| POST 成功响应 | `profile.schema.json#/$defs/Reply` |
| 错误 | `profile.schema.json#/$defs/Error` |

Schema 根节点接受联合类型，便于工具检查任意正文。各项操作分别定义在 `$defs/Propose`、`$defs/Offer`、`$defs/Decline`、`$defs/Accept` 和 `$defs/Result` 下，用于校验 `/message/parts/0/data` 处的对象。解析时须执行字节数限制并拒绝重复键。通过代码核实源、消息关联、授权、预算和报价有效期。JSON Schema 会将 `1.0` 这类数值为整数的小数视为整数。为保证可移植性，协议中的整数值字段应以整数字面量输出。

## 移植测试向量

使用[名片](../../../../spec/fixtures/card.json)，将源设为 `https://provider.example` 并将 Unix 时钟固定为 `1700000000`。有效路径为 [propose](../../../../spec/fixtures/propose.json) → [offer](../../../../spec/fixtures/offer.json) → [accept](../../../../spec/fixtures/accept.json) → [result](../../../../spec/fixtures/result.json)。该提案的另一种响应是 [decline](../../../../spec/fixtures/decline.json)。[错误示例](../../../../spec/fixtures/error.json)是一份单独的 HTTP 400 正文。历史时间戳和固定 ID 是特意保留的。开展网络测试时，请生成新 ID 并获取实时有效的报价。

对于 [negative.json](../../../../spec/fixtures/negative.json) 中的每个条目，都从全部标准正文的一份全新副本开始。取出指定的 `fixture`，在名称后附加 `.json` 定位文件，再把 JSON Pointer `pointer` 指向的成员设为 `value`。所有父节点都已存在。`shape` 用例必须无法通过相应消息方向的 Schema 校验。`binding` 用例必须先通过 Schema 校验，再在对照其他消息、已知源或固定时钟进行检查时失败。

该契约采用 [A2A 1.0 直接消息](https://a2a-protocol.org/latest/specification/)、[JSON Schema 2020-12](https://json-schema.org/draft/2020-12) 和 [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html)。
