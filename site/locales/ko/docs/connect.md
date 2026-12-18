# ACP Connect

평소 쓰는 봇과의 개인 대화에서 질문하고 그 자리에서 답을 받으세요. ACP를 쓰기 위해 별도 앱을 설치하거나 중앙 서버에 접속할 필요는 없습니다.

이미 연결한 서비스를 활용하려면 [Poppy 연동 가이드](./poppy.md)를 참고하세요.

## 여러 결과를 한 대화에서 받기

공개 저장소와 최근 소셜 게시물을 함께 조사해 달라고 해 보세요. 주 에이전트가 각 연결에 필요한 조회 조건만 나눠 보내고 두 작업을 동시에 요청할 수 있습니다. 대기 중인 작업은 원래 ID로 확인하고 결과를 합쳐 처음 대화에 답합니다.

[호스트 워크플로 실행기](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/WORKFLOWS.md)는 허용한 결과만 다음 작업에 전달할 수 있습니다. 예약, 결제, 메시지 발송은 각각 승인이 필요합니다. 작업을 받을 수 있는 상대와 원래 대화를 이어갈 수 있는 호스트가 있어야 합니다.

## 자동 라우팅 설정하기

상대 서비스가 요청을 받는 방식에 따라 연결 방법을 선택하세요. 허용한 조회 작업은 한 번 설정하면 됩니다. 권한이 만료되거나 요청 범위가 달라지면 서비스에서 다시 승인을 요청할 수 있습니다.

