# Python SDK

MCP を使うには mcp オプションを追加します。 [ACP Bridge](https://tifoden.github.io/acp-continuity/docs/bridge/).

[PyPI · 0.4.0a1](https://pypi.org/project/acp-continuity/0.4.0a1/)

```sh
python3 -m pip install acp-continuity==0.4.0a1
```

Python 3.11 以降の仮想環境で、チェックアウトしたコードを `python -m pip install .` でインストールするか、付属の wheel をインストールします。配布名は `acp-continuity`、インポート名は `acp_continuity` です。サードパーティーの実行時依存関係は不要です。リファレンス実装のトランスポートは同期式です。非同期ホストでは `asyncio.to_thread` を使って委任処理を実行します。

## 専門エージェントを実装する

```python
from acp_continuity import Provider, Skill, current_call

def bind_provider(access_token, lookup_for_user):
    def handle(data, context):
        if set(data) != {"query"} or not isinstance(data["query"], str):
            raise ValueError("Invalid input")
        if not 1 <= len(data["query"]) <= 80:
            raise ValueError("Invalid input")
        if context["district"] not in ("Riverside", "Old Town"):
            raise ValueError("Invalid district")
        account = current_call().principal
        value = lookup_for_user(account, data["query"], context["district"])
        if not isinstance(value, str) or len(value) > 240:
            raise ValueError("Unexpected result")
        return {"value": value, "area": context["district"]}

    skill = Skill("org.example.district.lookup.v1", "Lookup by district", handle,
                  locales=("en-US",), required_context=("district",),
                  effect="read", price_micros=0, retention_s=0, eta_ms=500)
    return Provider("District", [skill], {access_token: "local-account"},
                    grants={"local-account": (skill.id,)})
```

プロバイダーは利用者アカウントの分離、認可、結果の形式、料金、削除、ツールの制限を担います。トークンはプロバイダー内のプリンシパルを識別します。`current_call()` はハンドラーの実行中に限り、その別名、スキル、ロケール、オファー ID、受諾メッセージ ID を返します。生のトークンはハンドラーに渡されません。`serve(provider)` はループバックテスト用のコンテキストマネージャーです。単一プロセスの結合テストでは、信頼できる公開オリジンと組み合わせて[asgi_app](../../../../examples/provider.py)を使います。

プロバイダーは複数の異なるスキル ID を公開できます。リファレンス実装にはスキルごとに固定のオファーテンプレートが 1 つあり、有効期間の既定値は 60 秒、保留中のオファーは最大 4,096 件です。1 つのカード内で ID を重複させることはできません。負荷に応じた見積もりを生成する場合も、開示前の制約を同じように守って[通信操作](specification.md)を実装します。非公開の入力を読まなくても意味のある見積もりを提示できることが必要です。

## ホームエージェントから呼び出す

```python
from acp_continuity import Peer, Policy, Router

def request_place(origin, token, query, memory):
    skill = "org.example.district.lookup.v1"
    home = Router([Peer(origin, token, skills=(skill,), context_keys=("district",))])
    if not isinstance(query, str) or not 1 <= len(query) <= 80:
        raise ValueError("Invalid query")
    if memory["district"] not in ("Riverside", "Old Town"):
        raise ValueError("Invalid district")
    result = home.delegate(skill, {"query": query}, memory=memory,
                           policy=Policy(locale="en-US", allowed_context=("district",)))
    data = result.output
    if (set(data) != {"value", "area"} or data["area"] != memory["district"]
            or not isinstance(data["value"], str) or len(data["value"]) > 240):
        raise ValueError("Unexpected output")
    return data["value"], result.provider
```

連携サービスをまたいで交渉するには、接続先を複数指定します。多数のリクエストを処理する場合、認証済みのホームアカウントごとに 1 つのルーターを再利用することを推奨します。接続先ごとに異なるオリジンと認証情報が必要です。既定では最大 64 件の接続先を設定でき、8 件を並列処理します。ブロッキング操作ごとにソケットの無通信時間を 30 秒まで許容します。`discover()` はオリジンから対応 ID へのマッピングを返し、利用できるカードがない場合は空のタプルを使います。`delegate()` は毎回探索し直します。各接続先の項目制限、`Policy.allowed_context`、選択したオファーのすべてに共通する項目だけが対象です。

| API | 意味 |
| --- | --- |
| `Policy(locale, effect, max_price_micros, max_retention_s, max_eta_ms, allowed_context)` | 既定値は順に `en`、`read`、0、0、30,000、空のタプルです。キーのリストはタプルで指定します。 |
| `approve(review)` | 同期式のローカルコールバックです。レビューには `provider`、`offer`、`input`、`context` が含まれます。リテラルの `True` だけが実行を許可します。送信するバイト列はコールバックの呼び出し前に固定されます。[プロバイダーを 2 つ使う例](../../../../examples/handoff.py)を参照してください。 |
| `Result` | `output`、`provider`、`offer`、受諾の `message_id`、候補ごとの `decisions` を含みます。返された内容はすべて信頼できないデータとして扱います。 |
| `NoMatch` | 受諾可能なオファーがありません。ポリシーや利用可否に関する理由は `decisions` で確認します。入力は送信されていません。 |
| `ApprovalRequired` | 明示的な承認がないか、拒否されました。実行されていません。 |
| `ProtocolError` | 設定の誤り、未対応のデータ、期限切れ、リプレイのいずれかです。ローカルの契約を確認します。 |
| `OutcomeUnknown` | 受諾を試みましたが、検証済みのプロトコル結果が得られませんでした。`provider`、`offer_id`、`message_id` を照合してください。自動再試行は禁止です。 |

どのスキルを依頼するかはアプリケーションが決めます。ローカルモデルは既知のスキル ID から選択できますが、プロバイダー URL、認証情報、認可、自動で行う後続操作を指定させてはいけません。プロトコル上は有効な応答を受け取っても、分野固有の検証に失敗したらワークフローを停止してください。プロバイダーはすでに操作を実行した可能性があります。
