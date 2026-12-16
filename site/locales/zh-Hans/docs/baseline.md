# 首个互操作实现 · 通信协议 0.1

**范围** 最小实用组合包括一个只读提供方和一个可以在本地拒绝报价的主智能体。本指南从[通信规范](specification.md)中选取适合首次实现的子集，不增加消息类型，也不引入新的扩展版本。

## 所有实现都需要什么？

| 决策 | 共同规则 | 运营方自行选择的事项 |
| --- | --- | --- |
| 请求可发往哪里？ | 使用固定的规范化源，接口精确匹配，POST 请求须验证身份，不跟随重定向。 | 用户如何关联账号、如何发现受信任的源。 |
| 技能的含义是什么？ | 带版本号的 ID、字段、操作影响和单位必须一致。 | 发布哪些技能，信任哪些域名。 |
| 选择前会发生什么？ | 仅根据限制条件报价。不支持的请求应拒绝。不发送输入或记忆值。 | 提供方如何估算用时，以及是否参与报价。 |
| 谁决定选择哪家提供方？ | 主智能体在接受报价前检查硬性限制和两项披露策略。 | 合格报价的排序、厂商偏好、历史延迟或质量。 |
| 获选方能看到什么？ | 获准披露的任务输入，以及所需且获准共享的上下文键，不多也不少。 | 本次任务中，用户允许向此提供方共享哪些键。 |
| 选择后会发生什么？ | 将一次性使用权与已验证的主体绑定。核实结果来源。接受报价后若结果不确定，绝不自动重试。 | 原生账号实现、本地呈现和核实结果的交互体验。 |

实现方可自行选择编程语言、数据库或模型，无需引入 ACP 软件包。协议不要求使用指定的注册表或中央路由服务。只要符合实际情况，专业智能体起步时可以只支持一种语言区域、一项只读技能、不需要记忆字段、执行后不保留数据且免费。这个子集不需要实现写操作、支付、流式传输或多步骤规划。

## 实现提供方

公开提供一张[名片](../../../../spec/fixtures/card.json)，并提供一个需要身份验证的消息处理函数。将示例中的源和技能替换为自己的配置。若现有 A2A 服务器的必需扩展或端点布局不兼容，可使用专用子域名。本草案要求所公布的接口必须启用本扩展。

```text
on propose
    validate the complete envelope and constraints
    if skill, principal, effect, locale or limits cannot be satisfied
        return decline
    save (fresh offer id, account, skill, terms, expiry)
    return offer without invoking the connector

on accept
    validate account, expiry, exact keys and input
    atomically consume the matching reservation
    invoke the authorized read handler at most once
    return the correlated result or a sanitized error
```

使用专门的 `org.example.lookup.v1` 测试技能运行[提供方探测工具](provider-tests.md)。该测试标识仅供测试。初次接入真实服务时，请把[回答契约](../../../../spec/contracts/answer.schema.json)复制到可信的 Schema 存储库，并实现 `acp.continuity.answer.v1`，或与对方约定使用现有领域契约。

## 实现主智能体

从两个受信任的提供方开始。通过本地策略限制信息披露、语言、价格和保留期限。分别向符合条件的对端发送[提案](../../../../spec/fixtures/propose.json)，再对照各自收到的提案校验[报价](../../../../spec/fixtures/offer.json)。若两家都符合要求，则在本地排序并选择一家。只向该报价的签发方发送[接受消息](../../../../spec/fixtures/accept.json)，然后核实[回执](../../../../spec/fixtures/result.json)。报价过期、缺失或无效，都不代表获准将任务披露给其他服务。只读集成无需支持写操作。

用一个小型驱动程序运行[主智能体测试框架](home-tests.md)。完整套件还会测试参考排序和写入审批。只读实现应当如实报告不支持的功能，不可声称通过了整套测试。与参考排序不同的排序方式也可能符合协议。请公开准确的支持范围。

## 报告验证依据

报告通信协议版本、角色、技能、支持的操作影响、协议绑定、测试框架修订版、对端实现，以及失败或未经测试的用例。一对能协同工作的实现证明了该契约范围内的互操作性。仅凭这一点无法证明账号安全性、输出质量或跨公司的采用程度。参阅[变更流程](governance.md)。