- **[MCP 직접 연결](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/DIRECT.md)** — 평소 쓰는 봇에 신뢰하는 서비스의 MCP 커넥터를 추가하세요. 필요하면 로그인하고 읽기 권한을 승인하세요. “공개 저장소의 문서 목차를 물어보면 소유자와 저장소 이름만 DeepWiki에 보내고 여기서 답해 줘” 같은 지침을 봇에 저장하면 해당 서비스의 도구를 직접 호출합니다.
- **[개인 중계기](https://github.com/tifoden/acp-continuity/tree/main/integrations/router)** — 상대 봇이 외부로 요청을 보내기만 할 수 있다면 신뢰하는 중계기에 두 봇을 연결하고 각각 인증하세요. 상대 봇은 주기적으로 요청을 확인해 결과를 돌려주도록, 평소 쓰는 봇은 그 결과를 가져오도록 설정하세요. 상대 봇이 자동으로 일을 시작하려면 요청 수신 시 실행되거나 정기적으로 요청을 확인해야 합니다.

“Muse에 부탁해서 Threads의 @instagram 공개 게시물 하나를 찾아줘”라고 하면 Muse를 지정합니다. “Threads에서 @instagram 공개 게시물 하나를 찾아줘”라고 하면 라우터가 승인된 연결 중 검색 기능을 갖춘 곳을 선택합니다. 두 예제는 조회 전용으로 구매를 실행할 수 없습니다. 서비스 이름은 예시이며 해당 업체의 공식 지원을 의미하지 않습니다.

<div id="route-setup"></div>

## 공개 자료로 체험하기

아래 체험은 저장한 라우팅 설정과 별개로 동작합니다. Threads 예제에서는 사용자가 직접 메시지를 보내야 합니다.

<div id="connect-example"></div>

브라우저가 로컬 어댑터 두 개를 탐색합니다. 제안을 수락하면 선택된 어댑터만 입력을 받습니다. 메시지를 열어 로컬 요청 준비 단계에 적용되는 조건을 확인하세요. 외부 서비스에는 각 서비스의 정책이 적용됩니다.

저장소를 선택하면 [DeepWiki MCP](https://docs.devin.ai/work-with-devin/deepwiki-mcp)를 직접 호출합니다. Threads를 선택하면 로그인한 Muse 대화창에 보낼 문구가 만들어집니다. 결과를 다른 봇에 보내기 전에 내용을 검토하세요. 이 페이지는 로그인 세션에 접근하지 않습니다.

## 사용 중인 봇 연결하기

이하 예제에서는 요청을 직접 검토할 수 있는 별도의 [로컬 중계기](https://github.com/tifoden/acp-continuity/tree/main/integrations/connect)를 사용합니다. 외부로 HTTPS 요청을 보낼 수 있는 봇에 준비된 문구를 직접 보내고 답변을 검토한 뒤 원래 대화로 전달합니다. 어댑터와 승인 화면은 사용자 기기에서 실행됩니다.

## 내 컴퓨터에서 실행하기

[uv](https://docs.astral.sh/uv/)를 설치한 다음 [저장소](https://github.com/tifoden/acp-continuity) 최상위 디렉터리에서 다음 명령을 실행하세요.

```sh
uv run --python 3.13 integrations/connect/connect.py --demo --open
```

**Coding**을 선택하고 **Use example**, **Review request**를 차례로 누르세요. **Requests**에서 수신자와 질문을 확인한 뒤 **Approve for Orca Bot**을 선택하면 **17 + 25**의 답이 **42**로 표시됩니다. **General**을 선택하면 반대로 **Grok Bot**이 질문을 받습니다. 전달 전에 요청을 거절하려면 **Decline**을 누르세요.

데모에서는 두 예제 프로그램이 내 컴퓨터에서 답을 만듭니다. 서비스 계정은 필요하지 않습니다.

## 내 클라이언트 연결하기

**Ctrl+C**로 예제를 종료하세요. 다음 명령으로 개인 세션을 시작하고 터미널을 열어 두세요.

```sh
uv run --python 3.13 integrations/connect/connect.py --open
```

원격 클라이언트를 쓰려면 먼저 [원격 설정과 승인 절차](https://github.com/tifoden/acp-continuity/tree/main/integrations/connect)를 확인하세요. 임시 HTTPS 주소가 필요하면 `cloudflared`를 별도로 설치하고 위 명령에 `--quick-tunnel`을 추가하세요. 베어러 토큰으로 보호되는 MCP 엔드포인트만 Cloudflare를 통해 최대 30분간 공개됩니다. 콘솔은 내 컴퓨터에서만 열립니다. 이 모드에서는 산술 문제와 정수로 된 답만 주고받을 수 있습니다.

1. **Agents**에서 각 클라이언트의 **Set up**을 여세요. 로컬 stdio 방식은 **Copy JSON**으로, 원격 커넥터는 **Copy URL**과 **Copy token**으로 설정합니다. 각 클라이언트에는 해당 설정만 등록하고 인증 정보와 개인 콘솔 링크는 채팅에 붙여 넣지 마세요.
2. **Copy instructions**로 각 에이전트의 지침을 복사해 설정하세요. 두 클라이언트에 각각 `acp_routes` 호출을 요청하고 연결된 이름을 확인하세요.
3. Grok 클라이언트에 `acp_delegate`를 사용해 **17 + 25**를 `coding` 분야로 보내 달라고 하세요. **Requests**에서 질문 원문과 수신자를 확인하고 승인하거나 거절하세요. 개인 콘솔에서 직접 질문을 보내면 전송과 동시에 승인됩니다.

## 답변 가져오기

승인하면 ACP를 통해 로컬 수신함에 접수증이 발급됩니다. 웹훅을 설정하면 수신 에이전트를 깨울 수 있습니다. 웹훅이 없다면 수신 에이전트에 수신함을 확인해 달라고 요청하세요. 수신 에이전트는 `acp_claim`으로 질문을 한 번 가져온 다음 `acp_complete`로 답변을 제출합니다. 발신 에이전트는 같은 작업 ID로 `acp_result`를 호출해 답을 받습니다.

중계기는 요청 등록 후 15분이 지나면 질문과 답변 내용을 지웁니다. 상대가 이미 가져간 질문은 취소해도 회수할 수 없으며 연결된 서비스에 사본이 남을 수 있습니다. 민감한 정보가 없는 예제로 진행하고 답변을 실제 작업에 사용하기 전에 확인하세요.

## 내 에이전트 구성하기

[경로 설정 파일](https://github.com/tifoden/acp-continuity/blob/main/integrations/connect/agents.example.json)에 MCP 클라이언트를 2개에서 8개까지 등록할 수 있습니다. 각 분야는 한 곳에서만 담당합니다. 예제에서는 주 에이전트가 코딩 질문을 개발 에이전트에, 장소 검색을 현지 가이드에 맡깁니다. 파일에 인증 정보를 넣지 마세요.

```sh
uv run --python 3.13 integrations/connect/connect.py --open --agents integrations/connect/agents.example.json
```

각 클라이언트는 `acp_routes`를 호출해 다른 에이전트의 담당 분야를 확인합니다. 경로는 사용자가 정하며, 실제로 접근할 수 있는 도구와 데이터는 각 서비스의 권한에 따릅니다.
