# 任意の拡張仕様

ホームは条件を比較し、選んだ相手だけに入力を渡し、署名済みの結果を元の会話で受け取れます。ACP Router なしで HTTPS を使用でき、既存の 0.1 メッセージも維持されます。

## 5つの仕様

- **Negotiation** — 共有前に料金、保持期間、応答時間を比較します。
- **Delegation Policy** — アカウントと提案を限定し、期限付きの許可に署名します。
- **Execution Receipt** — 署名された結果を承認済みの依頼と照合します。
- **Delivery** — 許可 ID で復旧し、保存後に受信を確認します。
- **Workflow** — 独立した処理を並行実行し、結果の引き渡しを個別に許可します。

## 独自に実装する

公開仕様を使ってどちらの側も実装できます。ローカルテストでは模擬データを使い、Node のホームと Python の提供者2つを接続します。

[英語仕様](https://github.com/tifoden/acp-continuity/blob/main/spec/extensions/README.md) · [相互運用テスト](https://github.com/tifoden/acp-continuity/blob/main/experiments/extensions/README.md)
