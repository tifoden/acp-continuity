# Poppy · 从查询空房到批准操作

“有哪些空房？”和“帮我订花园房”需要不同的权限。前者只查询公开信息，后者需要账户、最新报价和所有者的批准。

该集成为可选项，不会为 ACP 0.1 消息规范增加要求。

## 发现服务

接收端读取服务的 `poppy.json` 和 OpenAPI 文档。只有运营方授权且适配器已就绪的功能才会注册。常用智能体可以根据能力选择服务，用户也可以指定服务方。

## 登录

直接登录可以通过 PAR 预先提交授权请求，并使用 DPoP 将令牌绑定到设备密钥。中介登录在宿主界面处理凭据和一次性验证码。RSA 盲签名允许签名方在看不到请求内容的情况下签名。

## 逐次审批

主智能体调用 `acp_actions`，将选中的 `quoted_terms` 原样传给 `acp_prepare`。在 `/review` 中核对目标、金额、币种和履约方式。只有所有者可以批准该版本。条件变化后需要重新审批。

使用同一操作 ID 查询 `acp_status`。如果结果不明确，请先与服务方核对再重试。

## 验证范围

**Grok Bot → Stays** — Grok Bot 在未指定服务方的情况下选择了客房查询，并在同一对话中返回了两种房型的价格。未执行预订。

**Cliffside Retail** — 演示服务器接受了 PS384 盲签名和中介登录。使用 MCP 专用令牌成功获取了工具列表。

**Print with Poppy** — 公共沙盒需要预先注册。独立的本地实例为一张照片报出 13.05 美元的价格。提案未经批准即过期，未付款。

Stays 授权服务器接受了包含 DPoP 的 PAR 请求。DPoP 令牌刷新、浏览器审批引用和 UCP 配置匹配已在本地验证。尚未验证完整的 UCP 结账流程和外部付款确认。

[接收端设置与测试](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/POPPY-SANDBOX.md) · [协议规范 · Poppy 1.0](https://personalagentprotocol.org/docs/1.0/spec) · [ACP 0.1](https://github.com/tifoden/acp-continuity/blob/main/spec/PROTOCOL.md)
