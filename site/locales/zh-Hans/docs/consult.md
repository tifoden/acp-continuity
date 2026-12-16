# 一个 MCP 宿主接入多项专业服务

现有 stdio MCP 宿主可直接连接兼容 [ACP Continuity](../../../../README.md) 的提供方，无需编写路由器或修改宿主。宿主只会看到一个工具 `ask_specialist(domain, question)`。本地配置文件决定每个领域允许哪些提供方参与报价。宿主在工具调用中不提供端点或凭据。

## 试用三个本地提供方

在仓库根目录下使用 [uv](https://docs.astral.sh/uv/) 运行以下命令。首次运行会下载 Python 依赖。测试通过 stdio 使用[官方 MCP SDK](https://py.sdk.modelcontextprotocol.io/client/)，并通过回环连接调用实际的 ACP 路由器。

```sh
uv run --no-project --with mcp==2.3.0 --python 3.13 python -B integrations/consult/test_consult.py
```

在接受 `mcpServers` 配置项的宿主中注册以下服务器。请替换脚本的绝对路径，必要时也为 `uv` 指定绝对路径。采用其他配置格式的宿主可在 stdio 设置中使用相同的命令和参数。

```json
{
  "mcpServers": {
    "consult": {
      "command": "uv",
      "args": [
        "run", "--no-project", "--with", "mcp==2.3.0", "--python", "3.13",
        "python", "-B", "/absolute/path/acp-continuity/integrations/consult/server.py", "--demo"
      ]
    }
  }
}
```

连接后，请尝试以下工具参数。

```json
{"domain":"places","question":"Where can I take a walk in Riverside?"}
```

演示会启动三个独立的 HTTP 提供方，各自返回固定答案。其中两个在 `places` 领域参与报价。两者的费用和隐私条件相同，因此预估延迟更低的 `map` 获选。只有 `map` 会收到问题。工具会同时以结构化内容和 JSON 文本块的形式返回以下对象。

```json
{
  "domain": "places",
  "provider": "map",
  "text": "Try the trail through Greenway Park in Riverside.",
  "sources": []
}
```

试用 `{"domain":"coding","question":"How do I run the built-in Python test runner?"}`，即可访问独立的 `dev` 候选池。演示不需要提供方账号或外部模型。

## 连接已获批准的服务

1. 向每个提供方索取其 ACP Continuity HTTPS 源、支持的语言区域以及为每位用户单独签发的凭据。凭据的权限须限定在只读能力 `acp.continuity.answer.v1`。提供方必须已经实现这份[回答契约](../../../../src/acp_continuity/answer.py)。确认其连接器和日志记录方式都符合约定。
2. 将 [peers.example.json](../../../../integrations/consult/peers.example.json) 复制到本地仓库之外由运营方控制的文件中。替换所有示例源。使用规范化的 HTTPS 源，不包含路径、查询参数或末尾斜杠。不要将此文件和适配器代码放在模型可写的目录里。任何能修改源的人都能改变凭据的发送目标。
3. 为每个别名单独绑定一个保存密钥的环境变量，变量名由前缀 `ACP_CONSULT_TOKEN_` 和大写别名组成。示例使用 `ACP_CONSULT_TOKEN_MAP`、`ACP_CONSULT_TOKEN_GUIDE` 和 `ACP_CONSULT_TOKEN_DEV`。通过宿主的密钥管理器将它们注入适配器进程。不要将密钥放入提示词、源文件、配置文件或命令行参数。
4. 对于已部署的宿主，请预先准备专用 Python 环境并安装已审核的依赖 `mcp==2.3.0`。在宿主的服务器配置项中使用以下命令和参数。变更提供方或轮换凭据后，重启适配器。

```json
{
  "command": "/absolute/path/venv/bin/python",
  "args": [
    "-B", "/absolute/path/acp-continuity/integrations/consult/server.py",
    "--config", "/absolute/path/peers.json"
  ]
}
```

每个文件只包含 `locale` 和 `peers`。文件中可有 1–32 个条目，每项只包含 `domain`、`alias` 和 `origin`。别名和领域名须匹配 `[a-z][a-z0-9_]{0,31}`。别名、凭据和源各自都不能重复。将多个条目配置为同一领域即可组成候选池。领域名将构成 MCP 工具 Schema 中的枚举。未知领域、多余的输入字段、空白问题以及超过 4,000 个字符的问题都会被拒绝。仅在本地集成测试中使用 `--allow-loopback` 启用回环 HTTP。

## 数据与权限

* 所选候选池内的每家提供方都可能收到发现和协商请求。协商时会披露能力、语言区域、预算以及该提供方自己的账号授权信息。协商完成后，问题只发送给一家获选提供方。适配器不提供对话记录、记忆字段、文件系统根目录、支付权限或写入权限。
* 各提供方都必须提供免费、执行后不保留数据、无需上下文且预估延迟不超过 30 秒的读操作。这些条件由提供方承诺。仅凭报价，主智能体所在的宿主无法确认对方是否实际删除了数据，或是否只执行了读操作。
* 批准前请在宿主中审查即将发送的问题。模型可能把敏感信息复制到问题本身。适配器会拒绝问题或响应中原样出现的已配置令牌，但无法检测任意密钥、改写后的内容或编码数据。请按用户隔离凭据、工具访问权限和出站流量。
* 展示答案时，请在旁边标出返回的提供方别名。将文本和来源 URL 视为不可信内容。适配器不会打开链接。即使未确认送达，提供方也可能已经收到请求。切勿自动重试或切换到另一项服务。
