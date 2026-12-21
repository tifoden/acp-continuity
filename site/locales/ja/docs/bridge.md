# 既存のエージェントに ACP を追加する

既存の MCP ツールや A2A エージェントをサーバーの変更なしで接続します。読み取りまたは個別承認から始めます。対応サーバーは後で取得できる Task を返します。

## ACP Router

Node.js 22.13 以降で複数の読み取りツールを接続します。scan はサーバーを起動しません。init で選択したコマンドは利用者の権限で実行されるので、先に設定を確認してください。

```sh
npm install acp-continuity-router@0.5.0
npx acp-router scan
npx acp-router init
```

manage が表示するローカル専用リンクで読み取り権限を確認し、同じ機能を持つツールをまとめて上限を設定します。ポリシーの変更は次の呼び出しから適用されます。権限や履歴設定を変えた場合はホストを再起動してください。Router は ACP の最新の提案と利用者が確認した MCP の条件を比較します。上限を設定した項目が不明な候補は除外します。必要に応じて本文を保存せずに所要時間と評価を記録できます。

```sh
npx acp-router manage
```

信頼できるサーバーと読み取りツールを番号で選択します。保存後、表示された項目を MCP ホストに追加し再起動します。元の設定は保持します。ホストがツールを選ぶと Router が権限を確認し、呼び出しごとに一つの宛先へ送信します。書き込みには以下のブリッジを使います。

承認済みの接続を診断し、文書検索の選択理由を確認します。この任意の設定は公開サーバー4件に接続します。公開情報のみを入力してください。プレビューは条件を照会できますが、提案を承諾せずツールも実行しません。リポジトリのパスやパッケージ名の送信を制限するには manage で識別子フィルターを有効にしてください。

```sh
npx acp-router demo --skills --config public.json
npx acp-router doctor --config public.json
npx acp-router explain docs.lookup.v1 --config public.json
```

一時設定で公開情報の照会を3件並列実行します。結果は自分で共有するまでローカルに残ります。機密性の高い処理には承認済みの質問リストや、構造化入力とアクセス範囲を限定したメディア参照に対応する署名付きの専用 MCP 接続を利用できます。

```sh
npx --yes acp-continuity-router@0.5.0 pilot --public
```

impact で変更前後のポリシーをオフラインで比較できます。開発者向け設定には文書の取得とコード例の検索が含まれます。ポリシーのみの変更は次の呼び出しに反映されます。権限や履歴設定を変えた場合は再起動してください。署名付きの復元を有効にすると要求と結果がローカルに保存されます。

```sh
npx acp-router demo --developer --config dev.json
npx acp-router export-policy candidate.json --config dev.json
npx acp-router impact candidate.json --config dev.json
```

