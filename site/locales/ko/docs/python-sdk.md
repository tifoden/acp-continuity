# Python SDK

MCP 전송에는 mcp 추가 패키지가 필요합니다. [ACP Bridge](https://tifoden.github.io/acp-continuity/docs/bridge/).

[PyPI · 0.4.0a1](https://pypi.org/project/acp-continuity/0.4.0a1/)

```sh
python3 -m pip install acp-continuity==0.4.0a1
```

Python 3.11 이상 가상 환경에서 저장소 루트의 `python -m pip install .` 명령으로 설치하거나 제공된 wheel을 설치하세요. 배포 이름은 `acp-continuity`이고 코드에서 가져올 때 쓰는 이름은 `acp_continuity`입니다. 별도 런타임 의존성은 없습니다. 레퍼런스 전송 계층은 동기식입니다. 비동기 호스트에서는 위임 작업을 `asyncio.to_thread`로 감싸세요.

## 전문 에이전트 구현하기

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

사용자 계정 격리, 권한 부여, 결과 형식, 가격, 삭제, 도구 제한은 제공자의 책임입니다. 토큰은 제공자 내부의 주체를 식별합니다. `current_call()`은 핸들러가 실행되는 동안에만 해당 주체의 별칭, 스킬, 로케일, 제안 ID 및 수락 메시지 ID를 반환합니다. 핸들러에 원본 토큰은 전달되지 않습니다. `serve(provider)`는 루프백 테스트용 컨텍스트 관리자입니다. 단일 프로세스에서 통합 테스트를 하려면 신뢰할 수 있는 공개 오리진과 함께 [asgi_app](../../../../examples/provider.py)을 사용하세요.

제공자 한 곳은 여러 스킬 ID를 공개할 수 있습니다. 레퍼런스 제공자는 스킬마다 고정 제안 템플릿 하나를 사용하며 제안의 기본 수명은 60초이고 대기 중인 제안은 최대 4,096건입니다. 카드 하나 안에서 ID는 중복될 수 없습니다. 작업 부하에 따라 견적을 산출하려면 정보 공개 전의 제약을 그대로 지키면서 [통신 연산](specification.md)을 구현하세요. 비공개 입력을 읽지 않고도 유의미한 견적을 낼 수 있어야 합니다.

## 홈 에이전트에서 호출하기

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

연결된 여러 서비스와 협상하려면 연결 대상을 여러 개 지정하세요. 요청량이 많다면 인증된 홈 에이전트 계정별로 라우터 하나를 재사용하는 것이 좋습니다. 연결 대상마다 별개의 오리진과 인증 정보가 있어야 합니다. 기본 설정에서는 최대 64곳을 등록하고 8곳에 병렬로 요청할 수 있습니다. 블로킹 작업마다 소켓에서 데이터가 오가지 않아도 되는 시간은 30초입니다. `discover()`는 오리진과 지원 ID의 매핑을 반환하며 사용할 수 있는 카드가 없으면 빈 튜플을 사용합니다. `delegate()`는 매번 새로 탐색합니다. 연결 대상별 필드 제한과 `Policy.allowed_context`, 선택한 제안의 교집합만 전달합니다.

| API | 의미 |
| --- | --- |
| `Policy(locale, effect, max_price_micros, max_retention_s, max_eta_ms, allowed_context)` | 기본값은 순서대로 `en`, `read`, 0, 0, 30,000, 빈 튜플입니다. 키 목록은 튜플로 전달하세요. |
| `approve(review)` | 동기식 로컬 콜백입니다. 검토 객체에는 `provider`, `offer`, `input`, `context`가 있습니다. 리터럴 `True`를 반환해야만 실행할 수 있습니다. 전송할 바이트열은 콜백을 호출하기 전에 고정됩니다. [제공자 두 곳을 사용하는 예제](../../../../examples/handoff.py)를 참고하세요. |
| `Result` | `output`, `provider`, `offer`, 수락 메시지의 `message_id`, 후보별 `decisions`를 포함합니다. 반환된 내용은 모두 신뢰할 수 없는 데이터로 취급하세요. |
| `NoMatch` | 수락할 수 있는 제안이 없습니다. `decisions`에서 정책이나 가용성 관련 사유를 확인하세요. 입력은 전송되지 않았습니다. |
| `ApprovalRequired` | 명시적인 승인이 없거나 거절됐습니다. 작업은 실행되지 않았습니다. |
| `ProtocolError` | 잘못된 설정, 지원하지 않는 데이터, 만료 또는 재전송입니다. 로컬 계약을 확인하세요. |
| `OutcomeUnknown` | 수락을 시도했지만 확인된 프로토콜 결과가 없습니다. `provider`, `offer_id`, `message_id`로 처리 결과를 확인하세요. 자동으로 재시도하지 마세요. |

요청할 스킬은 애플리케이션이 결정합니다. 로컬 모델은 알려진 스킬 ID 중 하나를 선택할 수 있지만 제공자 URL, 인증 정보, 승인 또는 자동 후속 작업을 지정하게 해서는 안 됩니다. 프로토콜상 유효한 응답을 받은 후에도 도메인 검증에 실패하면 작업 흐름을 멈추세요. 제공자가 이미 작업을 수행했을 수 있습니다.
