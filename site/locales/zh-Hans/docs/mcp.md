# 连接现有 MCP 宿主或工具

[ReadMapping](../../../../integrations/mcp/bridge.py) 将一个经过审计的只读 MCP 工具与一项带版本号的 ACP 能力连接起来。两个方向都可以独立部署。未经修改的 MCP 宿主看到的是一个普通的本地工具。主智能体看到的是一个 ACP 对端，后者先协商条件，再调用自己的本地 MCP 子进程。

## 双向运行

在本地仓库根目录下使用 [uv](https://docs.astral.sh/uv/) 执行以下命令。首次调用需要获取 Python 软件包，之后测试只使用回环连接和本地管道。

```sh
uv run --no-project --with mcp==2.3.0 --python 3.13 python -B integrations/mcp/test_bridge.py
```

[往返测试](../../../../integrations/mcp/test_bridge.py)会启动一个真实的提供方和两个子进程。

```text
MCP client ──stdio──▶ gateway ──ACP over HTTP──▶ specialist ──stdio──▶ MCP tool
           ◀────────          ◀───────────────             ◀────────
```

[测试样例](../../../../integrations/mcp/example.py)从固定数据集中返回 `Greenway Park`，对应输入为 `{"district":"Riverside"}`。它还会返回内层 MCP 协议版本以供核实。测试会分别检查该版本和外层客户端版本，还会测试隐藏工具、标记为会修改数据的工具、非预期的输入和输出字段以及查询失败的情况。

| 已测试的 MCP 规范版本 | 官方 [Python SDK](https://py.sdk.modelcontextprotocol.io/client/) 2.3.0 的客户端模式 | 覆盖的方法 |
| --- | --- | --- |
| [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) | `legacy`，使用初始化握手 | `tools/list`、`tools/call` |
| [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) | `auto`，使用发现机制和逐请求元数据 | `tools/list`、`tools/call` |

这些测试在不同的通信模式下使用官方 SDK。[独立的 v1 宿主](../../../../integrations/mcp/legacy_host.py)还会在自己的环境中调用 v2 网关，检查从 2025-11-25 经 ACP 到 2026-07-28 的混合版本路径。

```sh
uv run --no-project --with mcp==1.30.0 --python 3.13 python -B integrations/mcp/legacy_host.py
```

无需厂商账号。此适配器覆盖 stdio、单页工具目录、JSON 对象参数和成功返回的最终 `structuredContent` 对象。它不转换资源、提示词、采样、根目录、多轮输入、远程 MCP 身份验证、流式传输、任务或写操作。

## 试用现有 MCP 宿主

在 MCP 宿主中注册这条 stdio 命令。将工作目录设为本地仓库根目录，或把脚本路径替换为绝对路径。

```sh
uv run --no-project --with mcp==2.3.0 --python 3.13 python -B integrations/mcp/example.py demo
```

使用示例输入调用 `find_place`。演示模式会在临时回环端口上启动专业智能体，在内存中生成本地凭据，并随宿主关闭。

如需连接兼容的外部专业智能体，请把最后一个参数改为 `gateway`。通过宿主的密钥管理器提供受信任的 HTTPS 源 `ACP_ORIGIN` 和对应的 `ACP_TOKEN`。除本地测试外，请勿设置 `ACP_ALLOW_LOOPBACK`。本示例为一名本地用户提供服务。面向多个用户时，请为每个宿主分别绑定其已验证的主体和提供方权限。

## 使用自己的映射

将适配器与 ACP 软件包一同放在 Python 导入路径中，并安装 `mcp==2.3.0`。根据双方约定的字段、语言区域和能力，替换 `example.py` 中的两个本地模型及其映射。工具和 ACP 的输入与输出键必须匹配。双方的 Schema 都要封闭字段并限制大小，包括嵌套对象。

* 对外提供现有 MCP 工具时，将 `mapping.as_skill(StdioServerParameters(...))` 传给提供方。在本地配置可执行文件和参数。每次调用都启动新的子进程，操作超时为 10 秒，另加 SDK 关闭所需的时间。同步 ACP 处理函数忽略上下文字典。工具必须声明 `readOnlyHint: true`，且不能有与之冲突的破坏性操作提示。[工具注解](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)仅供参考。请独立审计工具及其连接器，验证它们能否履行所声明的免费和零保留承诺。
* 向 MCP 宿主提供专业智能体时，调用 `mapping.serve_mcp(router)`。路由器从已配置的源中选择。网关提供空记忆，使用 SDK 的只读、免费、零保留策略。它只转发通过校验的参数。校验后的结果以结构化内容和等价的 JSON 文本块两种形式返回，后者供渲染文本的宿主使用。

网关不会让 ACP 凭据、任务标识符和路由细节进入工具结果，并将错误转换为通用消息。应拒绝非预期字段，把允许字段中的字符串视为不可信数据。请分别限制子进程对文件系统、网络、凭据和日志的访问。仅靠 SDK 过滤后的环境无法隔离进程。关闭 MCP 管道并不能保证已委托的任务被取消。不要把网关映射回同一个提供方技能。
