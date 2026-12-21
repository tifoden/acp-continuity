# 기존 에이전트에 ACP 추가하기

기존 MCP 도구와 A2A 에이전트를 서버 코드 변경 없이 연결합니다. 읽기부터 시작하거나 개별 작업을 검토하세요. 지원하는 서버는 나중에 조회할 수 있는 Task를 반환합니다.

## ACP Router

Node.js 22.13 이상에서 여러 읽기 도구를 연결합니다. scan은 서버를 실행하지 않고 로컬 설정만 확인합니다. init에서 서버를 선택하면 사용자 권한으로 명령이 실행될 수 있으므로 먼저 설정 파일을 검토하세요.

```sh
npm install acp-continuity-router@0.5.0
npx acp-router scan
npx acp-router init
```

manage가 출력하는 비공개 로컬 링크에서 읽기 권한을 검토하고, 같은 일을 하는 도구를 하나의 기능으로 묶고, 한도를 설정하세요. 정책 변경은 다음 호출부터 적용됩니다. 권한이나 이력 설정을 변경하면 호스트를 재시작하세요. Router는 ACP 실시간 제안과 사용자가 검토한 MCP 조건을 비교합니다. 한도가 설정된 항목의 값을 모르면 후보에서 제외합니다. 선택적으로 요청과 응답 본문 없이 소요 시간과 평점을 기록할 수 있습니다.

```sh
npx acp-router manage
```

신뢰하는 서버와 읽기 도구를 번호로 선택하세요. 저장 후 출력된 항목을 MCP 호스트 설정에 추가하고 호스트를 재시작하세요. 원본 설정은 유지하세요. 호스트가 도구를 고르면 Router가 권한을 확인하고 호출마다 한 곳으로 전달합니다. 건별 승인이 필요한 쓰기는 아래 브리지를 사용하세요.

승인한 연결을 진단하고 공통 문서 검색의 선택 근거를 확인하세요. 이 선택형 예제는 공개 서버 네 곳에 연결하므로 공개 정보만 입력하세요. 미리보기는 조건을 요청할 수 있지만 제안을 수락하거나 도구를 실행하지 않습니다. 저장소 경로나 패키지명을 외부로 보내지 않으려면 manage에서 식별자 필터를 켜세요.

```sh
npx acp-router demo --skills --config public.json
npx acp-router doctor --config public.json
npx acp-router explain docs.lookup.v1 --config public.json
```

임시 설정으로 정해진 공개 조회 세 건을 병렬 실행합니다. 결과는 직접 공유하기 전까지 로컬에만 남습니다. 민감한 작업에는 미리 승인한 질문 목록을 쓰거나 구조화된 입력과 접근 범위가 지정된 미디어 참조를 지원하는 별도 서명 MCP 연결을 사용할 수 있습니다.

```sh
npx --yes acp-continuity-router@0.5.0 pilot --public
```

impact로 변경할 정책의 영향을 오프라인에서 비교하세요. 개발자용 설정에는 문서 본문 조회와 코드 예제 검색이 포함됩니다. 정책만 변경하면 다음 호출부터 적용됩니다. 권한이나 이력 설정을 바꾸면 재시작하세요. 서명 복구를 켜면 요청과 결과가 로컬에 저장됩니다.

```sh
npx acp-router demo --developer --config dev.json
npx acp-router export-policy candidate.json --config dev.json
npx acp-router impact candidate.json --config dev.json
```

