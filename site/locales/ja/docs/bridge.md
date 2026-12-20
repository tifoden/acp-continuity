# 既存のエージェントに ACP を追加する

サーバーのコードを変更せず、読み取り専用の MCP ツールまたは A2A エージェントを一つ接続します。ブリッジはループバック HTTP 上で ACP 0.1 の条件を交渉し、選んだ相手だけに質問を送ります。Python 3.11 以上、Git、uv を用意して新しいディレクトリで始めます。

## インストール

特定の Git コミットから導入します。公開済みの 0.3.0a1 にこのコマンドは含まれません。

```sh
uv venv --python 3.13
uv pip install 'acp-continuity[mcp] @ git+https://github.com/tifoden/acp-continuity.git@f11ab924d9cf3f0360356bbe399f2e4703e88aab'
. .venv/bin/activate
```

次の方式から一つ選びます。信頼できる隔離済みの読み取り専用サービスだけを使用してください。例は無料で保持期間はゼロです。`--retention` に実際の最大保持秒数、`--price` にマイクロ単位の価格を指定します。条件が不明なら中止してください。ブリッジは相手の宣言を強制できません。

A2A 専用ならインストール行から `[mcp]` を外します。コアに実行時依存関係はありません。既存サーバーとブリッジの環境を分けます。

## MCP stdio

ツール名と通常のサーバー起動コマンドを使用します。起動コマンドはハイフン二つの後に置きます。

```sh
acp-bridge --read-only --retention 0 --check pencils --mcp stock -- python catalog.py
```

[サンプルサーバー](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/catalog.py)の応答は `24 available` です。文字列引数が一つなら自動認識します。複数なら `--argument item` で一つを選び、残りは省略可能にします。テキストブロックまたは文字列が一つなら自動で返します。構造化された結果が複数のフィールドを持つ場合は `--field title` で選びます。オプションはハイフン二つの前に置きます。書き込みや破壊的操作を示すツールは拒否します。ヒントだけでは安全を保証できません。

ブリッジは MCP SDK 2.3.0 を使います。古い FastMCP サーバーは元のインタープリターでそのまま起動します。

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

[サンプルサーバー](https://github.com/tifoden/acp-continuity/blob/main/examples/bridge/desk.py)は別の端末で `uv run --no-project --with a2a-sdk==1.4.1 python desk.py 8011` を使って起動します。期待する応答は `Open until 18:00` です。テキスト部分が一つの直接メッセージのみを受け取ります。Task、ストリーミング、JSON-RPC には別のアダプターが必要です。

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

SDK の ASGI アダプターでも同じプロバイダーを使えます。MCP では `mcp_reader(["python", "catalog.py"], "stock")` に置き換えます。英語の `acp.continuity.answer.v1` 契約を公開します。用途ごとに信頼できる提供者を分けます。上流の独自署名や書き込みには対応しません。
