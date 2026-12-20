# 첫 작업 위임하기

[기존 MCP·A2A 연동](./bridge.md)

도서관 안내 에이전트에게 지점이 몇 시에 문을 닫는지 물어보겠습니다. 홈 에이전트는 사용자가 사는 동네와 통근 경로를 기억하지만 도서관에는 동네 정보만 있으면 됩니다. 이 예제에서는 메모리의 어떤 필드가 도서관의 핸들러까지 전달되는지 직접 확인할 수 있습니다.

이미 연결한 서비스를 활용하려면 [Poppy 연동 가이드](./poppy.md)를 참고하세요.

## 코드 가져오기

Git, Python 3.11 이상, POSIX 셸을 준비하세요. Python SDK는 표준 라이브러리만 사용합니다. 두 에이전트는 모두 로컬에서 실행되며 HTTP로 통신합니다. 도서관 지점 정보는 가상 데이터입니다.

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
```

## 두 에이전트 실행하기

다음 코드를 저장소 루트에 `hours.py`로 저장하세요. 공통 계약인 `answer_skill`을 사용하면 전문 에이전트가 질문을 받아 답변 텍스트와 출처 목록을 반환할 수 있습니다. 출처 목록은 비어 있어도 됩니다.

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

같은 디렉터리에서 실행하세요. `PYTHONPATH` 설정은 이 명령에만 적용됩니다.

```sh
PYTHONPATH=src python3 -B hours.py
```

```text
Library received ['regionHint']
The branch closes at 18:00.
Allow 25 minutes to get there.
```

## 질문이 전달되는 과정

홈 에이전트는 제공자의 공개 카드를 읽은 뒤 질문을 보내지 않고 읽기 전용 요청의 조건을 제시합니다. 도서관은 `regionHint`를 받으면 답할 수 있다고 제안합니다. 홈 에이전트는 정책을 확인한 후 질문 전체에 그 값 하나만 덧붙여 보냅니다. 출력의 마지막 줄은 홈 에이전트의 메모리에서 가져옵니다. 스크립트가 종료되면 서버도 멈춥니다.

`memory`에서 `Juniper`를 `Willow`로 바꿔 다시 실행하세요. `20:00`이 표시될 것입니다. 이어서 `allowed_context`를 `()`로 바꿔 보세요. 핸들러가 아무것도 출력하기 전에 홈 에이전트에서 `NoMatch` 예외가 발생합니다.

## 다음 단계

[Python에서 두 제안 비교하기](python.md), [Node.js에서 두 역할 실행하기](javascript.md), [각 에이전트가 알 수 있는 정보 확인하기](concepts.md) 중 하나를 선택하세요.
