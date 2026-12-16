# Node.js에서 스킬 제공하고 호출하기

읽기 전용 도서 목록을 만들고 사용자가 선호하는 지점에서 책을 빌릴 수 있는지 물어보겠습니다. 제공자와 홈 에이전트는 하나의 Node.js 프로세스에서 실행되며 HTTP로 통신합니다. 예제는 JavaScript 모듈과 컴파일된 TypeScript SDK를 사용합니다.

## SDK 빌드하기

Node.js 22 이상과 npm이 필요합니다. 이미 저장소를 복제했다면 저장소 루트에서 시작하고 처음 두 명령은 건너뛰세요.

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
cd sdk/typescript
npm ci
npm run build
```

`sdk/typescript` 디렉터리에서 계속 진행하세요. 빌드하면 `dist/index.js`가 생성됩니다. 패키지를 게시하거나 컴파일러를 전역 설치하지 않아도 바로 가져와 쓸 수 있습니다.

## 서비스와 클라이언트 정의하기

다음 코드를 `sdk/typescript`에 `catalog.mjs`로 저장하세요. 예제 계약 `org.example.library.stock.v1`은 도서 목록 ID를 입력으로 받고 지점 정보를 요구하며 불리언 값을 반환합니다. 예제는 양측에서 계약 준수 여부를 확인합니다.

```javascript
import { randomBytes } from "node:crypto";
import { Provider, Router, serve } from "./dist/index.js";

const id = "org.example.library.stock.v1";
const token = randomBytes(32).toString("hex");
const stock = new Map([["Juniper", ["A17"]], ["Willow", []]]);
const valid = out => Object.keys(out).length === 1 &&
  typeof out.available === "boolean";

const library = new Provider({
  name: "Library catalog",
  credentials: [{ token, principal: "reader", skills: [id] }],
  skills: [{
    id,
    description: "Check a title at one branch",
    requiredContext: ["branch"],
    validateInput: (data, ctx) => Object.keys(data).length === 1 &&
      data.bookId === "A17" && stock.has(ctx.branch),
    handler: (data, ctx) => ({
      available: stock.get(ctx.branch).includes(data.bookId)
    }),
    validateOutput: valid
  }]
});

const server = await serve(library);
try {
  const peer = { origin: server.origin, token, skills: [id], contextKeys: ["branch"] };
  const home = new Router([peer], { allowLoopback: true });
  const memory = { branch: "Juniper", readingList: ["A17", "B16"] };
  const result = await home.delegate(id, { bookId: "A17" }, {
    memory,
    policy: { allowedContext: ["branch"] }
  });
  if (!valid(result.output)) throw new Error("Invalid stock result");
  console.log(memory.branch, result.output.available ? "in stock" : "unavailable");
} finally {
  await server.close();
}
```

## 검색 실행하기

```sh
node catalog.mjs
```

```text
Juniper in stock
```

`memory.branch`를 `"Willow"`로 설정하고 다시 실행해 보세요. 같은 스킬이 이번에는 `Willow unavailable`을 반환합니다. 핸들러에는 도서 목록 ID와 선택한 지점만 전달됩니다. 독서 목록은 홈 에이전트에 남습니다.

## 적용되는 권한 이해하기

제공자의 인증 정보는 스킬 하나에 대한 접근 권한을 부여합니다. 홈 에이전트에서는 `contextKeys`가 이 제공자에게 공개할 범위를, `allowedContext`가 이번 작업에서 공개할 범위를 제한합니다. 양쪽 모두 지점 정보를 허용해야 합니다. 어느 한 목록이라도 `[]`로 설정하면 라우터는 `no-route` 코드와 함께 제안을 거절합니다.

Node.js 제공자는 읽기를 지원합니다. 쓰기가 가능한 제공자를 호출하는 애플리케이션은 로컬에서 승인을 받아야 합니다. 수락 단계에서 `uncertain` 코드와 함께 실패하면 제공자와 메시지 식별자를 보존하고, 다음 작업을 수행하기 전에 결과를 확인하세요.

패키지 설치, 배포, 오류 처리에 관한 내용은 [TypeScript SDK 레퍼런스](https://github.com/tifoden/acp-continuity/blob/main/sdk/typescript/README.md)를 참고하세요.
