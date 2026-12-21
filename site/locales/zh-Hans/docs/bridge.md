# 为现有智能体添加 ACP

无需修改服务器即可连接现有的 MCP 工具和 A2A 智能体。可以从读取或单次审批开始。支持异步处理的服务器可以返回 Task。

## ACP Router

使用 Node.js 22.13 或更高版本连接多个只读工具。scan 仅读取本地配置，不启动服务器。init 选择的命令将以你的权限运行，请先检查配置文件。

```sh
npm install acp-continuity-router@0.5.0
npx acp-router scan
npx acp-router init
```

打开 manage 输出的本地私密链接，检查读取权限，将功能相同的工具归为一组并设置上限。策略变更将在下次调用时生效。更改授权或历史记录设置后请重启主机。Router 会比较 ACP 实时报价与用户已审核的 MCP 条件。设有上限的指标如果未知，相应候选项会被排除。可选择记录耗时和评分，无需保存请求或响应正文。

```sh
npx acp-router manage
```

按编号选择可信服务器和只读工具。保存后将输出的条目添加到 MCP 主机并重启主机，保留原始配置。主机选择工具，Router 检查授权并为每次调用选择一个目标。需要逐次确认的写入请使用下方的桥接器。

检查已批准的连接并预览文档搜索的路由依据。此可选示例会连接四个公开端点，请仅使用公开信息。预览可以询价，但不会接受报价或执行工具。如需限制发送仓库路径和软件包名称，请在 manage 中启用标识符过滤。

```sh
npx acp-router demo --skills --config public.json
npx acp-router doctor --config public.json
npx acp-router explain docs.lookup.v1 --config public.json
```

使用临时配置并行执行三项固定的公开查询。除非主动分享，结果仅保存在本地。敏感任务可使用预先批准的精确查询列表，或使用独立的签名 MCP 连接来处理结构化输入和受限媒体引用。

```sh
npx --yes acp-continuity-router@0.5.0 pilot --public
```

使用 impact 离线比较策略变更的影响。开发者预设增加了文档正文获取和示例代码搜索。仅修改策略时，下次调用即生效。更改授权或历史记录设置后需要重启。开启签名恢复功能会在本地保存完整的请求和结果。

```sh
npx acp-router demo --developer --config dev.json
npx acp-router export-policy candidate.json --config dev.json
npx acp-router impact candidate.json --config dev.json
```

