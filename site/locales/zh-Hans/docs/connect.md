# ACP Connect

在与常用机器人的私聊中提问，直接在原对话中接收回答。使用 ACP 无需安装独立应用或接入中央服务器。

如需使用已连接的服务，请参阅 [Poppy 集成指南](./poppy.md)。

## 在原对话中汇总多个结果

你可以同时查询公开仓库和最近的社交动态。主智能体向每个连接只发送该项查询所需的信息，并行发起请求，按原任务 ID 获取待处理的结果，再汇总到原对话。

[主机工作流运行器](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/WORKFLOWS.md)可将获准的结果传给下一步。预订、付款和发送消息需要逐项批准。接收方须能接收任务，主机须能恢复原对话。

## 设置自动路由

根据对方服务接收请求的方式选择连接方法。授权范围内的查询只需设置一次。权限到期或请求范围变化时，服务可能会要求重新授权。

- **[通过 MCP 直连](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/DIRECT.md)** — 在常用机器人中添加可信服务的 MCP 连接器。按需登录并授予读取权限。给机器人保存一条指令，例如“当我查询公开代码仓库的文档目录时，只将所有者名称和仓库名称发送给 DeepWiki，并在这里回答”。机器人会直接调用该服务的工具。
- **[个人中继服务](https://github.com/tifoden/acp-continuity/tree/main/integrations/router)** — 如果对方机器人只能向外发送请求，请将两个机器人接入可信的中继服务并分别认证。设置对方机器人定期检查请求并返回结果，再让常用机器人获取回答。对方机器人需要支持收到请求时触发任务或定期检查，才能自动开始工作。

“请 Muse 在 Threads 上查找 @instagram 的一条公开帖子”指定了由 Muse 处理。“在 Threads 上查找 @instagram 的一条公开帖子”则让路由器从已授权的连接中选择具备搜索功能的服务。这两个示例仅支持读取，无法执行购买操作。服务名称仅作示例，不代表相关厂商提供官方支持。

<div id="route-setup"></div>

## 使用公开信息体验

以下体验独立于已保存的路由设置。Threads 示例需要你手动发送消息。

<div id="connect-example"></div>

浏览器会发现两个本地适配器。接受报价后，只有选中的适配器会收到输入。展开消息，查看适用于本地请求准备阶段的条件。外部服务各自执行自己的政策。

仓库查询会直接调用 [DeepWiki MCP](https://docs.devin.ai/work-with-devin/deepwiki-mcp)。选择 Threads 后，网页将生成可发送到已登录 Muse 对话的消息。在转交其他机器人前，请先核对回复。网页无法访问你的登录会话。

## 连接现有机器人

以下示例使用独立的[本地中继服务](https://github.com/tifoden/acp-continuity/tree/main/integrations/connect)，供你手动审核请求。你需要将准备好的消息发送给能够向外发起 HTTPS 请求的机器人，核对回复后再将其转回原始对话。适配器和审批界面都在你的设备上运行。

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
