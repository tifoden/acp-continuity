# 기존 에이전트에 ACP 추가하기

서버 코드를 바꾸지 않고 읽기 전용 MCP 도구 하나나 A2A 에이전트를 연결합니다. 브리지는 로컬 HTTP에서 ACP 0.1 조건을 협상하고 선택한 에이전트에만 질문을 전달합니다. Python 3.11 이상과 Git, uv를 준비하고 새 디렉터리에서 시작하세요.

## 설치

특정 Git 커밋으로 설치합니다. 기존 0.3.0a1 배포본에는 이 명령이 없습니다.

```sh
uv venv --python 3.13
uv pip install 'acp-continuity[mcp] @ git+https://github.com/tifoden/acp-continuity.git@f11ab924d9cf3f0360356bbe399f2e4703e88aab'
. .venv/bin/activate
```

아래에서 한 가지 방식을 선택하세요. 이미 읽기 전용으로 제한된 신뢰할 수 있는 격리 환경만 연결하세요. 예제는 무료이며 보관 기간이 0초입니다. `--retention`에는 실제 최대 보관 시간(초), `--price`에는 마이크로 단위의 가격을 입력합니다. 조건을 모르면 진행하지 마세요. 브리지는 상대 서비스의 약속을 강제할 수 없습니다.

A2A만 쓴다면 설치 명령에서 `[mcp]`를 빼세요. 코어에는 실행 의존성이 없습니다. 기존 서버와 브리지의 환경을 분리하세요.

## MCP stdio

도구 이름과 평소 서버를 실행하는 명령을 사용합니다. 명령은 두 개의 하이픈 뒤에 마지막으로 적습니다.

```sh
acp-bridge --read-only --retention 0 --check pencils --mcp stock -- python catalog.py
```

[예제 서버](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/catalog.py)의 응답은 `24 available`입니다. 문자열 인자가 하나면 자동으로 인식합니다. 여러 개면 `--argument item`으로 하나를 지정하고 나머지는 선택 사항이어야 합니다. 텍스트 블록 또는 문자열 하나는 자동으로 반환합니다. 구조화된 결과에 필드가 여러 개면 `--field title`로 하나만 선택하세요. 옵션은 두 하이픈 앞에 둡니다. 쓰기나 삭제 가능성을 명시한 도구는 거부합니다. 힌트만으로 안전을 보장할 수 없습니다.

브리지는 MCP SDK 2.3.0을 사용합니다. 기존 FastMCP 서버는 소스 수정 없이 원래 인터프리터로 실행하세요.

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

[예제 서버](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/desk.py)는 다른 터미널에서 `uv run --no-project --with a2a-sdk==1.4.1 python desk.py 8011`로 실행합니다. 예상 응답은 `Open until 18:00`입니다. 텍스트 한 부분을 담은 에이전트의 직접 메시지 하나만 지원합니다. Task, 스트리밍, JSON-RPC에는 별도 어댑터가 필요합니다.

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

SDK의 ASGI 어댑터에도 같은 제공자를 사용할 수 있습니다. MCP는 `mcp_reader(["python", "catalog.py"], "stock")`로 바꾸세요. 영어 `acp.continuity.answer.v1` 계약을 제공합니다. 용도별로 신뢰할 수 있는 제공자 그룹을 분리하세요. 자체 서명과 쓰기 작업은 지원하지 않습니다.
