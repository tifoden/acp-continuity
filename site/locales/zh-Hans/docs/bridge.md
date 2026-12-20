# 为现有智能体添加 ACP

无需修改服务器即可接入一个只读 MCP 工具或 A2A 智能体。桥接器通过本机 HTTP 协商 ACP 0.1 条款，仅向选定的服务发送问题。请准备 Python 3.11 或更高版本、Git 和 uv，并在新目录中开始。

## 安装

此版本固定到一个 Git 提交。已发布的 0.3.0a1 尚未包含这个命令。

```sh
uv venv --python 3.13
uv pip install 'acp-continuity[mcp] @ git+https://github.com/tifoden/acp-continuity.git@f11ab924d9cf3f0360356bbe399f2e4703e88aab'
. .venv/bin/activate
```

请选择下列一种方式。仅接入可信、隔离且已限制为只读的服务。示例假定免费且不保留数据。将 `--retention` 设为实际最长保留秒数，将 `--price` 设为以微单位表示的价格。若无法确定条款请停止。桥接器无法强制上游履行承诺。

只使用 A2A 时从安装命令中移除 `[mcp]`。核心没有运行时依赖。请将桥接器环境与现有服务器环境分开。

## MCP stdio

使用工具名称和原有的 MCP 启动命令。把启动命令放在两个连字符之后。

```sh
acp-bridge --read-only --retention 0 --check pencils --mcp stock -- python catalog.py
```

[示例服务器](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/catalog.py)返回 `24 available`。唯一的字符串参数会自动识别。若有多个属性，用 `--argument item` 选择一个，其余属性必须可选。单一文本块或字符串结果可自动返回。对于多字段结构化结果，用 `--field title` 选择一个字段。请将这些选项放在两个连字符之前。桥接器拒绝声明写入或破坏性操作的工具。提示本身无法保证安全。

桥接器使用 MCP SDK 2.3.0。旧版 FastMCP 服务请继续使用原来的解释器，无需修改源码。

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

在另一个终端通过 `uv run --no-project --with a2a-sdk==1.4.1 python desk.py 8011` 启动[示例服务器](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/desk.py)。预期结果为 `Open until 18:00`。此方式只接受一个包含单一文本部分的直接消息。Task、流式传输和 JSON-RPC 需要其他适配器。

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

同一个提供方也可配合 SDK 的 ASGI 适配器使用。MCP 请换用 `mcp_reader(["python", "catalog.py"], "stock")`。桥接器提供英语 `acp.continuity.answer.v1` 契约。请按用途分离可信提供方。此方式不支持上游自主签名或写入。
