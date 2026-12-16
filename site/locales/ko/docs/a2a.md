# 공식 A2A Python 클라이언트로 ACP Continuity 사용해 보기

이 선택적 검사는 [공식 A2A Python SDK](https://github.com/a2aproject/a2a-python)를 클라이언트로, 로컬 ACP Continuity 레퍼런스 구현을 제공자로 사용합니다. 클라이언트는 확장 메시지를 독립적으로 구성합니다. 클라이언트 측에서는 ACP 라우터나 통신 보조 함수를 전혀 호출하지 않습니다.

저장소 루트에서 [a2a-sdk 1.4.1](https://pypi.org/project/a2a-sdk/1.4.1/)이 설치된 격리 환경으로 실행하세요.

```sh
uv run --no-project --python 3.13 --with a2a-sdk==1.4.1 python -B integrations/a2a/check.py
```

예상 출력

```text
PASS  Official A2A client • HTTP+JSON 1.0 • card, decline, offer, result
```

[check.py](../../../../integrations/a2a/check.py)가 일회용 토큰을 생성하고 루프백 서비스를 시작합니다. 리디렉션과 환경 변수로 설정한 프록시를 비활성화한 뒤 실제 HTTP 요청 네 건을 수행합니다.

1. `A2ACardResolver`가 인증 정보 없이 공개 카드를 탐색합니다. 테스트는 오리진, 프로토콜 버전, 필수 확장, Bearer 인증 방식 및 공개한 스킬을 확인합니다.
2. `ClientFactory`가 스트리밍을 끈 상태에서 HTTP+JSON 바인딩을 선택합니다. 허용 시간이 0밀리초인 조건 요청은 지연 시간을 사유로 거절됩니다.
3. 두 번째 조건 요청에서는 30초까지 허용하며 지점이 속한 지역 정보만 요구하는 무료 읽기 전용 제안을 받습니다. 두 요청에는 모두 검색어와 지역 값이 포함되지 않습니다.
4. 클라이언트가 조건을 확인하고 예제 입력을 담아 제안을 수락한 뒤 해당 요청과 연결된 결과 `Old Town Cedar Park`를 검증합니다.

SDK는 HTTP 전송과 protobuf 직렬화를 담당합니다. 테스트는 `with_a2a_extensions`를 통해 확장 URI를 보내고 호출별 헤더에 인증 정보와 미디어 유형을 설정하며 각 응답에 데이터 파트가 하나 있어야 한다고 요구합니다. HTTP 훅은 각 JSON 본문을 엄격한 `AgentCard`, `SendMessageRequest` 또는 `SendMessageResponse` protobuf 타입으로도 파싱합니다. 이 테스트는 protobuf가 `0.0`으로 표현한 정수 조건이 협상 과정에서 유지되는지 확인합니다.

## 검사 범위

A2A 1.0에서 [직접 메시지 프로필](specification.md)을 검사합니다. 기존 A2A 애플리케이션도 ACP Continuity의 조건 요청, 정보 공개, 수락 규칙을 구현해야 합니다. 픽스처는 로컬에서 문자열 연산을 수행합니다. 외부 봇과 통신하지 않으며 스트리밍, 태스크 관리, 대체 바인딩, 위임된 쓰기 또는 운영 환경 인증은 검사하지 않습니다. 독립적인 제공자 검사는 [상호운용성 키트](provider-tests.md)를 참고하세요.
