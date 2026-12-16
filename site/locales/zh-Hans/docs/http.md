# 为现有 HTTP 机器人接入 ACP

运营方可以通过本地配置文件，将一个已获授权的 JSON 端点作为只读专业智能体对外提供。原有服务继续使用自己的账号、连接器运行环境和 API。此适配器将请求映射到[通用回答契约](contracts.md)。利用[咨询网关](consult.md)，现有 stdio MCP 宿主无需修改即可调用由这些专业智能体组成的候选池。

```text
MCP host → ask_specialist(domain, question) → local ACP home
                                               ├─ discovery and quote → adapter A
                                               ├─ discovery and quote → adapter B
                                               └─ accept on B → its existing bot API
```

## 无账号验证

```sh
uv run --no-project --python 3.13 --with mcp==2.3.0 python -B integrations/http/pilot.py
```

这个[试点示例](../../../../integrations/http/pilot.py)运行真实的 MCP 客户端和服务器，以及三个 ACP 提供方和三个本地 JSON 服务。其中两个提供方在同一领域参与报价。预估用时最短的合格报价获选。测试要求只向获选的原生服务发出一次请求，且仅携带问题和该服务自身的凭据。测试还会检查原生响应中未用到的字段是否全部留在 MCP 之外。所有答案均为模拟数据。

## 配置一项现有服务

先确认此服务已获准为该用户提供服务，支持只读模式，并且能履行价格和保留期限承诺。适配器无法强制下游工具落实权限限制或删除数据。不要绑定能够按请求发送消息或修改数据的通用智能体。

1. 对于简单的问答 JSON 服务，复制 [bot.json](../../../../integrations/http/bot.json)。对于采用聊天消息格式的非流式服务，复制 [chat.json](../../../../integrations/http/chat.json)。设置 HTTPS 源、路径、语言区域、服务条件和正文结构。示例使用保留域名，不预设任何商业端点支持这两种格式。
2. 为此本地 ACP 端点设置 `ACP_ACCESS_TOKEN`。如果使用 `auth: "bearer"`，请另行提供**不同的** `ACP_UPSTREAM_TOKEN`，仅在原生服务中有效。如果使用 `auth: "none"`，请勿设置上游变量。切勿把凭据放入映射或工具参数。为每位用户的每项服务分别配置专用进程和独立的一对凭据。
3. 运行已安装的 wheel 包所提供的命令，或运行对应的源码命令。

```sh
acp-adapt /absolute/path/bot.json --port 8781
# From the checkout without installing the wheel
PYTHONPATH=src python3 -B -m acp_continuity.adapt /absolute/path/bot.json --port 8781
```

4. 在**独立的** MCP 服务器环境中，将 `ACP_CONSULT_TOKEN_MAP` 设为此提供方的 `ACP_ACCESS_TOKEN`。不要向该进程提供上游密钥。将以下内容存为可信的本地文件，并把 `--config /absolute/path/peers.json --allow-loopback` 传给 [stdio 网关](../../../../integrations/consult/server.py)。采用这种回环配置时，两个进程必须运行在同一台受信任的机器上。

```json
{
  "locale": "en-US",
  "peers": [
    {"domain":"places", "alias":"map", "origin":"http://127.0.0.1:8781"}
  ]
}
```

在同一领域下，用新的别名、端口和凭据添加第二个提供方，即可自动比较报价。通过划分领域，可以控制哪些专业智能体能看到各类提案。重启网关后，当前宿主就能看到新的领域枚举。内置网关不会发送记忆中的上下文，只允许免费且执行后不保留数据的读操作。不得为了通过筛选而调低声明的条件。

## 映射规则

* 仅向一个固定端点发送 POST 请求。不允许重定向、动态路径、查询字符串、任意请求头或由提供方提供的可执行代码。命令行工具只绑定到 127.0.0.1。连接上游时，可通过 `--allow-loopback` 参数允许访问本地测试服务。
* `request` 对象的嵌套值中必须恰好有一个对象等于 `{"$input":"question"}`。适配器会将该对象替换为 JSON 字符串形式的问题。问题不能改变请求头、目标地址、模型或角色。即使在下游，也要将问题视为不可信数据。
* `textPath` 是由对象键和从零开始的数组下标组成的非空数组。它从成功响应的 JSON 对象中选出一个文本字段。适配器返回该文本和一个空的来源数组。如果需要经过验证的引文或领域字段，请使用带显式校验的[原生处理函数](../../../../examples/answer.py)。
* `readOnly: true` 是运营方对只读行为的声明。请指定实际的 `priceMicros`、`retentionSeconds` 和 `etaMs`。适配器支持一个关联账号、一种语言区域，每次请求返回一份完整答案。它不实现 OAuth、动态价格结算、会话线程延续、流式传输或智能体回调。请维护可信的部署边界，并采用[部署控制措施](deployment.md)。
