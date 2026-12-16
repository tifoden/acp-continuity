# 使用官方 A2A Python 客户端试用 ACP Continuity

这项可选检查使用[官方 A2A Python SDK](https://github.com/a2aproject/a2a-python) 作为客户端，使用本地 ACP Continuity 参考实现作为提供方。客户端独立构建扩展消息，整个过程不调用 ACP 路由器或通信辅助函数。

在隔离环境中安装 [a2a-sdk 1.4.1](https://pypi.org/project/a2a-sdk/1.4.1/)，从仓库根目录运行。

```sh
uv run --no-project --python 3.13 --with a2a-sdk==1.4.1 python -B integrations/a2a/check.py
```

预期输出

```text
PASS  Official A2A client • HTTP+JSON 1.0 • card, decline, offer, result
```

[check.py](../../../../integrations/a2a/check.py) 生成一次性测试令牌并启动回环服务。它会发出四次真实的 HTTP 请求，并关闭重定向和环境变量指定的代理。

1. `A2ACardResolver` 在不使用凭据的情况下发现公开名片。测试会检查源、协议版本、必需扩展、Bearer 验证方案和公布的技能。
2. `ClientFactory` 选择 HTTP+JSON 绑定并关闭流式传输。允许用时为零毫秒的提案将因延迟限制被拒绝。
3. 第二份提案允许 30 秒，收到的报价免费、只读且仅要求街区。两份提案都不携带查询或街区的值。
4. 客户端核对条件，携带示例输入接受报价，再核实关联结果 `Old Town Cedar Park`。

SDK 负责 HTTP 传输和 protobuf 序列化。测试通过 `with_a2a_extensions` 发送扩展 URI，为每次调用设置授权和媒体类型请求头，并要求每条回复恰好包含一个数据部分。HTTP 钩子还使用严格的 `AgentCard`、`SendMessageRequest` 或 `SendMessageResponse` protobuf 类型解析每个 JSON 正文。测试确认，protobuf 将整数条件表示为 `0.0` 后，协商仍能正确处理该值。

## 适用范围

这项测试在 A2A 1.0 上验证[直接消息规范](specification.md)。现有 A2A 应用仍需实现 ACP Continuity 的提案、信息披露和接受规则。测试样例仅在本地执行字符串操作，不访问外部机器人，也不测试流式传输、任务管理、其他绑定、委托写操作或生产环境身份验证。若要独立检查提供方，请参阅[互操作性工具包](provider-tests.md)。
