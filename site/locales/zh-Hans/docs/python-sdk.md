# Python SDK

MCP 传输需安装 mcp 可选依赖。 [ACP Bridge](https://tifoden.github.io/acp-continuity/docs/bridge/).

[PyPI · 0.4.0a1](https://pypi.org/project/acp-continuity/0.4.0a1/)

```sh
python3 -m pip install acp-continuity==0.4.0a1
```

在 Python 3.11 或更高版本的虚拟环境中，用 `python -m pip install .` 安装本地仓库副本，或安装随附的 wheel 包。发行包名为 `acp-continuity`，导入名为 `acp_continuity`。运行时不需要第三方依赖。参考传输实现采用同步方式。在异步宿主中，请使用 `asyncio.to_thread` 包装委托调用。

## 实现专业智能体

```python
from acp_continuity import Provider, Skill, current_call

def bind_provider(access_token, lookup_for_user):
    def handle(data, context):
        if set(data) != {"query"} or not isinstance(data["query"], str):
            raise ValueError("Invalid input")
        if not 1 <= len(data["query"]) <= 80:
            raise ValueError("Invalid input")
        if context["district"] not in ("Riverside", "Old Town"):
            raise ValueError("Invalid district")
        account = current_call().principal
        value = lookup_for_user(account, data["query"], context["district"])
        if not isinstance(value, str) or len(value) > 240:
            raise ValueError("Unexpected result")
        return {"value": value, "area": context["district"]}

    skill = Skill("org.example.district.lookup.v1", "Lookup by district", handle,
                  locales=("en-US",), required_context=("district",),
                  effect="read", price_micros=0, retention_s=0, eta_ms=500)
    return Provider("District", [skill], {access_token: "local-account"},
                    grants={"local-account": (skill.id,)})
```

提供方负责用户账号隔离、授权、结果结构、定价、数据删除和工具限制。令牌标识提供方本地的一个主体。仅在处理函数运行期间，`current_call()` 才能返回该主体的别名、技能、语言区域、报价 ID 和接受消息 ID。处理函数不会收到原始令牌。`serve(provider)` 是用于回环测试的上下文管理器。进行单进程集成测试时，可以将 [asgi_app](../../../../examples/provider.py) 与受信任的公开源配合使用。

一个提供方可以公布多个不同的技能 ID。参考提供方为每项技能使用一套固定报价模板，默认有效期为 60 秒，最多允许 4,096 份待处理报价。同一张名片中不能出现重复的 ID。如需按工作负载动态报价，请在遵守相同的披露前限制条件下实现[协议操作](specification.md)。报价必须在不读取私密输入的情况下仍有实际意义。

## 从主智能体调用

```python
from acp_continuity import Peer, Policy, Router

def request_place(origin, token, query, memory):
    skill = "org.example.district.lookup.v1"
    home = Router([Peer(origin, token, skills=(skill,), context_keys=("district",))])
    if not isinstance(query, str) or not 1 <= len(query) <= 80:
        raise ValueError("Invalid query")
    if memory["district"] not in ("Riverside", "Old Town"):
        raise ValueError("Invalid district")
    result = home.delegate(skill, {"query": query}, memory=memory,
                           policy=Policy(locale="en-US", allowed_context=("district",)))
    data = result.output
    if (set(data) != {"value", "area"} or data["area"] != memory["district"]
            or not isinstance(data["value"], str) or len(data["value"]) > 240):
        raise ValueError("Unexpected output")
    return data["value"], result.provider
```

配置多个对端，即可在已关联的服务之间协商。处理大量请求时，建议为每个已通过身份验证的主智能体账号复用一个路由器。每个对端都需要独立的源和凭据。默认最多配置 64 个对端，并行访问 8 个。每次阻塞操作允许套接字最多空闲 30 秒。`discover()` 返回从源到所支持 ID 的映射，没有可用名片时，对应的值为空元组。`delegate()` 每次都会重新发现。每个对端可接收的字段取决于该对端的字段限制、`Policy.allowed_context` 和获选报价三者的交集。

| API | 含义 |
| --- | --- |
| `Policy(locale, effect, max_price_micros, max_retention_s, max_eta_ms, allowed_context)` | 默认值依次为 `en`、`read`、0、0、30,000 和空元组。键列表请使用元组。 |
| `approve(review)` | 本地同步回调。审批对象包含 `provider`、`offer`、`input` 和 `context`。只有返回字面量 `True` 才允许执行。调用回调之前即固定待提交的字节内容。参阅[双提供方示例](../../../../examples/handoff.py)。 |
| `Result` | 包含 `output`、`provider`、`offer`、接受消息的 `message_id` 和各候选方的 `decisions`。对所有返回内容均应按不可信数据处理。 |
| `NoMatch` | 没有可接受的报价。检查 `decisions` 以了解策略或可用性方面的原因。输入尚未发送。 |
| `ApprovalRequired` | 缺少明确授权，或授权遭到拒绝。未执行。 |
| `ProtocolError` | 配置错误、数据不受支持、报价过期或发生重放。请检查本地契约。 |
| `OutcomeUnknown` | 已尝试接受报价，但未获得通过协议校验的结果。请使用 `provider`、`offer_id` 和 `message_id` 核实执行情况。切勿自动重试。 |

应用决定请求哪项技能。本地模型可以从已知技能 ID 中选择，但绝不能提供提供方 URL、凭据、授权或自动后续操作。如果响应已通过协议校验，但结果未通过领域规则校验，请停止工作流。提供方可能已经执行了操作。
