# 初めての委任を実行する

[既存の MCP・A2A 連携](./bridge.md)

図書館のアシスタントに分館の閉館時刻を尋ねてみましょう。ホームエージェントは、利用者の住む地域と通勤時間を覚えています。図書館が必要とするのは地域だけです。この例では、メモリのどの項目が実際に図書館のハンドラーに届くかを確認できます。

接続済みのサービスを利用するには [Poppy 連携ガイド](./poppy.md)をご覧ください。

## コードを取得する

Git、Python 3.11 以降、POSIX シェルを使います。Python SDK は標準ライブラリだけで動作します。両方のエージェントは手元のマシンで動き、HTTP で通信します。分館のデータは架空のものです。

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
```

## 両方のエージェントを起動する

次のコードをリポジトリのルートに `hours.py` として保存します。共通の `answer_skill` 契約に従い、専門エージェントは質問を受け取り、回答のテキストと出典のリストを返します。リストは空でも構いません。

```python
import secrets
from acp_continuity import Peer, Policy, Provider, Router, serve
from acp_continuity.answer import answer_skill, ask

def library(question, context):
    print("Library received", sorted(context))
    hours = {"Juniper": "18:00", "Willow": "20:00"}
    closing = hours[context["regionHint"]]
    return {"text": f"The branch closes at {closing}.", "sources": []}

token = secrets.token_urlsafe(32)
skill = answer_skill(library, required_context=("regionHint",))
provider = Provider("Library", [skill], {token: "reader"})
memory = {"regionHint": "Juniper", "commuteMinutes": 25}

with serve(provider) as origin:
    home = Router([Peer(origin, token)], allow_loopback=True)
    result = ask(
        home, "When does the branch close?", memory=memory,
        policy=Policy(allowed_context=("regionHint",)),
    )
    print(result.output["text"])
    print("Allow", memory["commuteMinutes"], "minutes to get there.")
```

同じディレクトリから実行します。`PYTHONPATH` の設定はこのコマンドにだけ適用されます。

```sh
PYTHONPATH=src python3 -B hours.py
```

```text
Library received ['regionHint']
The branch closes at 18:00.
Allow 25 minutes to get there.
```

## 質問の流れを追う

ホームエージェントはプロバイダーの公開カードを読み、質問の内容を送らずに読み取り専用の処理を提案します。図書館は `regionHint` を受け取ることを条件に回答を申し出ます。ホームエージェントはポリシーを確認し、質問の全文とその値だけを送ります。最後の行はホームエージェントのメモリから生成したものです。スクリプトの終了とともにサーバーも停止します。

`memory` 内の `Juniper` を `Willow` に変更して再実行すると、`20:00` と表示されます。次に `allowed_context` を `()` に変更してください。ハンドラーが何かを表示する前に、ホームエージェントが `NoMatch` 例外を送出します。

## 次に試すこと

[Python で 2 件のオファーを比較する](python.md)、[Node.js で両方の役割を実行する](javascript.md)、[各エージェントに伝わる情報を確認する](concepts.md)のいずれかに進んでください。
