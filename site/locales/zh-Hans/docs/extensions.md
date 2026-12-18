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
