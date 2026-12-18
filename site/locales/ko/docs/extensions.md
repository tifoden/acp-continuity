# 선택 확장 규격

주 에이전트는 두 제안을 비교해 한 곳에만 입력을 보내고 서명된 결과를 원래 대화에서 받을 수 있습니다. ACP Router 없이 HTTPS로 연결합니다. 기존 0.1 사용자는 같은 메시지를 계속 사용합니다.

## 다섯 가지 규격

- **Negotiation** — 입력을 공유하기 전에 가격, 보관 기간, 응답 시간을 비교합니다.
- **Delegation Policy** — 하나의 계정과 제안에 한해 유효한 승인 내용과 기한을 서명합니다.
- **Execution Receipt** — 서명된 결과가 승인된 요청과 일치하는지 검증합니다.
- **Delivery** — 승인 ID로 결과를 복구하고 로컬 저장을 마친 뒤 수신을 확인합니다.
- **Workflow** — 독립 작업을 병렬로 실행하고 결과 전달은 건별로 허용합니다.

## 독립 구현 시작하기

공개 명세 묶음으로 양쪽을 각각 구현할 수 있습니다. 로컬 검사는 가상 데이터를 사용해 Node 홈과 Python 제공자 두 곳을 연결합니다.

[영문 명세](https://github.com/tifoden/acp-continuity/blob/main/spec/extensions/README.md) · [상호운용성 검증 도구](https://github.com/tifoden/acp-continuity/blob/main/experiments/extensions/README.md)

## 복구 정책 선택

보관 기간이 0초면 제공자는 결과를 한 번 전송하고 복구용 사본을 남기지 않습니다. 응답이 유실되면 결과를 확인하지 못할 수 있습니다. 60초를 선택하면 수신 확인 전까지 해당 시간 안에 결과를 다시 가져올 수 있습니다. 주 에이전트의 기록에는 별도 보관 정책이 적용됩니다.

## 서명된 서비스 연결

서명 경로는 제공자 키를 검증하고 서명이 없는 경로로 재시도하지 않습니다. 복합 JSON이나 기한이 있는 미디어 참조를 보낼 수 있으며 수신자는 사용 전에 권한 범위, 크기, 해시를 확인합니다.

[SDK 및 라우터 가이드](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/SIGNED.md) · [키 신뢰 및 첨부 파일 규격](https://github.com/tifoden/acp-continuity/blob/main/spec/extensions/bindings.md)
