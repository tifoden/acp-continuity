# ACP Continuity 0.1 相互運用性キット

新規実装は[最小構成](baseline.md)から始めます。呼び出し側を[ホームエージェントのテストハーネス](home-tests.md)で確認し、`make matrix` で 2 言語間の通信テストを実行します。

どちらの役割も[プロトコル](specification.md)に従って実装してください。このキットでネットワークを通る内容を確認できます。ほかの言語で実装されたプロバイダーも、ACP SDK をインストールせずに同じ検査を実行できます。

| ファイル | 用途 |
| --- | --- |
| [openapi.json](../../../../spec/openapi.json) | 公開情報の探索と認証付きダイレクトメッセージのための OpenAPI 3.1.1 契約 |
| [profile.schema.json](../../../../spec/profile.schema.json) | HTTP 本文全体と各操作を定義する JSON Schema 2020-12 |
| [fixtures/](../../../../spec/fixtures/) | 7 件の完全な本文例と、ほかの環境に移植できる 42 件の拒否ケース |
| [conformance.py](../../../../spec/conformance.py) | 独立したフィクスチャ検証器と HTTP 検査ツール。必要に応じてリファレンスプロバイダーも起動可能 |

すべてのコマンドをリポジトリのルートから実行します。検査ツールには Python 3.11 以降と `jsonschema` があれば十分です。例ではテストの依存関係を隔離するために `uv` を使います。

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B spec/conformance.py --reference
uv run --no-project --python 3.13 --with openapi-spec-validator==0.8.5 openapi-spec-validator spec/openapi.json
```

最初のコマンドはフィクスチャを検証し、2 つのアカウントを持つ使い捨てのループバックサーバーを起動し、HTTP 経由でテストして停止します。ローカルフィクスチャだけを検証するには `--reference` を省略します。

```text
PASS  7 golden bodies and 42 negative vectors
PASS  15 HTTP exchanges, account isolation checked
```

`--reference` または `--origin` と一緒に `--check-charset` を指定すると、UTF-8 の本文に別の文字コードを宣言した提案を 1 件追加します。この任意の検査では HTTP 415 を期待します。すべての実行で応答のメディア型全体を検証します。[時間制限](../../../../spec/ROUTING.md)、[操作の復旧](../../../../spec/OPERATIONS.md)、[スキル契約の例](../../../../examples/contracts/)も参照してください。

新規に実装する場合は、[仕様のみを収めた ZIP ファイル](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip)と [SHA-256 チェックサム](https://tifoden.github.io/acp-continuity/wire/acp-spec-0.1.zip.sha256)をダウンロードしてください。ZIP ファイルには通信規則、OpenAPI 文書、スキーマ、7 件の本文例、ローカルテスト用の契約が含まれます。実装者には展開した資料だけを共有してください。実行可能なテストを渡す前に、実装者のソースコードの版を固定します。ローカルで同じパッケージを作成するには `python3 -B spec/bundle.py` を実行します。

## 別のプロバイダーをテストする

**テスト専用の環境を使用してください。** 検査ツールは形式が不正なメッセージを送信し、読み取り専用のオファーを意図的に 2 回使おうとします。コネクターへのアクセス、副作用、課金、データ保持のない使い捨てスキルを用意してください。

| 設定 | フィクスチャで必要な値 |
| --- | --- |
| 公開するスキル | `org.example.lookup.v1` |
| ロケールと処理の影響 | `en` と `read` |
| 見積もり | 料金 0 マイクロ米ドル、保持期間 0 秒、見積もり 100 ミリ秒、`requiredContext` は空 |
| ハンドラー | 文字列の問い合わせに対して Unicode を維持し、`{"value": input.query}` を返す |
| 利用不可のスキル | `org.example.unavailable.v1` を理由 `skill` で辞退する |
| 実現不能な見積もり | `maxEtaMs = 0` を理由 `latency` で辞退する |

利用環境のシークレットマネージャーを通じて `ACP_TEST_TOKEN` を設定します。アカウント分離の検証には、同じプロバイダーの**別の**アカウント用に `ACP_TEST_OTHER_TOKEN` も設定します。どちらのアカウントにも、このフィクスチャへのアクセスだけを許可します。2 つ目のトークンがなければ、検査ツールは分離の検証を省略したことを明示します。

```sh
uv run --no-project --python 3.13 --with jsonschema==4.25.1 python -B spec/conformance.py --origin https://provider.example
```

例示用に予約されたオリジンを、テスト用のオリジンに置き換えます。パスや末尾のスラッシュは付けません。HTTP は `--allow-loopback` を指定し、ホストに `127.0.0.1` または `[::1]` を直接記述した場合にだけ許可されます。検査ツールは直接接続を使用し、ソケットのタイムアウトを 5 秒に設定します。カードやリダイレクトで渡された URL はたどりません。認証情報は認証付き POST リクエストでのみ送信し、実際の本文や認証情報は表示しません。

実通信で検証するのは、固定したオリジンでの探索、認証の欠落、非互換バージョン、拡張の欠落、早すぎる入力送信、パートの混在、不正な整数型、スキルや処理時間を理由とする辞退、余分なコンテキスト、別アカウントによるオファーの使用、成功、新しいメッセージ ID によるリプレイです。[フィクスチャ契約](../../../../spec/contracts/fixtures.md)に正確な HTTP エラーコードを定めています。検査ツールは実行ごとにクエリを変え、クエリ全体がそのまま返されること、応答 ID、オファーの有効期間と条件を検証します。失敗時の終了コードは非ゼロです。合格が示すのはこのドラフトの読み取り専用フィクスチャでの結果です。書き込み承認、並行実行、実際のコネクターへのアクセス、データの取り扱いの保証は別途テストしてください。

## バリデーターを実装する

相対参照を解決できるように、OpenAPI 文書、スキーマ、フィクスチャのパスの位置関係を保ちます。通信の方向が分かっている場合は、対応する定義で直接検証します。

| 本文 | このディレクトリからの相対参照 |
| --- | --- |
| GET 成功 | `profile.schema.json#/$defs/Card` |
| POST リクエスト | `profile.schema.json#/$defs/Request` |
| POST 成功 | `profile.schema.json#/$defs/Reply` |
| エラー | `profile.schema.json#/$defs/Error` |

