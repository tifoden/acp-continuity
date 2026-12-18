// Project observations. No account identifiers or live actions.
export const cases = {
  en: {
    label: "Field notes",
    heading: "Across services, in one conversation.",
    intro:
      "Router integrations tested by the project. Account details and identifiers are omitted.",
    fields: ["Request", "Route", "Approval", "Return"],
    records: [
      {
        title: "Parallel research",
        path: "Two parallel lookups",
        steps: [
          "Check a public repository and a recent social post. Give me one briefing.",
          "The home agent selected two connected agents by capability and requested both lookups in parallel.",
          "Public information only. Each agent received its own query.",
          "The home agent combined the repository details and the linked post in the original conversation.",
        ],
      },
      {
        title: "Private repository",
        path: "Private lookup",
        steps: [
          "Check the default branch and fork status of a private repository.",
          "The agent used a linked account to read repository metadata.",
          "One repository. Two metadata fields. No source code.",
          "The branch name and fork status returned to the original chat.",
        ],
      },
      {
        title: "Hotel reservation",
        path: "Reservation sandbox",
        steps: [
          "Book two nights, March 12–14, 2027.",
          "The router matched the dates to a booking service without a provider name.",
          "One test reservation for 275 units. The sandbox specifies no currency.",
          "The confirmation returned to the original chat.",
        ],
      },
      {
        title: "Payment",
        path: "Payment sandbox",
        steps: [
          "Pay 7.35 PLN for one test item.",
          "The router selected a payment service and prepared the transaction.",
          "The user approved the exact amount once. No funds moved.",
          "The payment status and receipt returned to the original chat.",
        ],
      },
    ],
    more: "Explore the implementation",
    home: "Home agent",
    services: "Connected services",
  },
  ko: {
    label: "연동 기록",
    heading: "한 대화에서 여러 서비스로.",
    intro:
      "프로젝트에서 직접 검증한 라우터 연동 사례입니다. 계정 정보와 식별자는 제외했습니다.",
    fields: ["요청", "경로", "승인", "결과"],
    records: [
      {
        title: "병렬 조사",
        path: "동시 조회 2건",
        steps: [
          "공개 저장소 정보와 최근 소셜 게시물을 확인해 한 문단으로 정리해 줘.",
          "주 에이전트가 연결된 두 에이전트의 기능을 확인하고 두 조회를 동시에 요청했습니다.",
          "공개 정보만 조회했습니다. 각 에이전트에는 담당한 질문만 전달했습니다.",
          "주 에이전트가 저장소 정보와 게시물 원문 링크를 하나의 답변으로 정리해 원래 대화에 돌려줬습니다.",
        ],
      },
      {
        title: "비공개 저장소",
        path: "비공개 조회",
        steps: [
          "비공개 저장소의 기본 브랜치와 포크 여부를 확인해 줘.",
          "연결된 계정으로 저장소 메타데이터를 조회했습니다.",
          "저장소 한 곳의 메타데이터 두 항목만 승인했습니다. 소스 코드는 제외했습니다.",
          "원래 대화로 브랜치 이름과 포크 여부가 돌아왔습니다.",
        ],
      },
      {
        title: "숙박 예약",
        path: "예약 샌드박스",
        steps: [
          "2027년 3월 12일부터 14일까지 이틀 예약해 줘.",
          "서비스를 지정하지 않아도 날짜에 맞춰 예약 서비스를 선택했습니다.",
          "모의 예약 한 건을 275로 승인했습니다. 서버에 통화 단위는 없습니다.",
          "원래 대화에 예약 확인이 도착했습니다.",
        ],
      },
      {
        title: "결제",
        path: "결제 샌드박스",
        steps: [
          "테스트 상품 한 개를 7.35 PLN에 결제해 줘.",
          "라우터가 결제 서비스를 선택하고 거래를 준비했습니다.",
          "해당 금액으로 한 번 승인했습니다. 실제 청구는 없습니다.",
          "원래 대화에서 결제 완료 상태와 영수증을 받았습니다.",
        ],
      },
    ],
    more: "구현 살펴보기",
    home: "주 에이전트",
    services: "연결된 서비스",
  },
  ja: {
    label: "連携記録",
    heading: "ひとつの会話から複数のサービスへ。",
    intro:
      "プロジェクトで検証したルーターの連携事例です。アカウント情報と識別子は省略しました。",
    fields: ["依頼", "経路", "承認", "結果"],
    records: [
      {
        title: "並行調査",
        path: "2件の同時照会",
        steps: [
          "公開リポジトリと最近の投稿を調べ、ひとつにまとめて。",
          "機能に応じて接続先を2つ選び、同時に調査を依頼しました。",
          "公開情報のみ。各エージェントには担当する質問だけを送信しました。",
          "リポジトリの情報と投稿へのリンクをまとめて元の会話に返しました。",
        ],
      },
      {
        title: "非公開リポジトリ",
        path: "非公開情報の照会",
        steps: [
          "既定のブランチとフォークの有無を調べて。",
          "接続済みのアカウントでメタデータを照会しました。",
          "リポジトリ1件のメタデータ2項目だけを承認。コードは対象外です。",
          "ブランチ名とフォークの有無が元の会話に届きました。",
        ],
      },
      {
        title: "宿泊予約",
        path: "予約サンドボックス",
        steps: [
          "2027年3月12日から14日まで2泊予約して。",
          "サービスの指定なしで日付に合う予約先を選択しました。",
          "通貨指定のないテスト料金275で1件を承認。",
          "元の会話に確認が届きました。",
        ],
      },
      {
        title: "決済",
        path: "決済サンドボックス",
        steps: [
          "テスト商品1点に7.35 PLNを支払って。",
          "決済サービスを選択し、支払いを準備しました。",
          "指定額を1回承認。実際の請求はありません。",
          "元の会話に決済完了と領収書が届きました。",
        ],
      },
    ],
    more: "実装を見る",
    home: "ホームエージェント",
    services: "接続先",
  },
  "zh-Hans": {
    label: "联通记录",
    heading: "一段对话，多个服务。",
    intro: "项目验证的路由器集成案例，已省略账户信息和标识符。",
    fields: ["请求", "路由", "授权", "返回"],
    records: [
      {
        title: "并行调研",
        path: "两项并行查询",
        steps: [
          "查询公开仓库和最近的社交动态，整理成一份简报。",
          "主智能体根据能力选择了两个已连接的智能体，同时发起查询。",
          "仅查询公开信息。每个智能体只收到自己负责的问题。",
          "主智能体将仓库信息和原帖链接汇总后发回原对话。",
        ],
      },
      {
        title: "私有仓库",
        path: "私有仓库查询",
        steps: [
          "查询默认分支和是否为派生仓库。",
          "通过已连接的账户查询仓库元数据。",
          "仅授权一个仓库的两个元数据字段，不含代码。",
          "原对话收到了分支名称和派生状态。",
        ],
      },
      {
        title: "酒店预订",
        path: "预订沙盒",
        steps: [
          "预订 2027 年 3 月 12 日至 14 日的两晚住宿。",
          "未指定服务商，路由器按日期选择预订服务。",
          "批准一笔价格为 275 的模拟预订，服务未指定货币。",
          "确认信息返回原对话。",
        ],
      },
      {
        title: "付款",
        path: "支付沙盒",
        steps: [
          "为一件测试商品支付 7.35 PLN。",
          "路由器选择支付服务并准备交易。",
          "仅批准该金额一次，没有实际扣款。",
          "支付状态和收据返回原对话。",
        ],
      },
    ],
    more: "查看实现",
    home: "主智能体",
    services: "关联服务",
  },
};
