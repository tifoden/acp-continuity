# Python で 2 つのプロバイダーを比較する

静かな閲覧室を探せる図書館サービスが 2 つあります。一方は処理時間を 40 ミリ秒と見積もり、分館と希望の階を求めます。もう一方は 300 ミリ秒と見積もり、必要な情報は分館だけです。どちらに依頼内容を送るべきでしょうか。

## リポジトリを準備する

Python 3.11 以降と POSIX シェルを使用します。チェックアウト済みなら、この手順は省略できます。サンプルはリポジトリのルートから実行します。

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
```

## 両サービスに同じ契約を適用する

次のコードを `rooms.py` として保存します。両プロバイダーとも `org.example.library.room.v1` を実装します。検索に成功すると、閲覧室の名前を 1 つ返します。部屋の名前と見積もりは説明用の例です。

```python
import secrets
from acp_continuity import Peer, Policy, Provider, Router, Skill, serve

ROOM = "org.example.library.room.v1"
rooms = {"ground": "Garden Room", "upper": "Sky Room"}

def lookup(data, context):
    if data != {"use": "reading"} or context["branch"] != "Juniper":
        raise ValueError("Unsupported request")
    floor = context.get("floor", "ground")
    return {"room": rooms[floor]}

def library(name, keys, eta):
    token = secrets.token_urlsafe(32)
    skill = Skill(ROOM, "Find a reading room", lookup,
                  required_context=keys, eta_ms=eta)
    return Provider(name, [skill], {token: "reader"}), token

fast, fast_key = library("Floor finder", ("branch", "floor"), 40)
basic, basic_key = library("Branch desk", ("branch",), 300)
memory = {"branch": "Juniper", "floor": "upper", "card": "home only"}

with serve(fast) as a, serve(basic) as b:
    names = {a: "Floor finder", b: "Branch desk"}
    home = Router([
        Peer(a, fast_key, context_keys=("branch", "floor")),
        Peer(b, basic_key, context_keys=("branch",)),
    ], allow_loopback=True)
    result = home.delegate(
        ROOM, {"use": "reading"}, memory=memory,
        policy=Policy(allowed_context=("branch", "floor")),
    )
    for decision in result.decisions:
        print(names[decision.provider], decision.reason)
    if set(result.output) != {"room"} or result.output["room"] not in rooms.values():
        raise ValueError("Unexpected room")
    print("Recommended room", result.output["room"])
```

## 選択結果を確認する

```sh
PYTHONPATH=src python3 -B rooms.py
```

```text
Floor finder eligible
Branch desk selected
Recommended room Garden Room
```

両方のオファーがポリシーに適合しています。リファレンス実装のルーターは、まず開示する項目数を最小限にします。同数なら、料金、保持期間、処理時間の見積もり、設定した接続先の順序で優先順位を決めます。Branch desk には希望の階が伝わらないので、1 階の部屋を返します。どちらのサービスにも利用カードの番号は届きません。

## 条件を 1 つ変更する

`Policy(...)` の引数に `max_eta_ms=100` を追加して再実行します。Branch desk は見積もりが上限を超えるため辞退します。Floor finder は許可された 2 項目を受け取り、Sky Room を勧めます。上限は見積もりに適用されます。実行中の処理をキャンセルする機能はありません。

次に、上限を維持したまま `allowed_context=("branch",)` と設定します。Floor finder はこのタスクで禁止されたキーを必要とします。ルーターはどちらのサービスにも入力を送らずに `NoMatch` を送出します。アプリケーションでは、利用者に条件の変更を求める前に例外の `decisions` を調べてください。

プロバイダーの認可と、結果が不明な場合の復旧については、[Python SDK リファレンス](https://github.com/tifoden/acp-continuity/blob/main/docs/PYTHON.md)を参照してください。
