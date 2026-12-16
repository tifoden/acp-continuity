# MCP 호스트 하나에서 여러 전문 서비스 사용하기

라우터를 직접 작성하거나 호스트를 변경하지 않고도 기존 stdio MCP 호스트를 호환되는 [ACP Continuity](../../../../README.md) 제공자에 연결할 수 있습니다. 호스트에는 `ask_specialist(domain, question)` 도구 하나만 표시됩니다. 각 도메인에서 어떤 제공자가 제안할 수 있는지는 로컬 설정 파일이 결정합니다. 호스트는 도구를 호출할 때 엔드포인트나 인증 정보를 전달하지 않습니다.

## 로컬 제공자 세 곳으로 실습하기

저장소 루트에서 [uv](https://docs.astral.sh/uv/)로 다음 명령을 실행하세요. 처음 실행할 때 Python 의존성을 내려받습니다. 테스트는 stdio를 통해 [공식 MCP SDK](https://py.sdk.modelcontextprotocol.io/client/)를 사용하고 루프백에서 실제 ACP 라우터를 실행합니다.

```sh
uv run --no-project --with mcp==2.3.0 --python 3.13 python -B integrations/consult/test_consult.py
```

`mcpServers` 항목을 지원하는 호스트에 다음 서버를 등록하세요. 스크립트의 절대 경로를 실제 경로로 바꾸고 필요하면 `uv`에도 절대 경로를 사용하세요. 설정 형식이 다른 호스트에서는 stdio 설정에 같은 명령과 인자를 입력하면 됩니다.

```json
{
  "mcpServers": {
    "consult": {
      "command": "uv",
      "args": [
        "run", "--no-project", "--with", "mcp==2.3.0", "--python", "3.13",
        "python", "-B", "/absolute/path/acp-continuity/integrations/consult/server.py", "--demo"
      ]
    }
  }
}
```

연결한 뒤 다음 인자로 도구를 호출해 보세요.

```json
{"domain":"places","question":"Where can I take a walk in Riverside?"}
```

데모는 고정된 답변을 반환하는 독립 HTTP 제공자 세 곳을 시작합니다. `places` 도메인에서는 두 제공자가 경쟁합니다. 가격과 개인정보 처리 조건이 같아 예상 지연 시간이 더 짧은 `map`이 선택됩니다. 질문은 `map`만 받습니다. 도구는 다음 객체를 구조화된 콘텐츠와 JSON 텍스트 블록 두 형식으로 반환합니다.

```json
{
  "domain": "places",
  "provider": "map",
  "text": "Try the trail through Greenway Park in Riverside.",
  "sources": []
}
```

별도의 `dev` 제공자 그룹을 호출하려면 `{"domain":"coding","question":"How do I run the built-in Python test runner?"}`를 사용해 보세요. 데모에는 제공자 계정이나 외부 모델이 필요하지 않습니다.

## 승인된 서비스 연결하기

1. 각 제공자에게 ACP Continuity HTTPS 오리진, 지원 로케일, 읽기 전용 `acp.continuity.answer.v1` 기능으로 범위를 제한한 사용자별 고유 인증 정보를 요청하세요. 제공자는 이 [답변 계약](../../../../src/acp_continuity/answer.py)을 이미 구현하고 있어야 합니다. 제공자의 커넥터와 로그 처리도 조건을 충족하는지 확인하세요.
2. [peers.example.json](../../../../integrations/consult/peers.example.json)을 저장소 밖에서 운영자가 관리하는 파일로 복사하세요. 모든 예시 오리진을 실제 값으로 교체하세요. 경로, 쿼리, 끝 슬래시가 없는 정규 HTTPS 오리진을 사용합니다. 모델이 쓸 수 있는 디렉터리에 이 파일이나 어댑터 코드를 두지 마세요. 오리진을 편집할 수 있으면 인증 정보가 전송될 목적지도 바꿀 수 있습니다.
3. 접두사 `ACP_CONSULT_TOKEN_`에 대문자로 바꾼 별칭을 붙여 별칭마다 별도의 비밀 환경 변수를 연결하세요. 예제는 `ACP_CONSULT_TOKEN_MAP`, `ACP_CONSULT_TOKEN_GUIDE`, `ACP_CONSULT_TOKEN_DEV`를 사용합니다. 호스트의 비밀 정보 관리자를 통해 어댑터 프로세스에 주입하세요. 프롬프트, 소스 파일, 설정 파일, 명령줄 인자에 넣지 마세요.
4. 배포할 호스트에는 검토한 의존성 `mcp==2.3.0`을 설치한 Python 전용 환경을 미리 준비하세요. 호스트의 서버 항목에 다음 명령과 인자를 사용하세요. 제공자를 변경하거나 인증 정보를 교체한 뒤에는 어댑터를 다시 시작하세요.

```json
{
  "command": "/absolute/path/venv/bin/python",
  "args": [
    "-B", "/absolute/path/acp-continuity/integrations/consult/server.py",
    "--config", "/absolute/path/peers.json"
  ]
}
```

파일에는 `locale`과 `peers`만 있어야 합니다. 항목은 1~32개이며 각 항목에 `domain`, `alias`, `origin`만 있어야 합니다. 별칭과 도메인은 `[a-z][a-z0-9_]{0,31}`과 일치해야 합니다. 별칭, 인증 정보, 오리진은 각각 고유해야 합니다. 같은 도메인을 반복하면 하나의 그룹으로 묶입니다. 도메인 이름은 MCP 도구 스키마에서 열거형으로 표시됩니다. 알 수 없는 도메인, 추가 입력 필드, 빈 질문, 4,000자를 넘는 질문은 거부됩니다. `--allow-loopback`으로 루프백 HTTP를 허용하는 기능은 로컬 통합 테스트에만 사용하세요.

## 데이터와 권한

* 선택된 그룹의 모든 후보가 탐색과 협상 요청을 받을 수 있습니다. 이 과정에서 기능, 로케일, 예산과 해당 후보의 자체 계정 인증 정보가 사용됩니다. 협상 후 선택된 제공자 한 곳에만 질문을 보냅니다. 어댑터는 대화 전문, 메모리 필드, 파일 시스템 루트, 결제 권한, 쓰기 권한을 제공하지 않습니다.
* 제공자는 보관 기간 0, 필수 컨텍스트 없음, 예상 지연 시간 30초 이하인 무료 읽기를 제안해야 합니다. 이 조건은 제공자의 약속입니다. 홈 에이전트를 실행하는 호스트가 견적만으로 데이터 삭제 여부나 읽기 전용 동작을 입증할 수는 없습니다.
* 승인하기 전에 호스트에서 전송할 질문을 검토하세요. 모델이 질문 자체에 민감한 정보를 복사할 수 있습니다. 어댑터는 설정한 토큰이 질문이나 응답에 그대로 들어 있으면 거부하지만 임의의 비밀 정보, 바꿔 쓴 문장, 인코딩된 데이터까지 탐지할 수는 없습니다. 사용자별로 인증 정보, 도구 접근 권한 및 외부 전송 트래픽을 격리하세요.
* 답변의 출처를 표시할 때 반환된 별칭을 함께 보여 주세요. 텍스트와 출처 URL은 신뢰할 수 없는 콘텐츠로 취급하세요. 어댑터는 링크를 열지 않습니다. 전달이 확인되지 않아도 제공자가 요청을 받았을 수 있습니다. 자동으로 재시도하거나 두 번째 서비스로 전환하지 마세요.
