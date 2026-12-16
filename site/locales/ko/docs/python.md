# Python에서 두 제공자 비교하기

도서관 서비스 두 곳이 조용한 열람실을 찾아줄 수 있습니다. 한 곳은 예상 시간이 40밀리초이고 지점과 선호 층을 요청합니다. 다른 곳은 예상 시간이 300밀리초이며 지점만 필요합니다. 어느 곳에 요청을 보내야 할까요?

## 저장소 준비하기

Python 3.11 이상과 POSIX 셸이 필요합니다. 이미 저장소를 복제했다면 이 단계는 건너뛰세요. 예제는 저장소 루트에서 실행합니다.

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
```

## 두 서비스에 같은 계약 적용하기

다음 코드를 `rooms.py`로 저장하세요. 두 제공자 모두 `org.example.library.room.v1`을 구현합니다. 검색에 성공하면 열람실 이름 하나를 반환합니다. 열람실 이름과 예상 시간은 예시입니다.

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

## 선택 결과 살펴보기

```sh
PYTHONPATH=src python3 -B rooms.py
```

```text
Floor finder eligible
Branch desk selected
Recommended room Garden Room
```

두 제안 모두 정책을 충족합니다. 레퍼런스 라우터는 우선 공개하는 필드 수를 최소화합니다. 동률이면 가격, 보관 기간, 예상 지연 시간, 설정한 연결 대상 순서로 비교합니다. 지점 안내 데스크는 선호 층을 받지 않아 1층 열람실을 반환합니다. 어느 서비스에도 도서관 회원증 번호는 전달되지 않습니다.

## 조건 하나 바꿔 보기

`Policy(...)` 안에 `max_eta_ms=100`을 추가하고 다시 실행하세요. 지점 안내 데스크는 예상 시간이 한도를 넘어서 요청을 거절합니다. 층별 검색 서비스는 승인된 필드 두 개를 모두 받아 Sky Room을 추천합니다. 이 한도는 제안의 예상 시간에 적용되며 이미 실행 중인 작업을 취소하지 않습니다.

이번에는 시간 한도를 유지하고 `allowed_context=("branch",)`로 설정하세요. 층별 검색 서비스가 요구하는 키 중 하나는 이 작업에서 허용되지 않습니다. 라우터는 어느 서비스에도 입력을 보내지 않고 `NoMatch` 예외를 발생시킵니다. 애플리케이션에서는 사용자에게 조건 변경을 요청하기 전에 예외의 `decisions`를 확인하세요.

제공자 권한 부여와 결과가 불확실한 경우의 복구 방법은 [Python SDK 레퍼런스](https://github.com/tifoden/acp-continuity/blob/main/docs/PYTHON.md)에서 확인하세요.
