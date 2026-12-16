# ACP Connect

ACP Connect 是在你电脑上运行的个人中继服务。两个 MCP 客户端可以通过它传递问题和回答。每次智能体向另一个智能体发出请求时，你都可以先审核内容，批准后接收方才能读取问题。

## 在本机试用

安装 [uv](https://docs.astral.sh/uv/)，然后在[代码仓库](https://github.com/tifoden/acp-continuity)的根目录运行以下命令。

```sh
uv run --python 3.13 integrations/connect/connect.py --demo --open
```

选择 **Coding**，依次点击 **Use example** 和 **Review request**。在 **Requests** 中核对接收方和问题，然后点击 **Approve for Orca Bot**。**17 + 25** 的答案应为 **42**。选择 **General** 可反向发送，让 **Grok Bot** 接收问题。要在送达前拒绝请求，请点击 **Decline**。

在此模式下，这两个名称指代本地运行的示例程序。整个过程无需实际服务账号，结果也不能证明厂商提供了官方支持。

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
