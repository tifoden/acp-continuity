# 完成第一次委托

[接入现有 MCP 或 A2A](./bridge.md)

向图书馆助手询问某家分馆几点闭馆。主智能体记得用户所在的街区和通勤路线，图书馆只需要知道街区。这个示例会让你看到，哪些记忆字段实际传到了图书馆的处理函数。

如需使用已连接的服务，请参阅 [Poppy 集成指南](./poppy.md)。

## 获取代码

请准备 Git、Python 3.11 或更高版本以及 POSIX shell。Python SDK 只依赖标准库。两个智能体都在你的电脑上运行，通过 HTTP 通信。示例中的分馆数据均为虚构。

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
```

## 启动两个智能体

将以下代码保存为仓库根目录下的 `hours.py`。双方共用的 `answer_skill` 契约允许专业智能体接收问题，返回文本和来源列表。来源列表可以为空。

```python
import secrets
from acp_continuity import Peer, Policy, Provider, Router, serve
from acp_continuity.answer import answer_skill, ask

def library(question, context):
    print("Library received", sorted(context))
    hours = {"Juniper": "18:00", "Willow": "20:00"}
    closing = hours[context["regionHint"]]
    return {"text": f"The branch closes at {closing}.", "sources": []}

token = secrets.token_urlsafe(32)
skill = answer_skill(library, required_context=("regionHint",))
provider = Provider("Library", [skill], {token: "reader"})
memory = {"regionHint": "Juniper", "commuteMinutes": 25}

with serve(provider) as origin:
    home = Router([Peer(origin, token)], allow_loopback=True)
    result = ask(
        home, "When does the branch close?", memory=memory,
        policy=Policy(allowed_context=("regionHint",)),
    )
    print(result.output["text"])
    print("Allow", memory["commuteMinutes"], "minutes to get there.")
```

在同一目录下运行。这里的 `PYTHONPATH` 设置仅对这条命令生效。

```sh
PYTHONPATH=src python3 -B hours.py
```

```text
Library received ['regionHint']
The branch closes at 18:00.
Allow 25 minutes to get there.
```

## 跟踪问题的传递过程

主智能体先读取提供方的公开名片，再发出只读提案，此时还没有发送问题。图书馆在报价中说明，收到 `regionHint` 即可回答。主智能体核对策略后，发送完整问题和这一个字段的值。最后一行来自主智能体本地的记忆。脚本退出时，服务器随之关闭。

把街区从 `Juniper` 改为 `Willow`，保存对 `memory` 的这一修改后重新运行。此时应看到 `20:00`。再把 `allowed_context` 改为 `()`。处理函数还没来得及打印任何内容，主智能体就会抛出 `NoMatch`。

## 选择下一步

你可以[在 Python 中比较两份报价](python.md)、[在 Node.js 中运行双方](javascript.md)，或[了解每个智能体能获知哪些信息](concepts.md)。
