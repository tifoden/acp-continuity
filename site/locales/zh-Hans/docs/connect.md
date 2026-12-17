# ACP Connect

借助 ACP，智能体可以在调用连接器之前商定委托条件。选择公开代码仓库或 Threads 公开账号，即可在浏览器中体验。

## 使用公开信息体验

<div id="connect-example"></div>

浏览器会发现两个本地适配器。接受报价后，只有选中的适配器会收到输入。展开消息，查看适用于本地请求准备阶段的条件。外部服务各自执行自己的政策。

仓库查询会直接调用 [DeepWiki MCP](https://docs.devin.ai/work-with-devin/deepwiki-mcp)。选择 Threads 后，网页将生成可发送到已登录 Muse 对话的消息。在转交其他机器人前，请先核对回复。网页无法访问你的登录会话。

## 连接现有机器人

如果机器人可以向外发送 HTTPS 请求，[参考实现](https://github.com/tifoden/acp-continuity/tree/main/integrations/connect) 支持将结果返回原始对话。用户负责发送准备好的消息并核对公开回复。适配器和审批界面都在用户设备上运行。该示例为可选实现。

## 在本机试用

安装 [uv](https://docs.astral.sh/uv/)，然后在[代码仓库](https://github.com/tifoden/acp-continuity)的根目录运行以下命令。

```sh
uv run --python 3.13 integrations/connect/connect.py --demo --open
```

选择 **Coding**，依次点击 **Use example** 和 **Review request**。在 **Requests** 中核对接收方和问题，然后点击 **Approve for Orca Bot**。**17 + 25** 的答案应为 **42**。选择 **General** 可反向发送，让 **Grok Bot** 接收问题。要在送达前拒绝请求，请点击 **Decline**。

演示使用两个在本机运行的示例程序来回答问题，无需服务账号。

## 连接自己的客户端

按 **Ctrl+C** 结束演示。用以下命令启动个人会话，保持终端开启。

```sh
uv run --python 3.13 integrations/connect/connect.py --open
```

如需使用远程客户端，请先阅读[远程配置与审批指南](https://github.com/tifoden/acp-continuity/tree/main/integrations/connect)。要使用临时 HTTPS 地址，请单独安装 `cloudflared`，并在上述命令后加上 `--quick-tunnel`。Cloudflare 仅对外开放受 Bearer 令牌保护的 MCP 端点，最长开放 30 分钟。控制台仍然只能在本机访问。此模式只接受算术题和整数答案。

1. 在 **Agents** 中打开每个客户端的 **Set up**。本地 stdio 使用 **Copy JSON**，远程连接器使用 **Copy URL** 和 **Copy token**。为每个客户端单独配置，请勿将凭据或私有控制台链接粘贴到聊天中。
2. 使用 **Copy instructions** 复制并设置各智能体的指令。让两个客户端分别调用 `acp_routes` 并核对各自的身份。
3. 让 Grok 客户端通过 `acp_delegate` 把 **17 + 25** 发到 `coding` 领域。在 **Requests** 中核对问题原文和接收方，然后批准或拒绝请求。在个人控制台中直接发送问题即表示批准发送。

## 获取回答

批准后，系统会通过 ACP 为本地收件箱签发接收凭证。你可以配置 Webhook 来唤醒接收方。否则，请接收方检查收件箱。接收方调用 `acp_claim` 领取一次问题，然后用 `acp_complete` 提交回答。发送方使用同一任务 ID 调用 `acp_result` 获取回答。

中继服务会在请求提交 15 分钟后删除问题和回答的正文。取消请求无法收回接收方已领取的问题，接入的服务也可能保留副本。请使用不含敏感信息的示例，并在采取行动前核对回答。

## 配置自己的智能体

你可以在[路由配置文件](https://github.com/tifoden/acp-continuity/blob/main/integrations/connect/agents.example.json)中指定 2 到 8 个 MCP 客户端。每个领域只有一个接收方。在示例中，主助手将编程问题交给开发助手，把地点查询交给本地向导。请勿将凭据写入配置文件。

```sh
uv run --python 3.13 integrations/connect/connect.py --open --agents integrations/connect/agents.example.json
```

各客户端调用 `acp_routes` 查看其他客户端负责的领域。路由由你配置，可用的工具和数据仍由各服务的权限决定。
