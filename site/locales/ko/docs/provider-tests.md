# ACP Continuity 0.1 상호운용성 키트

새로 구현할 때는 [최소 구현](baseline.md)부터 시작하세요. [홈 에이전트 테스트 도구](home-tests.md)로 호출 측을 검사하고 `make matrix`를 실행해 두 언어 간 메시지 교환을 테스트하세요.

어느 쪽이든 [프로토콜](specification.md)에 따라 구현하세요. 네트워크를 통해 무엇이 전달되는지는 이 키트로 확인합니다. 다른 언어로 작성한 제공자도 ACP SDK를 설치하지 않고 동일한 검사를 실행할 수 있습니다.

| 파일 | 용도 |
| --- | --- |
| [openapi.json](../../../../spec/openapi.json) | 공개 탐색 및 인증된 직접 메시지를 위한 OpenAPI 3.1.1 계약 |
| [profile.schema.json](../../../../spec/profile.schema.json) | HTTP 본문 전체와 개별 연산을 위한 JSON Schema 2020-12 |
| [fixtures/](../../../../spec/fixtures/) | 완전한 예제 본문 7개와 다른 환경으로 옮겨 쓸 수 있는 거부 사례 42개 |
| [conformance.py](../../../../spec/conformance.py) | 독립 픽스처 검증기와 HTTP 검사 도구 및 선택적으로 사용하는 레퍼런스 제공자 실행기 |

모든 명령은 저장소 루트에서 실행하세요. 검사 도구에는 Python 3.11 이상과 `jsonschema`만 있으면 됩니다. 예제는 테스트 의존성을 격리하기 위해 `uv`를 사용합니다.

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B spec/conformance.py --reference
uv run --no-project --python 3.13 --with openapi-spec-validator==0.8.5 openapi-spec-validator spec/openapi.json
```

첫 번째 명령은 픽스처를 검증하고 두 계정이 있는 일회용 루프백 서버를 시작해 HTTP로 테스트한 뒤 종료합니다. 로컬 픽스처만 검증하려면 `--reference`를 생략하세요.

```text
PASS  7 golden bodies and 42 negative vectors
PASS  15 HTTP exchanges, account isolation checked
```

`--reference` 또는 `--origin`과 함께 `--check-charset`을 지정하면 UTF-8 본문에 다른 문자셋을 선언한 제안 한 건을 추가합니다. 선택 검사에서는 HTTP 415를 기대합니다. 모든 실행에서 응답의 미디어 유형 전체를 검사합니다. [시간 제한 설정](../../../../spec/ROUTING.md), [작업 상태 복구](../../../../spec/OPERATIONS.md), [스킬 계약 예제](../../../../examples/contracts/)도 참고하세요.

새로 구현할 때는 [사양만 담은 ZIP 파일](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip)과 [SHA-256 체크섬](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip.sha256)을 다운로드하세요. ZIP 파일에는 통신 규칙, OpenAPI 문서, 스키마, 예제 본문 일곱 개, 로컬 테스트 계약이 포함됩니다. 구현자에게는 압축을 푼 자료만 공유하세요. 실행 가능한 테스트를 전달하기 전에 구현자의 소스 코드 버전을 고정하세요. 로컬에서 같은 패키지를 만들려면 `python3 -B spec/bundle.py`를 실행하세요.

## 다른 제공자 테스트하기

**테스트 전용 환경을 사용하세요.** 검사 도구는 형식이 잘못된 메시지를 보내고 같은 읽기 전용 제안을 일부러 두 번 사용해 봅니다. 커넥터 접근 권한, 부수 효과, 요금, 데이터 보관이 없는 일회용 스킬을 준비하세요.

| 설정 | 필수 픽스처 값 |
| --- | --- |
| 공개 스킬 | `org.example.lookup.v1` |
| 로케일과 효과 | `en`과 `read` |
| 견적 | 가격 0마이크로달러, 보관 기간 0초, 예상 시간 100밀리초, 빈 `requiredContext` |
| 핸들러 | 문자열 질의의 유니코드를 보존해 `{"value": input.query}` 반환 |
| 사용할 수 없는 스킬 | `org.example.unavailable.v1`을 사유 `skill`로 거절 |
| 불가능한 예상 시간 | `maxEtaMs = 0`을 사유 `latency`로 거절 |

환경의 비밀 정보 관리자를 통해 `ACP_TEST_TOKEN`을 제공하세요. 계정 격리 검사에는 같은 제공자의 **다른 계정**에 해당하는 `ACP_TEST_OTHER_TOKEN`도 제공하세요. 두 계정 모두 이 픽스처에만 접근하도록 권한을 부여하세요. 두 번째 토큰이 없으면 검사 도구는 격리 검사를 건너뛰었다고 명시적으로 보고합니다.

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B spec/conformance.py --origin https://provider.example
```

