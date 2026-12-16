# 验证记录 · 工具包 0.1.1 · 通信协议 0.1

请查阅 0.2.0 预览版的[六个客户端验证结果](../../../../spec/evidence/six-clients.json)和[独立实现试点指南](../../../../docs/PILOT.md)。以下记录适用于上一版本。

2026-12-16 在 macOS arm64 上本地运行。测试使用临时 HTTP 源、本地子进程、模拟数据和临时凭据。所有示例都使用行为确定的处理函数。未访问外部智能体服务、真实支付系统、模型账号或个人历史记录。

| 检查项目 | 结果 | 复现方式 |
| --- | --- | --- |
| Python 核心、回答契约和实验环境 | 在 CPython 3.11.14 和 3.15.2 上均通过 24 项测试 | `PYTHONPATH=src python3 -B -m unittest discover -s tests` |
| TypeScript 客户端和只读提供方 | 使用 Node 24.2.0 和 TypeScript 5.9.3 通过 19 项测试 | `make typescript` |
| TypeScript 到 Python | 成功完成发现、拒绝接单、因隐私限制而拒绝以及一次已获授权的执行。安装 npm 归档和 wheel 包后也通过了测试。 | [互操作测试程序](../../../../sdk/typescript/test/interop.py) |
| JSON Schema 2020-12 | 7 份标准文档和 42 个拒绝测试向量均通过验证。独立的提供方探测工具验证了 15 次 HTTP 交互，其中包括账号隔离。 | [探测工具说明](provider-tests.md) |
| OpenAPI 3.1.1 | 使用 openapi-spec-validator 0.8.5 通过校验 | `make interop` |
| 官方 A2A Python SDK 1.4.1 | 四次 HTTP 交互，涵盖严格的 protobuf 解码和数值为整数的浮点数 | [A2A 集成](a2a.md) |
| 官方 MCP Python SDK 2.3.0 | 通过三项测试，覆盖强制只读和两种通信模式下的往返交互 | [MCP 集成](mcp.md) |
| 独立运行的 MCP Python SDK 1.30.0 宿主 | 2025-11-25 → ACP → 2026-07-28，返回 Greenway Park | [旧版宿主](../../../../integrations/mcp/legacy_host.py) |
| ASGI | 使用单个 Uvicorn 0.58.0 工作进程，在单账号测试样例中成功完成委托和 14 次探测交互。双账号检查已在上文单独运行。 | [提供方设置](deployment.md) |
| 用户界面 | 本地 Chrome，宽度分别为 1,280 和 390 像素。验证了街区共享权限和快速查询的四种组合，以及载荷展示。 | `make lab` |
| 源码类型检查 | mypy 2.4.1，以 Python 3.11 为目标版本，八个 SDK 模块均通过 | `uvx mypy --python-version 3.11 src/acp_continuity` |

## 额外的接入验证

| 测试项目 | 结果 | 验证依据 |
| --- | --- | --- |
| Python 和 TypeScript 分别担任双方角色 | 四种组合均成功查询 Unicode 内容，并拒绝不支持的语言区域。两个提供方均通过双账号 HTTP 探测。 | [测试矩阵](../../../../spec/evidence/matrix.json) |
| 主智能体行为 | 每个 SDK 在十个模拟场景中接受 144 项检查，覆盖信息披露、写入审批和结果不确定的情况。 | [Python](../../../../spec/evidence/python.json) · [TypeScript](../../../../spec/evidence/typescript.json) |
| MCP 宿主和现有 HTTP 服务 | 三项 MCP 网关测试和试点测试均通过。三个后端的调用次数依次为 0、1、0。 | [试点示例](../../../../integrations/http/pilot.py) |
| 与旧版工具包的兼容性 | 两个原版客户端均连接到新版 TypeScript 提供方。两个新版客户端均连接到原版 Python 提供方。每种配对均通过查询和语言区域拒绝测试。原版通信协议 JSON Schema 与新版逐字节相同。 | 使用存档的 0.1 工具包在本地单独检查。 |

运行 `make matrix` 可重复跨语言和主智能体检查。运行 `make pilot` 可验证网关和原生 HTTP 服务的试点集成。报告是本项目的脱敏样例，不代表获得任何独立认证。

在本地仓库根目录运行 `make check` 可执行 Python、互操作性和 TypeScript 测试套件。完整测试套件使用 [uv](https://docs.astral.sh/uv/)、Python 3.11+、Node 22+、npm 和 Make。首次使用时需要联网获取依赖。浏览器、独立 ASGI 和打包检查均单独执行。

并发测试用 16 个并发工作线程尝试核销同一份报价 64 次，在单个进程中仅观察到一次处理函数调用。结果丢失测试检查第一次执行结果不明确时，是否始终没有调用另一家符合条件的提供方。用户同意测试修改了回调收到的副本，并核实处理函数收到的仍是原先获批的字节内容。这些测试只覆盖参考实现，无法证明跨组织采用情况、生产就绪程度、大规模运行时的性能、分布式事务安全性、隐私合规性或与原生产品相同的输出质量。
