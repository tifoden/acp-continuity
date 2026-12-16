# 在 Python 中比较两个提供方

两项图书馆服务都能帮你找到安静的阅览室。一项预估用时 40 毫秒，需要分馆和楼层偏好。另一项预估用时 300 毫秒，只需要分馆。该把请求交给谁？

## 准备本地代码

请使用 Python 3.11 或更高版本及 POSIX shell。如果已有本地仓库副本，可跳过此步骤。从仓库根目录运行示例。

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
```

## 让两项服务采用同一份契约

将以下代码保存为 `rooms.py`。两个提供方都实现了 `org.example.library.room.v1`。查询成功时会返回一间阅览室的名称。阅览室名称和预估时间仅作示例。

```python
import secrets
from acp_continuity import Peer, Policy, Provider, Router, Skill, serve

ROOM = "org.example.library.room.v1"
rooms = {"ground": "Garden Room", "upper": "Sky Room"}

def lookup(data, context):
    if data != {"use": "reading"} or context["branch"] != "Juniper":
        raise ValueError("Unsupported request")
    floor = context.get("floor", "ground")
    return {"room": rooms[floor]}

def library(name, keys, eta):
    token = secrets.token_urlsafe(32)
    skill = Skill(ROOM, "Find a reading room", lookup,
                  required_context=keys, eta_ms=eta)
    return Provider(name, [skill], {token: "reader"}), token

fast, fast_key = library("Floor finder", ("branch", "floor"), 40)
basic, basic_key = library("Branch desk", ("branch",), 300)
memory = {"branch": "Juniper", "floor": "upper", "card": "home only"}

with serve(fast) as a, serve(basic) as b:
    names = {a: "Floor finder", b: "Branch desk"}
    home = Router([
        Peer(a, fast_key, context_keys=("branch", "floor")),
        Peer(b, basic_key, context_keys=("branch",)),
    ], allow_loopback=True)
    result = home.delegate(
        ROOM, {"use": "reading"}, memory=memory,
        policy=Policy(allowed_context=("branch", "floor")),
    )
    for decision in result.decisions:
        print(names[decision.provider], decision.reason)
    if set(result.output) != {"room"} or result.output["room"] not in rooms.values():
        raise ValueError("Unexpected room")
    print("Recommended room", result.output["room"])
```

## 查看选择结果

```sh
PYTHONPATH=src python3 -B rooms.py
```

```text
Floor finder eligible
Branch desk selected
Recommended room Garden Room
```

两份报价都符合策略。参考路由器优先选择需要披露字段最少的提供方。如果数量相同，则依次比较价格、保留期限、预估延迟和配置中的提供方顺序。分馆服务台没有收到楼层偏好，因此返回了一楼的阅览室。两项服务都没有收到借书证号。

## 修改一项约束

把 `max_eta_ms=100` 加入 `Policy(...)` 后重新运行。分馆服务台因预估延迟超过上限而拒绝接单。楼层查询服务收到两个获准共享的字段，推荐了 Sky Room。延迟上限用于筛选报价，不会取消正在执行的操作。

保留这一上限，再设置 `allowed_context=("branch",)`。楼层查询服务需要一个本次任务禁止共享的字段。路由器会抛出 `NoMatch`，不会向任何一方发送输入。在你的应用中，先检查异常的 `decisions`，再考虑是否请用户调整约束。

关于提供方授权和结果不确定时的恢复流程，请参阅 [Python SDK 参考文档](https://github.com/tifoden/acp-continuity/blob/main/docs/PYTHON.md)。