スキーマのルートは、任意の本文を検査するツール向けにこれらの型のいずれかを受け入れます。各操作は `$defs/Propose`、`$defs/Offer`、`$defs/Decline`、`$defs/Accept`、`$defs/Result` にあり、`/message/parts/0/data` のオブジェクトを検証します。解析時にバイト数の上限を適用し、重複キーを拒否します。オリジン、メッセージの対応、認可、予算、オファーの有効期間はコードで検証してください。JSON Schema は `1.0` のように数学的に整数である小数を整数として扱います。移植性のため、プロトコル上の整数フィールドは整数リテラルで出力します。

## テストベクトルを移植する

[カード](../../../../spec/fixtures/card.json)にはオリジン `https://provider.example` を使用し、Unix 時刻を `1700000000` に固定します。正常な経路は [propose](../../../../spec/fixtures/propose.json) → [offer](../../../../spec/fixtures/offer.json) → [accept](../../../../spec/fixtures/accept.json) → [result](../../../../spec/fixtures/result.json) です。この提案に対するもう 1 つの応答は[decline](../../../../spec/fixtures/decline.json)です。[Error](../../../../spec/fixtures/error.json)は独立した HTTP 400 の本文です。過去のタイムスタンプと固定 ID は意図的なものです。ネットワークテストでは、新しい ID と現在有効なオファーを生成します。

[negative.json](../../../../spec/fixtures/negative.json)の各エントリーについて、正常な参照用本文すべての新しいコピーから始めます。指定された `fixture` の名前に `.json` を付けてファイルを特定し、JSON Pointer である `pointer` が指すメンバーに `value` を設定します。親要素はすべてすでに存在します。`shape` ケースでは方向別のスキーマ検証が失敗する必要があります。`binding` ケースではスキーマ検証に合格したうえで、ほかのメッセージ、既知のオリジン、固定時刻のいずれかとの照合に失敗する必要があります。

この契約は[A2A 1.0 ダイレクトメッセージ](https://a2a-protocol.org/latest/specification/)、[JSON Schema 2020-12](https://json-schema.org/draft/2020-12)、[OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html)を使用します。
