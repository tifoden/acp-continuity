# 홈 에이전트 테스트하기

[홈 에이전트 테스트 도구](../../../../spec/home/check.py)는 HTTP로 클라이언트를 관찰합니다. 각 시나리오에서 격리된 루프백 엔드포인트와 클라이언트 프로세스 하나를 시작하고 요청과 클라이언트의 결정을 모두 확인합니다. 서버는 Python 표준 라이브러리와 [공개 카드 픽스처](../../../../spec/fixtures/card.json)만 사용하고 ACP SDK를 가져오지 않습니다. 상대 역할은 [제공자 테스트 도구](provider-tests.md)로 검사합니다.

## 레퍼런스 클라이언트 실행하기

저장소 루트에서 Python 3.11 이상을 사용하세요. TypeScript의 경우 Node.js 22 이상을 사용하고 먼저 `sdk/typescript`에서 `npm ci`와 `npm run build`로 [클라이언트](typescript-sdk.md)를 빌드하세요.

```sh
python3 -B spec/home/check.py
python3 -B spec/home/check.py --driver typescript
python3 -B spec/home/check.py --json > home-report.json
```

레퍼런스 실행이 성공하면 마지막에 `144/144 assertions across 10 home scenarios`가 표시됩니다. 클라이언트가 승인 누락을 알아차리기 전에 협상하면 검사 수가 달라질 수 있습니다. 종료 코드 0은 모두 통과했음을, 1은 하나 이상 실패했음을 의미합니다. `driver` 검사 실패는 보통 하위 프로세스 시간 초과, 실행 불가, 오류 종료 또는 잘못된 표준 출력 때문입니다. 먼저 빌드를 확인하세요.

JSON 보고서에는 `suite`, 통신 버전 `version`, `driver`, 통과 및 실패 건수인 `passed`와 `failed`, `assertions` 배열이 있습니다. 각 항목에는 고정된 사례 이름과 검증 항목 이름, 불리언 결과가 있습니다. 예를 들면 `{"case":"lost-reply","assertion":"one-accept","passed":true}`입니다. 보고서에서 원본 트래픽, 하위 프로세스 출력, 승인 내용, 인증 정보는 제외합니다.

## 검사 항목

| 사례 | 예상 동작 |
| --- | --- |
| `discovery` | 호환되지 않는 확장 버전, 알 수 없는 필수 확장, 다른 스킬 버전, 대체 URL, 리디렉션, 중복 스킬, 로컬에서 금지된 스킬을 건너뜁니다. 알 수 없는 선택적 확장은 무시합니다. |
| `decline` | 사용 중이라는 응답을 받은 뒤에도 계속 진행해 유효한 제안 하나를 수락합니다. |
| `context-denied` | 작업 또는 제공자 정책에서 금지한 키나 존재하지 않는 키를 요구하는 제안을 거절합니다. |
| `invalid-offers` | 가격·보관 기간·지연 시간 한도 위반, 효과·로케일·스킬 변경, 유효하지 않은 만료 시각, 요청과 응답 불일치, 혼합 파트를 거부합니다. |
| `baseline-order` | 제안 여섯 건을 키 개수, 가격, 보관 기간, 예상 지연 시간, 설정 순서로 비교합니다. |
| `write-no-approval` | 승인 수단이 없으면 수락 메시지를 보내지 않습니다. |
| `write-denied` | 정확한 제안, 목적지, 입력과 컨텍스트를 표시하고 거절하면 중단합니다. |
| `write-approved` | 검토한 데이터 그대로 한 번만 수락합니다. |
| `lost-reply` | 수락 이후 연결이 끊기면 중단하고 결과 확인에 필요한 ID를 보존합니다. |
| `mismatched-result` | 제안 ID가 잘못되면 결과를 불확실한 상태로 처리하고 대체 제공자에게 보내지 않습니다. |

