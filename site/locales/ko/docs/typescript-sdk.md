# TypeScript용 ACP Continuity

npm CLI는 내장 Python 브리지를 실행합니다. uv를 설치하거나 ACP_PYTHON에 Python 3.11 이상 인터프리터를 지정하세요. MCP에는 mcp==2.3.0이 필요합니다. [ACP Bridge](https://tifoden.github.io/acp-continuity/docs/bridge/).

이 Node.js 22 이상용 ESM 패키지는 ACP Continuity 0.1 통신 초안의 홈 에이전트 라우터와 읽기 전용 제공자를 모두 구현합니다. 둘 다 Python이나 별도 런타임 의존성 없이 동작합니다.

```sh
npm install https://github.com/tifoden/acp-continuity/releases/download/v0.4.0-draft.1/acp-continuity-client-0.4.0-draft.1.tgz
```

## 실제 메시지 교환해 보기

이 디렉터리에서 처음 두 명령으로 Node.js 테스트를 실행하세요. 선택 사항인 언어 간 연동 검사에는 Python 3.11 이상도 필요합니다.

```sh
npm ci
npm test
npm run test:interop
```

마지막 명령은 임시 토큰을 사용해 루프백 포트에서 Python 제공자를 시작합니다. Node.js 클라이언트는 지역 검색 스킬을 탐색하고, 로케일 불일치를 처리하고, 승인되지 않은 컨텍스트 요청을 차단한 뒤 필드 하나를 허용해 작업에 성공합니다. Python 테스트는 모든 핸들러 호출을 확인합니다. 외부 봇 서비스 계정은 필요하지 않습니다.

## 애플리케이션에서 사용하기

`npm ci` 다음에 `npm pack`을 실행하고 생성된 tarball을 사용할 프로젝트에 설치하세요. 예를 들어 호출 측 프로젝트에서 `npm install /path/to/acp-continuity-client-0.4.0-draft.1.tgz`를 실행합니다. 연결 대상마다 경로나 끝 슬래시가 없는 정규 HTTPS 오리진과 해당 제공자가 발급한 별개의 Bearer 토큰을 설정합니다. 이 예제에서는 제공자가 상호운용성 테스트에 쓰는 검색 스킬을 구현했다고 가정합니다.

```ts
import { Router } from "acp-continuity-client";

const skill = "org.example.district.lookup.v1";
const origin = process.env.ACP_ORIGIN;
const token = process.env.ACP_TOKEN;
if (!origin || !token) throw new Error("Configure the provider first");

const home = new Router([
  { origin, token, skills: [skill], contextKeys: ["district"] }
], { timeoutMs: 10_000 });

const result = await home.delegate(skill, { query: "quiet café" }, {
  policy: { locale: "en-US", allowedContext: ["district"] },
  memory: { district: "Riverside", unrelated: "stays here" }
});

if (typeof result.output.value !== "string") throw new Error("Unexpected result");
console.log(result.provider, result.output.value);
```

인증 정보 없이 지원하는 스킬 ID를 확인하려면 `await home.discover()`를 사용하세요. 반환값에는 등록한 연결 대상 순서대로 `{provider, skills}`가 하나씩 들어 있습니다. 스킬 목록이 `null`이면 카드가 호환되지 않거나 접근할 수 없다는 뜻입니다. 라우터는 위임할 때마다 최신 카드를 다시 확인합니다.

## 스킬 제공하기

이 로컬 제공자는 위의 지역 검색 예제를 구현합니다. 별도의 Node.js 프로세스에서 실행하세요. 두 프로세스에 같은 임시 토큰을 사용합니다. 로컬 클라이언트에서는 출력된 오리진을 사용하고 라우터에 `allowLoopback: true`를 명시적으로 설정하세요. 애플리케이션을 종료할 때 `await server.close()`를 호출합니다.

```ts
import { Provider, serve } from "acp-continuity-client";

const id = "org.example.district.lookup.v1";
const token = process.env.ACP_TOKEN;
if (!token) throw new Error("Set a temporary ACP_TOKEN");

const provider = new Provider({
  name: "District demo",
  credentials: [{ token, principal: "demo-account", skills: [id] }],
  skills: [{
    id, description: "Echo a question with its district",
    locales: ["en-US"], requiredContext: ["district"],
    validateInput: (i, c) => typeof i.query === "string" && typeof c.district === "string",
    handler: (i, c) => ({ value: i.query!, area: c.district! }),
    validateOutput: o => typeof o.value === "string" && typeof o.area === "string"
  }]
});

const server = await serve(provider);
console.log(server.origin);
```

제공자는 `locales`, `requiredContext`, `etaMs`, `priceMicros`, `retentionSeconds`가 서로 다른 여러 스킬을 공개할 수 있습니다. 모든 인증 정보에는 명시적인 권한 목록이 있습니다. 핸들러의 세 번째 선택적 인자에는 `principal`, `skill`, `locale`, `offerId`, `messageId`가 담깁니다. 인증된 주체로 제공자 내부 계정을 선택하세요. 선택적 입력 및 출력 검증기는 동기식으로 실행되며 리터럴 `true`를 반환해야 합니다. 핸들러는 JSON 객체 또는 Promise를 반환할 수 있습니다. 읽기 전용 커넥터를 사용하고 공개한 데이터 보관 정책을 구현하세요. 제공자는 쓰기 요청을 거절합니다.

TLS 환경에 배포하려면 신뢰하는 TLS 종료 지점 뒤에 `provider.handler("https://agent.example")`를 Node.js HTTP 요청 리스너로 등록하세요. 공개할 오리진을 명시적으로 설정하고 게이트웨이에서 요청 한도와 시간 제한을 지정하세요. 대기 중인 제안은 한 인증 정보에 연결되며 애플리케이션 코드를 호출하기 전에 메모리에서 사용 처리됩니다. 이 구현은 오리진당 프로세스 하나로 실행하세요. 다중 워커 배포에는 원자적 연산을 지원하는 공유 예약 저장소가 필요합니다. 기본 수명은 60초, 대기 중인 제안의 최대 수는 4,096건이며 `ttlSeconds`와 `capacity`로 설정할 수 있습니다.

독립 적합성 키트로 Node.js를 검사하려면 `ACP_TEST_TOKEN`과 `ACP_TEST_OTHER_TOKEN`에 서로 다른 일회용 인증 정보를 설정합니다. 빌드 후 표준 입력을 열어 둔 상태로 `node test/provider.mjs`를 실행하세요. 이 픽스처는 영어로 `org.example.lookup.v1`을 제공합니다. 다른 터미널의 저장소 루트에서 `jsonschema`를 설치하고 같은 인증 정보를 사용해 `python3 spec/conformance.py --allow-loopback --origin ORIGIN`의 ORIGIN에 출력된 오리진을 전달하세요. 표준 입력을 닫거나 SIGTERM을 보내 픽스처를 종료합니다.

## 라우팅 결정하기

1. 신뢰하는 연결 대상을 최대 64곳까지 설정합니다. 대상별 선택 사항인 `skills` 목록으로 해당 대상에 보낼 수 있는 조건 요청을 제한합니다. 빈 목록은 모든 스킬을 차단합니다. 라우터는 리디렉션을 따르지 않습니다. `allowLoopback: true`는 HTTP 오리진에 루프백 주소를 직접 지정한 테스트에서만 켜세요.
2. 애플리케이션이 입력 및 출력 계약을 알고 있는, 버전이 지정된 스킬 ID를 선택하세요. 승인된 작업 입력만 두 번째 인자로 전달합니다. 선택된 제공자는 **해당 객체 전체**를 받습니다. 대화 전문이나 인증 정보를 넣지 마세요.
3. 라우터는 적격 연결 대상에 스킬, 로케일, 효과와 한도를 병렬로 보냅니다. 이 필드들도 외부에 공개되는 정보로 취급하세요. 기본 정책은 영어 읽기 작업, 가격 0, 보관 기간 0초, 예상 시간 최대 30초를 요청합니다.
4. 제공자가 요구한 키는 메모리에 존재해야 하며 `policy.allowedContext`와 연결 대상의 `contextKeys` 제한이 있다면 양쪽에서 모두 허용되어야 합니다. 작업별 허용 목록의 기본값은 빈 목록입니다. 허용된 키 하나에는 그 아래 중첩된 값 전체가 포함됩니다. 각 키의 범위를 가능한 한 구체적으로 정하세요.
5. 라우터는 필수 키가 적은 제안을 우선합니다. 동률이면 100만분의 1달러 단위의 낮은 가격, 초 단위의 짧은 보관 기간, 밀리초 단위의 짧은 예상 지연 시간, 등록된 연결 대상 순서가 앞선 순으로 선택합니다. `result.decisions`는 각 대상이 선택되거나 적격 판정을 받거나 제외된 이유를 알려 줍니다. 제시한 조건은 제공자가 직접 이행해야 합니다.
6. 선정된 제공자에게만 수락 메시지를 보냅니다. `result.output`을 스킬 계약에 따라 검증하고 신뢰할 수 없는 데이터로 취급하세요. 라우터는 출력을 실행하거나 홈 에이전트의 메모리에 기록하지 않습니다.

## 쓰기 승인하기

`policy.effect = "write"`와 신뢰하는 애플리케이션 콜백을 함께 사용하세요. 콜백은 이 작업의 정확한 제공자, 조건, 입력 및 컨텍스트를 변경할 수 없는 형태로 전달받습니다. 그 값을 사용자에게 보여 준 뒤 승인받은 경우에만 리터럴 `true`를 반환하세요. 민감한 읽기 작업에도 같은 콜백을 적용할 수 있습니다.

```ts
import type { Approval, Router } from "acp-continuity-client";

async function submit(home: Router, confirmAction: (a: Approval) => Promise<boolean>) {
  return home.delegate("org.example.draft.save.v1", { title: "Review" }, {
    policy: { effect: "write", maxPriceMicros: 0 },
    approve: confirmAction
  });
}
```

## 실패 처리하기

`DelegationError`를 잡아서 `code`를 확인합니다. SDK는 제공자의 원본 오류 텍스트를 전달하지 않습니다.

| 코드 | 의미 |
| --- | --- |
| `invalid-config`, `invalid-request` | 오리진, 토큰 형식, 정책, JSON 값과 크기를 확인하세요. |
| `no-route` | 적격 견적이 없습니다. 오류의 `decisions`를 확인하세요. |
| `approval-required`, `denied`, `expired` | 승인이 없거나 거절됐거나 늦었습니다. 수락 메시지는 전송되지 않았습니다. |
| `replay`, `capacity` | 중복 제안이거나 로컬 재전송 방지 캐시가 가득 찼습니다. |
| `uncertain` | 수락을 시도했습니다. 다시 시도하기 전에 `provider`, `offerId`, `messageId`를 사용해 제공자와 처리 결과를 확인하세요. 자동으로 재시도하지 마세요. |

클라이언트는 라우터마다 사용한 제안 ID를 최대 4,096개까지 120초 동안 보관합니다. 이는 메모리 내 보호 조치입니다. 제공자는 원자적으로 한 번만 실행하는 기능과 분산 환경의 부수 효과를 관리할 자체 통제 수단을 갖춰야 합니다. 라우터는 수락을 시도한 뒤 재시도하거나 다른 제공자로 전환하지 않습니다.

HTTP 메시지 교환마다 독립된 `timeoutMs` 제한이 적용되며 기본값은 30,000밀리초입니다. 승인 시간은 이와 별개이며 실제 전송 직전에 제안을 다시 확인합니다. 각 본문은 최대 1MiB, JSON 깊이는 최대 64입니다. getter, 클래스 인스턴스, 희소 배열, 안전 범위를 벗어난 정수, 유한하지 않은 수가 없는 일반 JSON 객체를 전달하세요. Bearer 토큰은 서버에만 보관합니다. 민감한 트래픽에는 HTTP 디버깅과 페이로드 기록을 꺼 두세요.