[npm 软件包](https://www.npmjs.com/package/acp-continuity-router/v/0.5.0) · [Docker 部署](https://github.com/tifoden/acp-continuity/tree/main/integrations/router/local) · [实测结果](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/local/RESULTS.md)

## 安装

npm CLI 仅需 Node.js 22.13 或更高版本，无需 Python 或 uv。PyPI CLI 使用 Python 3.11 或更高版本。服务端沿用原有运行环境。

### Node.js

```sh
npm install acp-continuity-client@0.4.0-draft.2
npx acp-bridge --read-only --retention 0 --check pencils --mcp stock -- node node_modules/acp-continuity-client/cli/catalog.mjs
export PATH="$PWD/node_modules/.bin:$PATH"
```

Node 示例会启动随包提供的本地服务器，无需外部账户即可看到 `24 available`。

### Python

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install 'acp-continuity[mcp]==0.4.0a1'
```

请选择下列一种方式。仅接入可信、隔离且已限制为只读的服务。示例假定免费且不保留数据。将 `--retention` 设为实际最长保留秒数，将 `--price` 设为以微单位表示的价格。若无法确定条款请停止。桥接器无法强制上游履行承诺。

只使用 A2A 时从安装命令中移除 `[mcp]`。核心没有运行时依赖。请将桥接器环境与现有服务器环境分开。

## MCP stdio

使用工具名称和原有的 MCP 启动命令。把启动命令放在两个连字符之后。

```sh
acp-bridge --read-only --retention 0 --check pencils --mcp stock -- python catalog.py
```

[示例服务器](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/catalog.py)返回 `24 available`。唯一的字符串参数会自动识别。若有多个属性，用 `--argument item` 选择一个，其余属性必须可选。单一文本块或字符串结果可自动返回。对于多字段结构化结果，用 `--field title` 选择一个字段。请将这些选项放在两个连字符之前。桥接器拒绝声明写入或破坏性操作的工具。提示本身无法保证安全。

PyPI · 桥接器使用 MCP SDK 2.3.0。旧版 FastMCP 服务请继续使用原来的解释器，无需修改源码。

```sh
acp-bridge --read-only --retention 0 --check A12 --mcp lookup --legacy --field title -- /path/to/server/.venv/bin/python server.py
```

## MCP Streamable HTTP

指定准确的端点。此方式不会启动子进程。仅在需要 Bearer 认证时设置 `ACP_UPSTREAM_TOKEN`。不接受重定向到其他 URL。

```sh
acp-bridge --read-only --retention 0 --check A12 --mcp lookup --field title --mcp-url https://agent.example/mcp
```

## A2A HTTP+JSON

传入 A2A 1.0 接口基础地址。如未包含 `/message:send`，桥接器将自动追加。除回环 IP 外必须使用 HTTPS。需要 Bearer 认证时请设置 `ACP_UPSTREAM_TOKEN`。

```sh
acp-bridge --read-only --retention 0 --check north --a2a http://127.0.0.1:8011/desk
```

POST 请求发送 `A2A-Version: 1.0`，并将 `Content-Type` 和 `Accept` 设为 `application/a2a+json`。响应支持 `application/a2a+json` 和 `application/json`。以下是响应示例。

```json
{"message":{"role":"ROLE_AGENT","messageId":"reply-123","parts":[{"text":"Open until 18:00"}]}}
```

在另一个终端通过 `uv run --no-project --with a2a-sdk==1.4.1 python desk.py 8011` 启动[示例服务器](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/desk.py)。预期结果为 `Open until 18:00`。此方式只接受一个包含单一文本部分的直接消息。异步结果请使用下文的 Task 模式。不支持流式传输和 JSON-RPC。

## 持续运行

从相同命令中移除 `--check QUESTION`。生成独立的随机令牌并在桥接器和客户端环境中设置。示例使用同一个 shell。

```sh
export ACP_ACCESS_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
acp-bridge --read-only --retention 0 --port 8170 --mcp stock -- python catalog.py &
bridge_pid=$!
# The local client waits up to three seconds for discovery before sending input.
acp-bridge --ask http://127.0.0.1:8170 --retention 0 --check pens
kill "$bridge_pid"
```

启动较慢时请等地址输出。使用 A2A 时将监听端的 `--mcp stock -- python catalog.py` 替换为 `--a2a http://127.0.0.1:8011/desk`。客户端只需要 ACP_ACCESS_TOKEN。上游令牌仅在监听端设置。成功时返回包含 `status`、`text`、`skill`、`offerId`、`messageId` 的 JSON。若执行状态不确定，请在重试前检查上游。不要公开单用户本地监听端。不会转发对话历史、ACP 令牌或任意工具选择。

## 嵌入 Python

```python
import os
from acp_continuity.bridge import a2a_reader, mcp_reader, read_provider

access_token = os.environ["ACP_ACCESS_TOKEN"]
reader = a2a_reader("https://agent.example/desk", token=os.getenv("ACP_UPSTREAM_TOKEN"))
provider = read_provider(reader, access_token=access_token, retention_s=60)
```

同一个提供方也可配合 SDK 的 ASGI 适配器使用。MCP 请换用 `mcp_reader(["python", "catalog.py"], "stock")`。桥接器提供英语 `acp.continuity.answer.v1` 契约。请按用途分离可信提供方。写入请使用下方的审批流程。

## 审批操作

仅使用限定单个操作和账号的可信端点。把准确参数保存在私有 JSON 文件中，选择 reservation、payment 或 message。请核对收款人、货币、费用、取消条款、日期或收件人。重要条件缺失时请勿批准。请勿包含密钥或银行卡信息。示例使用虚构沙箱。

```sh
echo '{"to":"demo@example.invalid","body":"Review the attached plan."}' > message.json
acp-bridge --action message --id demo-001 --retention 60 --input message.json --mcp send --mcp-url https://sandbox.example/mcp
```

发送前在终端核对目标、参数和条款，输入一次性确认码或拒绝。MCP 收到工具参数，A2A 收到数据部分。操作名称不会转换参数或强制商户履约。请仅连接支持此格式的服务。桥接费用与实际交易金额分开计算。

## 恢复任务而不重复提交

只在支持 A2A 1.0 Task 或 MCP 2025-11-25 Tasks 时添加 --task。异步读取用 --read-only 替代 --action。首次批准涵盖状态查询。给相同命令加上 --resume 即可查询待处理结果。示例首次不等待。结果必须为单个文本产物或指定的 MCP 文本字段。

```sh
echo '{"date":"2030-01-01","rooms":1,"totalMinor":15000,"currency":"USD"}' > stay.json
acp-bridge --action reservation --task --wait 0 --id stay-001 --retention 60 --input stay.json --a2a https://sandbox.example/stays
acp-bridge --action reservation --task --wait 0 --id stay-001 --retention 60 --input stay.json --a2a https://sandbox.example/stays --resume
```

~/.acp/bridge 保存操作 ID、请求指纹和待处理任务引用。请保护该目录。恢复需要相同的本地状态、凭据和参数，以及能跨会话保存 Task 的服务器。提交结果不明时先向上游核实。无法保证跨服务恰好执行一次。