[npm 패키지](https://www.npmjs.com/package/acp-continuity-router/v/0.5.0) · [Docker 설치](https://github.com/tifoden/acp-continuity/tree/main/integrations/router/local) · [실측 결과](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/local/RESULTS.md)

## 설치

npm CLI는 Node.js 22.13 이상만으로 실행됩니다. Python이나 uv가 필요 없습니다. PyPI CLI는 Python 3.11 이상을 사용합니다. 연결할 서버는 원래 환경에서 실행하세요.

### Node.js

```sh
npm install acp-continuity-client@0.4.0-draft.2
npx acp-bridge --read-only --retention 0 --check pencils --mcp stock -- node node_modules/acp-continuity-client/cli/catalog.mjs
export PATH="$PWD/node_modules/.bin:$PATH"
```

Node 예제는 패키지 안의 로컬 서버를 실행합니다. 외부 계정 없이 `24 available`을 확인할 수 있습니다.

### Python

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install 'acp-continuity[mcp]==0.4.0a1'
```

아래에서 한 가지 방식을 선택하세요. 이미 읽기 전용으로 제한된 신뢰할 수 있는 격리 환경만 연결하세요. 예제는 무료이며 보관 기간이 0초입니다. `--retention`에는 실제 최대 보관 시간(초), `--price`에는 마이크로 단위의 가격을 입력합니다. 조건을 모르면 진행하지 마세요. 브리지는 상대 서비스의 약속을 강제할 수 없습니다.

A2A만 쓴다면 설치 명령에서 `[mcp]`를 빼세요. 코어에는 실행 의존성이 없습니다. 기존 서버와 브리지의 환경을 분리하세요.

## MCP stdio

도구 이름과 평소 서버를 실행하는 명령을 사용합니다. 명령은 두 개의 하이픈 뒤에 마지막으로 적습니다.

```sh
acp-bridge --read-only --retention 0 --check pencils --mcp stock -- python catalog.py
```

[예제 서버](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/catalog.py)의 응답은 `24 available`입니다. 문자열 인자가 하나면 자동으로 인식합니다. 여러 개면 `--argument item`으로 하나를 지정하고 나머지는 선택 사항이어야 합니다. 텍스트 블록 또는 문자열 하나는 자동으로 반환합니다. 구조화된 결과에 필드가 여러 개면 `--field title`로 하나만 선택하세요. 옵션은 두 하이픈 앞에 둡니다. 쓰기나 삭제 가능성을 명시한 도구는 거부합니다. 힌트만으로 안전을 보장할 수 없습니다.

PyPI · 브리지는 MCP SDK 2.3.0을 사용합니다. 기존 FastMCP 서버는 소스 수정 없이 원래 인터프리터로 실행하세요.

```sh
acp-bridge --read-only --retention 0 --check A12 --mcp lookup --legacy --field title -- /path/to/server/.venv/bin/python server.py
```

## MCP Streamable HTTP

정확한 엔드포인트를 입력합니다. 하위 프로세스를 실행하지 않습니다. Bearer 인증이 필요한 경우에만 `ACP_UPSTREAM_TOKEN`을 설정하세요. 다른 URL로의 리디렉션은 거부됩니다.

```sh
acp-bridge --read-only --retention 0 --check A12 --mcp lookup --field title --mcp-url https://agent.example/mcp
```

## A2A HTTP+JSON

A2A 1.0 인터페이스 기본 URL을 입력합니다. `/message:send`가 없으면 자동으로 추가됩니다. 루프백 IP 외에는 HTTPS가 필요합니다. Bearer 인증이 필요하면 `ACP_UPSTREAM_TOKEN`을 설정하세요.

```sh
acp-bridge --read-only --retention 0 --check north --a2a http://127.0.0.1:8011/desk
```

POST 요청은 `A2A-Version: 1.0`을 보내고 `Content-Type`와 `Accept`에 `application/a2a+json`을 사용합니다. 응답은 `application/a2a+json`과 `application/json`을 모두 허용합니다. 다음은 응답 예시입니다.

```json
{"message":{"role":"ROLE_AGENT","messageId":"reply-123","parts":[{"text":"Open until 18:00"}]}}
```

[예제 서버](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/desk.py)는 다른 터미널에서 `uv run --no-project --with a2a-sdk==1.4.1 python desk.py 8011`로 실행합니다. 예상 응답은 `Open until 18:00`입니다. 텍스트 한 부분을 담은 에이전트의 직접 메시지 하나만 지원합니다. 비동기 결과는 아래 Task 모드를 사용하세요. 스트리밍과 JSON-RPC는 지원하지 않습니다.

## 계속 실행하기

같은 명령에서 `--check QUESTION`을 뺍니다. 별도 난수 토큰을 생성해 브리지와 클라이언트 환경에 설정합니다. 예제는 셸 하나를 사용합니다.

```sh
export ACP_ACCESS_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
acp-bridge --read-only --retention 0 --port 8170 --mcp stock -- python catalog.py &
bridge_pid=$!
# The local client waits up to three seconds for discovery before sending input.
acp-bridge --ask http://127.0.0.1:8170 --retention 0 --check pens
kill "$bridge_pid"
```

시작이 느리면 주소가 출력될 때까지 기다리세요. A2A의 경우 리스너에서 `--mcp stock -- python catalog.py`을 `--a2a http://127.0.0.1:8011/desk`로 대체합니다. 클라이언트에는 ACP_ACCESS_TOKEN만 필요하며 상위 서비스 토큰은 리스너에만 둡니다. 성공 시 `status`, `text`, `skill`, `offerId`, `messageId`가 포함된 JSON을 받습니다. 실행 여부가 불분명하면 재시도 전에 상위 서비스에서 확인하세요. 단일 계정용 로컬 리스너는 외부에 공개하지 마세요. 대화 이력, ACP 토큰, 임의의 도구 선택 정보는 전달하지 않습니다.

## Python에서 사용

```python
import os
from acp_continuity.bridge import a2a_reader, mcp_reader, read_provider

access_token = os.environ["ACP_ACCESS_TOKEN"]
reader = a2a_reader("https://agent.example/desk", token=os.getenv("ACP_UPSTREAM_TOKEN"))
provider = read_provider(reader, access_token=access_token, retention_s=60)
```

SDK의 ASGI 어댑터에도 같은 제공자를 사용할 수 있습니다. MCP는 `mcp_reader(["python", "catalog.py"], "stock")`로 바꾸세요. 영어 `acp.continuity.answer.v1` 계약을 제공합니다. 용도별로 신뢰할 수 있는 제공자 그룹을 분리하세요. 쓰기는 아래의 별도 승인 경로를 사용합니다.

## 작업 승인

한 작업과 한 계정으로 제한된 신뢰할 수 있는 엔드포인트를 사용하세요. 실제 인자를 비공개 JSON 파일에 담고 reservation, payment, message 중 하나를 선택하세요. 수취인, 통화, 수수료, 취소 조건, 날짜, 수신자 등 해당 조건을 확인하세요. 중요한 조건이 누락되면 승인하지 마세요. 비밀키나 카드 정보는 넣지 마세요. 예제는 가상 샌드박스 주소를 사용합니다.

```sh
echo '{"to":"demo@example.invalid","body":"Review the attached plan."}' > message.json
acp-bridge --action message --id demo-001 --retention 60 --input message.json --mcp send --mcp-url https://sandbox.example/mcp
```

외부 요청 전에 터미널에 대상과 인자, 제안 조건이 표시됩니다. 확인 코드를 한 번 입력하거나 거절하세요. MCP에는 도구 인자가, A2A에는 데이터 파트가 전달됩니다. 작업 이름은 스키마를 변환하거나 가맹점 약속을 강제하지 않습니다. 해당 형식을 지원하는 서비스만 사용하세요. 브리지 비용은 거래 총액과 별개입니다.

## 재전송 없이 결과 회수

A2A 1.0 Task 또는 MCP 2025-11-25 Tasks를 지원하는 경우에만 --task를 붙이세요. 비동기 읽기는 --action 대신 --read-only를 사용합니다. 최초 승인은 상태 조회까지 포함합니다. 같은 명령에 --resume을 추가하면 대기 중인 결과를 조회합니다. 예제는 처음에 기다리지 않습니다. 완료된 Task는 텍스트 결과물 하나 또는 선택된 MCP 텍스트 필드를 반환해야 합니다.

```sh
echo '{"date":"2030-01-01","rooms":1,"totalMinor":15000,"currency":"USD"}' > stay.json
acp-bridge --action reservation --task --wait 0 --id stay-001 --retention 60 --input stay.json --a2a https://sandbox.example/stays
acp-bridge --action reservation --task --wait 0 --id stay-001 --retention 60 --input stay.json --a2a https://sandbox.example/stays --resume
```

~/.acp/bridge의 로컬 기록에는 작업 ID, 요청 지문, 대기 중인 Task 참조가 저장됩니다. 이 디렉터리를 보호하세요. 복구에는 같은 로컬 기록, 인증 정보, 인자와 세션 간 Task를 유지하는 서버가 필요합니다. 처리 여부가 불분명하면 새 작업 전에 외부 서비스에서 확인하세요. 서비스 간 정확히 한 번 실행은 보장하지 않습니다.