예약된 예시 오리진을 테스트 오리진으로 바꾸세요. 경로나 끝 슬래시는 넣지 마세요. HTTP는 `--allow-loopback`을 지정하고 호스트에 `127.0.0.1` 또는 `[::1]`을 직접 입력한 경우에만 허용합니다. 검사 도구는 직접 연결하며 소켓 시간 제한은 5초입니다. 카드나 리디렉션이 제시한 URL을 따르지 않습니다. 인증이 필요한 POST 요청에만 인증 정보를 전송하며 실제 본문이나 인증 정보는 출력하지 않습니다.

실시간 검사는 고정 오리진 탐색, 인증 누락, 호환되지 않는 버전, 확장 누락, 조기 입력 전송, 혼합 파트, 잘못된 정수 타입, 스킬 및 지연 시간에 따른 거절, 추가 컨텍스트, 다른 계정에서의 제안 사용, 성공 및 새 메시지 ID를 사용한 재전송을 다룹니다. [픽스처 계약](../../../../spec/contracts/fixtures.md)에 정확한 HTTP 오류 코드가 명시되어 있습니다. 검사 도구는 실행할 때마다 쿼리를 바꾸고 쿼리 전체가 그대로 반환되는지 확인한 뒤 응답 ID, 제안의 유효 기간과 조건을 검증합니다. 실패하면 0이 아닌 종료 코드를 반환합니다. 통과 판정은 이 초안의 읽기 전용 픽스처에 한정됩니다. 쓰기 승인, 동시 실행, 실제 커넥터 접근 및 데이터 처리 보장은 별도로 테스트하세요.

## 검증기 구현하기

상대 참조가 동작하도록 OpenAPI 문서, 스키마, 픽스처의 디렉터리 관계를 유지하세요. 통신 방향을 안다면 해당 정의를 직접 검증하세요.

| 본문 | 이 디렉터리 기준 상대 참조 |
| --- | --- |
| GET 성공 | `profile.schema.json#/$defs/Card` |
| POST 요청 | `profile.schema.json#/$defs/Request` |
| POST 성공 | `profile.schema.json#/$defs/Reply` |
| 오류 | `profile.schema.json#/$defs/Error` |

임의의 본문을 검사하는 도구를 위해 스키마 루트는 여러 형식을 합친 유니언을 허용합니다. 개별 연산은 `$defs/Propose`, `$defs/Offer`, `$defs/Decline`, `$defs/Accept`, `$defs/Result`에 정의되어 있습니다. 각 정의는 `/message/parts/0/data`의 객체를 검증합니다. 파싱할 때 바이트 한도와 중복 키 거부를 적용하세요. 오리진, 메시지 간 대응 관계, 권한, 예산, 제안 수명은 코드에서 검증하세요. JSON Schema는 `1.0`처럼 수학적으로 정수인 소수를 정수로 처리합니다. 이식성을 위해 정수 값을 갖는 프로토콜 필드는 정수 리터럴로 출력하세요.

## 테스트 벡터 이식하기

[카드](../../../../spec/fixtures/card.json)의 오리진을 `https://provider.example`로 설정하고 유닉스 시각을 `1700000000`으로 고정합니다. 유효한 경로는 [propose](../../../../spec/fixtures/propose.json) → [offer](../../../../spec/fixtures/offer.json) → [accept](../../../../spec/fixtures/accept.json) → [result](../../../../spec/fixtures/result.json)입니다. 해당 조건 요청에는 [decline](../../../../spec/fixtures/decline.json)으로도 응답할 수 있습니다. [오류](../../../../spec/fixtures/error.json)는 별도의 HTTP 400 본문입니다. 과거 타임스탬프와 ID는 의도적으로 사용했습니다. 네트워크 테스트에는 새 ID와 현재 유효한 제안을 생성하세요.

[negative.json](../../../../spec/fixtures/negative.json)의 항목마다 모든 기준 본문을 새로 복사해 시작합니다. `fixture`에 지정된 이름에 `.json`을 붙여 파일을 찾고 JSON Pointer인 `pointer` 위치의 멤버를 `value`로 설정합니다. 상위 요소는 모두 이미 존재합니다. `shape` 사례는 방향별 스키마 검증에 실패해야 합니다. `binding` 사례는 스키마 검증을 통과한 뒤 다른 메시지, 알려진 오리진 또는 고정 시각과 대조할 때 실패해야 합니다.

이 계약은 [A2A 1.0 직접 메시지](https://a2a-protocol.org/latest/specification/), [JSON Schema 2020-12](https://json-schema.org/draft/2020-12), [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html)을 사용합니다.
