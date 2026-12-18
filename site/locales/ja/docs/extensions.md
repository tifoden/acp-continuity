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

## 復旧方針の選択

保持期間が0秒の場合、提供者は復旧用のコピーを保存しません。応答が失われると結果は不明になる場合があります。60秒の場合は受信確認までの間、その期間内に結果を取得できます。ホームの記録には別の保存方針を適用します。

## 署名付きサービスの接続

提供者の鍵を検証し、署名のない経路に切り替えません。入れ子の JSON や有効期限付きのメディア参照を渡せます。受信側は権限、サイズ、ハッシュを確認します。

[SDK とルーターのガイド](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/SIGNED.md) · [鍵と添付ファイルの仕様](https://github.com/tifoden/acp-continuity/blob/main/spec/extensions/bindings.md)
