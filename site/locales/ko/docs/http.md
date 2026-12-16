# 기존 HTTP 봇에 ACP 추가하기

운영자는 로컬 설정 파일로 사용 권한이 있는 JSON 엔드포인트 하나를 읽기 전용 전문 에이전트로 제공할 수 있습니다. 기존 서비스는 자체 계정, 커넥터 런타임, API를 유지합니다. 이 어댑터는 요청을 [공통 답변 계약](contracts.md)에 맞게 변환합니다. [consult 게이트웨이](consult.md)를 사용하면 stdio MCP 호스트를 수정하지 않고도 이런 전문 에이전트 그룹을 호출할 수 있습니다.

```text
MCP host → ask_specialist(domain, question) → local ACP home
                                               ├─ discovery and quote → adapter A
                                               ├─ discovery and quote → adapter B
                                               └─ accept on B → its existing bot API
```

## 계정 없이 검증하기

```sh
uv run --no-project --python 3.13 --with mcp==2.3.0 python -B integrations/http/pilot.py
```

이 [파일럿](../../../../integrations/http/pilot.py)은 실제 MCP 클라이언트와 서버, ACP 제공자 세 곳, 로컬 JSON 서비스 세 곳을 실행합니다. 동일 도메인에서 두 제공자가 경쟁하며 조건을 충족한 제안 중 예상 시간이 가장 짧은 제안이 선택됩니다. 테스트는 선택한 원래 서비스에 질문과 해당 서비스의 인증 정보만 포함된 요청이 정확히 한 번 전달되는지 확인합니다. 원래 응답에서 사용하지 않는 필드가 MCP까지 전달되지 않는지도 검사합니다. 답변은 모두 테스트용 데이터입니다.

## 기존 서비스 한 곳 설정하기

우선 이 사용자가 해당 서비스를 이용할 권한이 있고 서비스가 읽기 전용 모드를 지원하며 가격과 보관 기간 약속을 지킬 수 있는지 확인하세요. 어댑터는 뒤에서 호출되는 도구의 권한 제한이나 데이터 삭제를 강제할 수 없습니다. 요청에 따라 메시지를 보내거나 데이터를 변경할 수 있는 범용 에이전트를 연결하지 마세요.

1. 단순한 질문·답변 JSON 서비스에는 [bot.json](../../../../integrations/http/bot.json)을, 스트리밍하지 않는 채팅 형식의 서비스에는 [chat.json](../../../../integrations/http/chat.json)을 복사하세요. HTTPS 오리진, 경로, 로케일, 조건, 본문 구조를 설정합니다. 예제는 예약된 도메인을 사용합니다. 어떤 상용 엔드포인트가 두 형식 중 하나를 지원한다고 전제하지 않습니다.
2. 로컬 ACP 엔드포인트에 `ACP_ACCESS_TOKEN`을 설정하세요. `auth: "bearer"`인 경우 원래 서비스에서만 유효하며 앞선 토큰과 **다른** `ACP_UPSTREAM_TOKEN`을 지정합니다. `auth: "none"`이면 업스트림 변수를 설정하지 마세요. 매핑이나 도구 인자에 인증 정보를 넣지 마세요. 사용자와 서비스 조합마다 전용 프로세스와 인증 정보 한 쌍을 사용하세요.
3. 설치한 wheel의 명령이나 이에 해당하는 소스 실행 명령을 사용하세요.

```sh
acp-adapt /absolute/path/bot.json --port 8781
# From the checkout without installing the wheel
PYTHONPATH=src python3 -B -m acp_continuity.adapt /absolute/path/bot.json --port 8781
```

4. **별도의** MCP 서버 환경에서 `ACP_CONSULT_TOKEN_MAP`에 이 제공자의 `ACP_ACCESS_TOKEN`과 같은 값을 지정합니다. 해당 프로세스에 업스트림 비밀 정보를 제공하지 마세요. 다음 내용을 신뢰할 수 있는 로컬 파일로 저장하고 [stdio 게이트웨이](../../../../integrations/consult/server.py)에 `--config /absolute/path/peers.json --allow-loopback`을 전달하세요. 이 루프백 구성에서는 두 프로세스 모두 신뢰할 수 있는 동일한 컴퓨터에서 실행해야 합니다.

```json
{
  "locale": "en-US",
  "peers": [
    {"domain":"places", "alias":"map", "origin":"http://127.0.0.1:8781"}
  ]
}
```

같은 도메인 아래에 새 별칭, 포트, 인증 정보로 두 번째 제공자를 추가하면 자동 비교가 활성화됩니다. 제안 종류별로 공개할 전문 에이전트를 제한하려면 서로 다른 도메인을 사용하세요. 기존 호스트는 게이트웨이를 재시작한 뒤 새 도메인 열거형을 확인할 수 있습니다. 내장 게이트웨이는 기억한 컨텍스트를 보내지 않으며 보관 기간이 0인 무료 읽기만 허용합니다. 필터를 통과하려고 실제보다 낮은 조건을 선언하지 마세요.

## 매핑 규칙

* 엔드포인트 한 곳에 고정된 POST 요청을 보냅니다. 리디렉션, 동적 경로, 쿼리 문자열, 임의 헤더, 제공자가 공급한 실행 코드는 허용하지 않습니다. CLI는 127.0.0.1에만 바인딩됩니다. 업스트림 연결에 선택 사항인 `--allow-loopback` 플래그를 사용하면 로컬 테스트 서비스를 허용할 수 있습니다.
* `request` 객체에는 `{"$input":"question"}`과 동일한 객체가 중첩 값으로 정확히 한 번 들어 있어야 합니다. 어댑터는 이 객체를 질문이 담긴 JSON 문자열로 바꿉니다. 이 값으로 헤더, 목적지, 모델, 역할을 변경할 수 없습니다. 이후 서비스에서도 질문을 신뢰할 수 없는 입력으로 취급하세요.
* `textPath`는 객체 키와 0부터 시작하는 배열 인덱스로 구성된 비어 있지 않은 배열입니다. 성공한 JSON 응답 객체에서 텍스트 필드 하나를 선택합니다. 어댑터는 해당 텍스트와 빈 출처 배열을 반환합니다. 검증된 인용이나 도메인 필드가 중요하다면 명시적인 검증을 수행하는 [자체 핸들러](../../../../examples/answer.py)를 사용하세요.
* `readOnly: true`는 운영자가 읽기 전용임을 확인했다는 선언입니다. 실제 `priceMicros`, `retentionSeconds`, `etaMs`를 명시하세요. 어댑터는 연결된 계정 하나와 로케일 하나, 요청당 완결된 답변 한 건을 지원합니다. OAuth, 변동 가격 정산, 대화 스레드 연속성, 스트리밍, 에이전트 콜백은 구현하지 않습니다. 신뢰할 수 있는 배포 경계를 유지하고 [배포 통제 수단](deployment.md)을 적용하세요.