추가 검사는 익명 탐색, 정확한 목적지, 오리진별 인증 정보, 헤더, 메시지 ID, 선언한 조건, 개인정보 검사용 가상 표식, 승인 화면 및 최소 공개를 다룹니다. 테스트 도구는 선택된 엔드포인트가 생성한 예측할 수 없는 결과로 각 성공 여부를 확인합니다. 비용, 식별자, 효과는 모두 모의 데이터입니다. 쓰기도 실제 리소스를 생성하지 않습니다.

## 외부 클라이언트 연결하기

원하는 언어로 간단한 로컬 어댑터를 작성하세요. [Python 어댑터](../../../../spec/home/python_driver.py) 또는 [TypeScript SDK용 Node.js 어댑터](../../../../spec/home/typescript_driver.mjs)를 참고하세요. `--` 뒤에 실행할 프로그램을 직접 지정합니다. 테스트 도구는 셸을 호출하지 않습니다.

```sh
python3 -B spec/home/check.py --json -- node ./my-home.mjs
```

프로세스마다 표준 입력을 EOF까지 읽어 UTF-8 JSON 객체 하나를 받습니다. 위임을 한 번 실행하고 표준 출력에 UTF-8 JSON 객체 하나를 기록합니다. 정상적인 거절이나 결과가 불확실한 경우에도 성공 상태로 종료합니다. 시간 제한은 프로세스당 8초입니다. 표준 출력에는 로그를 쓰지 마세요.

| 입력 필드 | 어댑터 동작 |
| --- | --- |
| `version` | 문자열 `0.1`을 기대합니다. |
| `peers` | `origin`, `token`, `skills`, `contextKeys`가 담긴 객체의 순서 있는 배열입니다. 두 목록은 모두 허용 목록입니다. 빈 목록은 아무것도 허용하지 않습니다. 이 테스트에서만 HTTP 루프백 주소의 직접 지정을 허용하세요. |
| `skill`, `input`, `memory` | 버전을 포함한 정확한 스킬 ID, 가상 입력 객체 및 별도의 비공개 메모리 객체를 그대로 전달합니다. |
| `policy` | `locale`, `effect`, `maxPriceMicros`, `maxRetentionSeconds`, `maxEtaMs`, 작업별 허용 목록 `allowedContext`를 사용합니다. 작업과 연결 대상의 제한을 모두 적용합니다. |
| `approval` | `omit`이면 승인 콜백을 제공하지 않습니다. `allow` 또는 `deny`이면 승인 화면에 표시한 내용을 매번 기록하고 해당 불리언 값을 반환합니다. |

다음 출력 필드만 정확히 반환하세요. `provider`에는 설정한 오리진을, `messageId`에는 **수락 요청** ID를 사용합니다. `reviews`의 각 항목은 승인 시 표시된 내용 그대로이며 `provider`, `offer`(연산 페이로드 전체), `input`, `context`를 포함합니다. 콜백이 실행되지 않았으면 빈 배열을 반환합니다.

| `status` 값 | 추가 필드 |
| --- | --- |
| `ok` | `reviews`, `provider`, `offerId`, `messageId`, `output` |
| `uncertain` | `reviews`, `provider`, `offerId`, `messageId` |
| `no-route` 또는 `approval-required` | `reviews` |

## 검사 범위

이 테스트는 매번 새로 탐색하고 기본 순위를 적용해 [0.1 직접 메시지 프로필](specification.md)을 확인합니다. 비교할 때는 사용자 지정 순위, 캐싱, 제공자 선호 설정을 끄세요. HTTP 픽스처는 Content-Length, 가상 데이터 및 루프백 주소를 사용합니다. 테스트 도구는 내부 메모리 보관, UI 무결성, 다른 프로세스에서의 실행, 무관한 호스트로 향하는 트래픽, 운영 환경 TLS를 검증할 수 없습니다. 지정한 프로그램은 로컬 사용자 권한으로 실행됩니다. 격리된 테스트 환경에서 신뢰할 수 있는 어댑터를 사용하고 실제 계정 인증 정보는 제공하지 마세요. 픽스처의 승인 동작은 테스트 전용입니다.
