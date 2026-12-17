# ACP Connect

ACP では、コネクターを呼び出す前に依頼の条件を合意できます。公開リポジトリや Threads の公開アカウントを使ってブラウザーで試せます。

## 公開情報で試す

<div id="connect-example"></div>

ブラウザーはローカルのアダプターを 2 つ検出します。提案が承諾されると選ばれたアダプターだけが入力を受け取ります。メッセージを開くと、ローカルでの依頼準備に適用される条件を確認できます。外部サービスには各社のポリシーが適用されます。

リポジトリを選ぶと [DeepWiki MCP](https://docs.devin.ai/work-with-devin/deepwiki-mcp) を直接呼び出します。Threads では、ログイン済みの Muse に送る文面を作成します。他のボットに渡す前に回答を確認してください。このページはログインセッションにアクセスしません。

## 利用中のボットをつなぐ

外部に HTTPS リクエストを送れるボットなら、[参照実装](https://github.com/tifoden/acp-continuity/tree/main/integrations/connect) を通して元のチャットで結果を受け取れます。利用者が準備されたメッセージを送り、公開情報の回答を確認します。アダプターと承認画面は利用者の端末で動きます。この例の利用は任意です。

## ローカルで試す

[uv](https://docs.astral.sh/uv/) をインストールし、[リポジトリ](https://github.com/tifoden/acp-continuity)のルートで次のコマンドを実行します。

```sh
uv run --python 3.13 integrations/connect/connect.py --demo --open
```

**Coding** を選び、**Use example**、**Review request** の順にクリックします。**Requests** で宛先と質問を確認し、**Approve for Orca Bot** を選びます。**17 + 25** の答えが **42** と表示されます。**General** を選ぶと送受信が逆になり、**Grok Bot** が質問を受け取ります。送信前に依頼を断るには **Decline** を選びます。

デモでは 2 つのローカルプログラムがサンプルの回答を返します。サービスのアカウントは不要です。

## 自分のクライアントを接続する

**Ctrl+C** でデモを終了します。次のコマンドで個人用セッションを起動し、ターミナルを開いたままにします。

```sh
uv run --python 3.13 integrations/connect/connect.py --open
```

リモートクライアントを使う場合は、まず[リモート接続と承認の手順](https://github.com/tifoden/acp-continuity/tree/main/integrations/connect)を確認してください。一時的な HTTPS アドレスを使うには、`cloudflared` を別途インストールし、上のコマンドに `--quick-tunnel` を追加します。ベアラートークンで保護した MCP エンドポイントだけが Cloudflare 経由で最長 30 分間公開されます。コンソールはローカルでのみ利用できます。このモードでやり取りできるのは計算問題と整数の回答だけです。

1. **Agents** で各クライアントの **Set up** を開きます。ローカルの stdio には **Copy JSON**、リモートコネクターには **Copy URL** と **Copy token** を使います。クライアントごとに専用の設定を登録します。認証情報やコンソールの専用リンクをチャットに貼り付けないでください。
2. **Copy instructions** で各エージェントの指示をコピーして設定します。両方のクライアントに `acp_routes` を呼び出すよう依頼し、それぞれの名前を確認します。
3. Grok クライアントに、`acp_delegate` で **17 + 25** を `coding` 分野に送るよう依頼します。**Requests** で質問の全文と宛先を確認し、承認または拒否します。個人用コンソールから直接質問を送ると、送信と同時に承認されます。

## 回答を受け取る

承認すると、ACP を通じてローカルの受信箱に受付票が発行されます。Webhook を設定すると受信側のエージェントを起動できます。設定していない場合は、受信箱を確認するよう依頼します。受信側は `acp_claim` で質問を一度だけ取得し、`acp_complete` で回答を送ります。送信側は同じジョブ ID で `acp_result` を呼び出し、回答を取得します。

中継サービスは依頼の登録から 15 分後に質問と回答の本文を削除します。受信側が取得済みの質問はキャンセルしても回収できず、接続先にコピーが残る場合があります。機密情報を含まない例を使い、回答を利用する前に内容を確認してください。

## 自分のエージェントを設定する

[経路設定ファイル](https://github.com/tifoden/acp-continuity/blob/main/integrations/connect/agents.example.json)に 2〜8 個の MCP クライアントを登録できます。分野ごとに宛先を 1 つ指定します。例ではホームアシスタントがコーディングの質問を開発者に、場所の検索を現地ガイドに依頼します。認証情報は設定ファイルに含めないでください。

```sh
uv run --python 3.13 integrations/connect/connect.py --open --agents integrations/connect/agents.example.json
```

各クライアントは `acp_routes` で他のクライアントの担当分野を確認します。経路は利用者が設定し、利用できるツールとデータは各サービスの権限に従います。
