# 可选扩展规范

主智能体可以比较两份报价，只向选中的一方发送输入，并在原对话中取回签名结果。通过 HTTPS 即可连接，无需 ACP Router。现有 0.1 消息保持不变。

## 五项规范

- **Negotiation** — 共享前比较费用、保留时间和响应时间。
- **Delegation Policy** — 签署绑定单个账户和报价的限时授权。
- **Execution Receipt** — 核对签名结果与获批请求。
- **Delivery** — 按授权 ID 恢复结果，保存后确认接收。
- **Workflow** — 并行处理独立步骤，逐项授权结果传递。

## 独立实现

可通过公开规范包独立实现任一端。本地测试使用模拟数据连接 Node 主智能体和两个 Python 提供端。

[英文规范](https://github.com/tifoden/acp-continuity/blob/main/spec/extensions/README.md) · [互操作测试](https://github.com/tifoden/acp-continuity/blob/main/experiments/extensions/README.md)

## 选择恢复策略

保留期为零时，提供方仅返回一次结果，不保留恢复副本。响应丢失时可能无法确定结果。保留期为 60 秒时，主智能体可以在有效期内且确认接收前重新获取结果。本地日志有独立的保留策略。

## 接入签名服务

签名路由会验证提供方密钥，不会改用未签名的路径重试。技能可以传递嵌套 JSON 和有时效的媒体引用。接收方在使用前核对权限、大小和摘要。

[SDK 和路由器指南](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/SIGNED.md) · [密钥信任与附件规范](https://github.com/tifoden/acp-continuity/blob/main/spec/extensions/bindings.md)
