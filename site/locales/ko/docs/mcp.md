# 기존 MCP 호스트 또는 도구 연결하기

[ReadMapping](../../../../integrations/mcp/bridge.py)은 검토한 읽기 전용 MCP 도구 하나와 버전이 지정된 ACP 기능 하나를 연결합니다. 양방향을 각각 독립적으로 배포할 수 있습니다. 기존 MCP 호스트에서는 일반 로컬 도구로 보입니다. 홈 에이전트에서는 자체 로컬 MCP 하위 프로세스를 호출하기 전에 조건을 협상하는 ACP 연결 대상으로 보입니다.

## 양방향 실행하기

저장소 루트에서 [uv](https://docs.astral.sh/uv/)로 다음 명령을 실행합니다. 처음 호출할 때는 Python 패키지를 내려받을 수 있어야 합니다. 이후 테스트는 루프백과 로컬 파이프만 사용합니다.

```sh
uv run --no-project --with mcp==2.3.0 --python 3.13 python -B integrations/mcp/test_bridge.py
```

[왕복 테스트](../../../../integrations/mcp/test_bridge.py)는 실제 제공자 하나와 하위 프로세스 두 개를 시작합니다.

```text
MCP client ──stdio──▶ gateway ──ACP over HTTP──▶ specialist ──stdio──▶ MCP tool
           ◀────────          ◀───────────────             ◀────────
```

[픽스처](../../../../integrations/mcp/example.py)는 고정 데이터에서 `{"district":"Riverside"}` 입력에 대해 `Greenway Park`를 반환합니다. 검증을 위해 내부 MCP 프로토콜 버전도 포함합니다. 테스트는 이 버전과 외부 클라이언트 버전을 각각 확인합니다. 숨겨진 도구와 변경 작업으로 표시한 도구, 예상하지 않은 입력 및 출력 필드, 검색 실패도 테스트합니다.

| 테스트한 MCP 프로필 | 공식 [Python SDK](https://py.sdk.modelcontextprotocol.io/client/) 2.3.0 클라이언트 모드 | 대상 메서드 |
| --- | --- | --- |
| [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) | 초기화 핸드셰이크를 사용하는 `legacy` | `tools/list`, `tools/call` |
| [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) | 탐색과 요청별 메타데이터를 사용하는 `auto` | `tools/list`, `tools/call` |

이 테스트는 공식 SDK의 서로 다른 통신 모드를 사용합니다. [독립적인 v1 호스트](../../../../integrations/mcp/legacy_host.py)도 별도 환경에서 v2 게이트웨이를 호출해 2025-11-25에서 ACP를 거쳐 2026-07-28로 이어지는 혼합 버전 경로를 검사합니다.

```sh
uv run --no-project --with mcp==1.30.0 --python 3.13 python -B integrations/mcp/legacy_host.py
```

외부 서비스 계정은 필요하지 않습니다. 이 어댑터는 stdio, 한 페이지 분량의 도구 카탈로그, JSON 객체 인자, 성공한 최종 `structuredContent` 객체를 지원합니다. 리소스, 프롬프트, 샘플링, 루트, 다단계 입력, 원격 MCP 인증, 스트리밍, 태스크, 쓰기 연산은 변환하지 않습니다.

## 기존 MCP 호스트에서 사용해 보기

MCP 호스트에 이 stdio 명령을 등록하세요. 작업 디렉터리를 저장소 루트로 설정하거나 스크립트 경로를 절대 경로로 바꾸세요.

```sh
uv run --no-project --with mcp==2.3.0 --python 3.13 python -B integrations/mcp/example.py demo
```

예제 입력으로 `find_place`를 호출하세요. 데모 모드는 임시 루프백 포트에서 전문 에이전트를 시작하고 메모리에 로컬 인증 정보를 생성하며 호스트와 함께 종료됩니다.

호환되는 외부 전문 에이전트에 연결하려면 마지막 인자를 `gateway`로 바꾸세요. 호스트의 비밀 정보 관리자를 통해 신뢰하는 HTTPS `ACP_ORIGIN`과 해당 `ACP_TOKEN`을 제공하세요. 로컬 테스트 외에는 `ACP_ALLOW_LOOPBACK`을 설정하지 마세요. 이 예제는 로컬 사용자 한 명을 대상으로 합니다. 여러 사용자를 지원하려면 호스트별로 인증된 주체와 제공자 권한을 따로 연결하세요.

## 직접 매핑하기

ACP 패키지와 어댑터를 Python 가져오기 경로에 두고 `mcp==2.3.0`을 설치하세요. `example.py`의 로컬 모델 두 개와 매핑을 합의한 필드, 로케일, 기능으로 바꾸세요. 도구와 ACP의 입력 및 출력 키는 일치해야 합니다. 두 스키마 모두 중첩 객체까지 추가 필드를 금지하고 범위를 제한하세요.

* 기존 MCP 도구를 공개하려면 제공자에게 `mapping.as_skill(StdioServerParameters(...))`을 전달하세요. 실행 파일과 인자는 로컬에서 설정합니다. 호출마다 새 하위 프로세스를 시작하며 작업 시간 제한 10초에 SDK 종료 시간이 추가됩니다. 동기식 ACP 핸들러는 컨텍스트 딕셔너리를 무시합니다. 도구는 `readOnlyHint: true`를 선언하고 이와 모순되는 파괴적 작업 힌트를 표시하지 않아야 합니다. [도구 주석](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)은 참고 자료로만 취급하세요. 도구와 커넥터를 독립적으로 검토하고 가격 0, 보관 기간 0이라는 조건을 지킬 수 있는지 확인하세요.
* 전문 에이전트를 MCP 호스트에 제공하려면 `mapping.serve_mcp(router)`를 호출하세요. 라우터는 설정한 오리진 중에서 선택합니다. 게이트웨이는 빈 메모리와 읽기 전용, 무료, 보관 기간 0인 SDK 정책을 적용합니다. 검증된 인자만 전달하며 검증한 결과를 구조화된 콘텐츠와 텍스트 표시 호스트용 동일한 JSON 텍스트 블록으로 반환합니다.

게이트웨이는 도구 결과에 ACP 인증 정보, 작업 식별자, 라우팅 세부 사항을 넣지 않습니다. 실패는 일반적인 메시지로 변환합니다. 예기치 않은 필드는 거부하고 허용한 필드 안의 문자열도 신뢰할 수 없는 데이터로 취급하세요. 하위 프로세스의 파일 시스템, 네트워크, 인증 정보 및 로그 처리를 각각 제한하세요. SDK에서 환경 변수를 필터링하는 것만으로는 프로세스를 격리할 수 없습니다. MCP 파이프를 닫아도 위임한 작업의 취소가 보장되지 않습니다. 게이트웨이를 같은 제공자의 동일 스킬로 다시 연결하지 마세요.
