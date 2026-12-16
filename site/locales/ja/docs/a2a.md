# 公式 A2A Python クライアントで ACP Continuity を試す

この任意の検証では、クライアントに[公式 A2A Python SDK](https://github.com/a2aproject/a2a-python)を、プロバイダーにローカルの ACP Continuity リファレンス実装を使います。クライアントは拡張メッセージを独自に組み立てます。クライアント側で ACP ルーターや通信ヘルパーを呼び出すことはありません。

リポジトリのルートから、隔離した環境で[a2a-sdk 1.4.1](https://pypi.org/project/a2a-sdk/1.4.1/)を使って実行します。

```sh
uv run --no-project --python 3.13 --with a2a-sdk==1.4.1 python -B integrations/a2a/check.py
```

期待される出力

```text
PASS  Official A2A client • HTTP+JSON 1.0 • card, decline, offer, result
```

[check.py](../../../../integrations/a2a/check.py)は使い捨てトークンを生成し、ループバックサービスを起動します。リダイレクトと環境変数によるプロキシを無効にし、実際の HTTP リクエストを 4 回送ります。

1. `A2ACardResolver` が認証情報なしで公開カードを探索します。テストはオリジン、プロトコルバージョン、必須拡張、Bearer 認証方式、公開されたスキルを確認します。
2. `ClientFactory` はストリーミングを無効にして HTTP+JSON バインディングを選択します。許容時間が 0 ミリ秒の提案に対しては、所要時間を理由とする辞退が返ります。
3. 2 回目の提案では 30 秒を許容し、地区だけを必要とする無料の読み取り専用オファーを受け取ります。どちらの提案にも質問や地区の値は含まれません。
4. クライアントが条件を確認し、サンプル入力を添えてオファーを受諾し、対応する結果 `Old Town Cedar Park` を検証します。

SDK は HTTP トランスポートと protobuf のシリアライズを担います。テストは `with_a2a_extensions` で拡張 URI を送信し、認可とメディアタイプには呼び出しごとのヘッダーを使います。各応答にはデータパートが 1 つ必要です。さらに HTTP フックで各 JSON 本文を `AgentCard`、`SendMessageRequest`、`SendMessageResponse` のいずれかの protobuf 型として厳密に解析します。整数の条件値が protobuf により `0.0` と表現されても、交渉を通じて保たれることを確認します。

## 対象範囲

この検証は A2A 1.0 上の[ダイレクトメッセージプロファイル](specification.md)を対象とします。既存の A2A アプリケーションでも、ACP Continuity の提案、開示、受諾のルールを実装する必要があります。フィクスチャはローカルで文字列処理を行います。外部のボットには接続せず、ストリーミング、タスク管理、ほかのバインディング、委任した書き込み、本番認証は検証しません。独立したプロバイダー検証については[相互運用性キット](provider-tests.md)を参照してください。