[npm パッケージ](https://www.npmjs.com/package/acp-continuity-router/v/0.5.0) · [Docker の設定](https://github.com/tifoden/acp-continuity/tree/main/integrations/router/local) · [測定結果](https://github.com/tifoden/acp-continuity/blob/main/integrations/router/local/RESULTS.md)

## インストール

npm CLI は Node.js 22.13 以降のみで動作します。Python や uv は不要です。PyPI CLI は Python 3.11 以降に対応します。接続先は既存の環境で実行します。

### Node.js

```sh
npm install acp-continuity-client@0.4.0-draft.2
npx acp-bridge --read-only --retention 0 --check pencils --mcp stock -- node node_modules/acp-continuity-client/cli/catalog.mjs
export PATH="$PWD/node_modules/.bin:$PATH"
```

Node の例では同梱のローカルサーバーを起動し、外部アカウントなしで `24 available` を確認できます。

### Python

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install 'acp-continuity[mcp]==0.4.0a1'
```

次の方式から一つ選びます。信頼できる隔離済みの読み取り専用サービスだけを使用してください。例は無料で保持期間はゼロです。`--retention` に実際の最大保持秒数、`--price` にマイクロ単位の価格を指定します。条件が不明なら中止してください。ブリッジは相手の宣言を強制できません。

A2A 専用ならインストール行から `[mcp]` を外します。コアに実行時依存関係はありません。既存サーバーとブリッジの環境を分けます。

## MCP stdio

ツール名と通常のサーバー起動コマンドを使用します。起動コマンドはハイフン二つの後に置きます。

```sh
acp-bridge --read-only --retention 0 --check pencils --mcp stock -- python catalog.py
```

[サンプルサーバー](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/catalog.py)の応答は `24 available` です。文字列引数が一つなら自動認識します。複数なら `--argument item` で一つを選び、残りは省略可能にします。テキストブロックまたは文字列が一つなら自動で返します。構造化された結果が複数のフィールドを持つ場合は `--field title` で選びます。オプションはハイフン二つの前に置きます。書き込みや破壊的操作を示すツールは拒否します。ヒントだけでは安全を保証できません。

PyPI · ブリッジは MCP SDK 2.3.0 を使います。古い FastMCP サーバーは元のインタープリターでそのまま起動します。

```sh
acp-bridge --read-only --retention 0 --check A12 --mcp lookup --legacy --field title -- /path/to/server/.venv/bin/python server.py
```

## MCP Streamable HTTP

正確なエンドポイントを指定します。子プロセスは起動しません。Bearer 認証が必要な場合のみ `ACP_UPSTREAM_TOKEN` を設定します。別の URL への転送は拒否します。

```sh
acp-bridge --read-only --retention 0 --check A12 --mcp lookup --field title --mcp-url https://agent.example/mcp
```

## A2A HTTP+JSON

A2A 1.0 インターフェースのベース URL を渡します。末尾に `/message:send` がなければ追加します。ループバック IP 以外では HTTPS が必要です。Bearer 認証には `ACP_UPSTREAM_TOKEN` を設定します。

```sh
acp-bridge --read-only --retention 0 --check north --a2a http://127.0.0.1:8011/desk
```

POST では `A2A-Version: 1.0` を送り、`Content-Type` と `Accept` を `application/a2a+json` に設定します。応答には `application/a2a+json` と `application/json` を許可します。応答例を示します。

```json
{"message":{"role":"ROLE_AGENT","messageId":"reply-123","parts":[{"text":"Open until 18:00"}]}}
```

[サンプルサーバー](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/desk.py)は別の端末で `uv run --no-project --with a2a-sdk==1.4.1 python desk.py 8011` を使って起動します。期待する応答は `Open until 18:00` です。テキスト部分が一つの直接メッセージのみを受け取ります。非同期処理には下記の Task モードを使います。ストリーミングと JSON-RPC は対象外です。

## 常駐させる

同じコマンドから `--check QUESTION` を外します。別のランダムトークンをブリッジとクライアントの環境に設定します。例では一つのシェルを使います。

```sh
export ACP_ACCESS_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
acp-bridge --read-only --retention 0 --port 8170 --mcp stock -- python catalog.py &
bridge_pid=$!
# The local client waits up to three seconds for discovery before sending input.
acp-bridge --ask http://127.0.0.1:8170 --retention 0 --check pens
kill "$bridge_pid"
```

起動が遅い場合はアドレスの表示を待ちます。A2A の場合はリスナーの `--mcp stock -- python catalog.py` を `--a2a http://127.0.0.1:8011/desk` に置き換えます。クライアントには ACP_ACCESS_TOKEN だけが必要です。上流のトークンはリスナーだけに設定します。成功時には `status`、`text`、`skill`、`offerId`、`messageId` を含む JSON が返ります。実行が不明な場合は再試行前に上流を確認してください。単一利用者用のローカルリスナーを公開しないでください。履歴、ACP トークン、任意のツール指定は転送しません。

## Python に組み込む

```python
import os
from acp_continuity.bridge import a2a_reader, mcp_reader, read_provider

access_token = os.environ["ACP_ACCESS_TOKEN"]
reader = a2a_reader("https://agent.example/desk", token=os.getenv("ACP_UPSTREAM_TOKEN"))
provider = read_provider(reader, access_token=access_token, retention_s=60)
```

SDK の ASGI アダプターでも同じプロバイダーを使えます。MCP では `mcp_reader(["python", "catalog.py"], "stock")` に置き換えます。英語の `acp.continuity.answer.v1` 契約を公開します。用途ごとに信頼できる提供者を分けます。書き込みには次の承認手順を使います。

## 操作を承認する

一つの操作とアカウントに限定した信頼できる接続先を使います。引数を非公開 JSON に保存し、reservation、payment、message を選びます。受取人、通貨、手数料、取り消し条件、日付などを確認し、重要な条件が欠けていれば承認しないでください。秘密情報やカード情報は含めません。例は架空の接続先です。

```sh
echo '{"to":"demo@example.invalid","body":"Review the attached plan."}' > message.json
acp-bridge --action message --id demo-001 --retention 60 --input message.json --mcp send --mcp-url https://sandbox.example/mcp
```

送信前に端末で宛先、引数、条件を確認し、表示コードを一度入力するか拒否します。MCP にはツール引数、A2A にはデータパートを送信します。操作名はスキーマ変換や加盟店の契約履行を保証しません。対応サービスのみ使用してください。ブリッジ料金と決済額は別です。

## 再送せずに結果を取得する

A2A 1.0 Task または MCP 2025-11-25 Tasks 対応時だけ --task を追加します。非同期読み取りでは --action の代わりに --read-only を使います。初回承認には状態照会も含みます。同じコマンドに --resume を追加すると結果を取得できます。例は初回に待機しません。結果は単一テキスト成果物または選択した MCP テキストフィールドです。

```sh
echo '{"date":"2030-01-01","rooms":1,"totalMinor":15000,"currency":"USD"}' > stay.json
acp-bridge --action reservation --task --wait 0 --id stay-001 --retention 60 --input stay.json --a2a https://sandbox.example/stays
acp-bridge --action reservation --task --wait 0 --id stay-001 --retention 60 --input stay.json --a2a https://sandbox.example/stays --resume
```

~/.acp/bridge に操作 ID、リクエストの指紋、保留中の Task 参照を保存します。この場所を保護してください。復旧には同じローカル状態、認証情報、引数と、セッションをまたいで Task を保持するサーバーが必要です。処理が不明な場合は上流で照合してください。サービス間での一回限りの実行は保証しません。