# TypeScript 向け ACP Continuity

npm CLI は同梱の Python ブリッジを使います。uv を入れるか ACP_PYTHON に Python 3.11 以上のパスを指定します。MCP には mcp==2.3.0 が必要です。 [ACP Bridge](https://tifoden.github.io/acp-continuity/docs/bridge/).

この Node.js 22 以降向け ESM パッケージは、ACP Continuity 通信仕様 0.1 ドラフトに対応したホームエージェントのルーターと読み取り専用プロバイダーを実装しています。どちらも Python や追加の実行時依存関係なしで動作します。

```sh
npm install https://github.com/tifoden/acp-continuity/releases/download/v0.4.0-draft.1/acp-continuity-client-0.4.0-draft.1.tgz
```

## 実際の通信を試す

このディレクトリから最初の 2 コマンドを使って Node のテストを実行します。任意の言語間テストには Python 3.11 以降も必要です。

```sh
npm ci
npm test
npm run test:interop
```

最後のコマンドは、一時トークンを使ってループバックポートで Python プロバイダーを起動します。Node クライアントが地区検索スキルを発見し、ロケールの不一致を処理し、許可されていないコンテキストの要求を拒否します。その後、1 項目の共有を許可して成功することを確認します。Python テストはすべてのハンドラー呼び出しを検査します。ホスト型ボットのアカウントは必要ありません。

## アプリケーションで使用する

`npm ci` の後に `npm pack` を実行し、生成された tarball を利用側のプロジェクトにインストールします。たとえば利用側のプロジェクトから `npm install /path/to/acp-continuity-client-0.4.0-draft.1.tgz` を実行します。各接続先に対して、末尾のスラッシュやパスを含まない正規化済みの HTTPS オリジンと、プロバイダーが発行した固有の Bearer トークンを設定します。以下では、相互運用性テストで使う検索スキルをプロバイダーが実装していると仮定します。

```ts
import { Router } from "acp-continuity-client";

const skill = "org.example.district.lookup.v1";
const origin = process.env.ACP_ORIGIN;
const token = process.env.ACP_TOKEN;
if (!origin || !token) throw new Error("Configure the provider first");

const home = new Router([
  { origin, token, skills: [skill], contextKeys: ["district"] }
], { timeoutMs: 10_000 });

const result = await home.delegate(skill, { query: "quiet café" }, {
  policy: { locale: "en-US", allowedContext: ["district"] },
  memory: { district: "Riverside", unrelated: "stays here" }
});

if (typeof result.output.value !== "string") throw new Error("Unexpected result");
console.log(result.provider, result.output.value);
```

`await home.discover()` で認証情報を使わずに対応スキル ID を調べられます。戻り値には設定順に接続先ごとに 1 つの `{provider, skills}` が含まれます。スキルリストが `null` の場合、カードに互換性がないか取得できませんでした。委任時にはルーターが毎回新しいカードを確認します。

## スキルを提供する

このローカルプロバイダーは、前述の地区検索の例を実装しています。別の Node プロセスで実行してください。両プロセスで同じ一時トークンを使用します。ローカルクライアントでは、表示されたオリジンを使い、ルーターに `allowLoopback: true` を明示的に設定します。アプリケーションの終了時に `await server.close()` を呼び出してください。

```ts
import { Provider, serve } from "acp-continuity-client";

const id = "org.example.district.lookup.v1";
const token = process.env.ACP_TOKEN;
if (!token) throw new Error("Set a temporary ACP_TOKEN");

const provider = new Provider({
  name: "District demo",
  credentials: [{ token, principal: "demo-account", skills: [id] }],
  skills: [{
    id, description: "Echo a question with its district",
    locales: ["en-US"], requiredContext: ["district"],
    validateInput: (i, c) => typeof i.query === "string" && typeof c.district === "string",
    handler: (i, c) => ({ value: i.query!, area: c.district! }),
    validateOutput: o => typeof o.value === "string" && typeof o.area === "string"
  }]
});

const server = await serve(provider);
console.log(server.origin);
```

プロバイダーは、`locales`、`requiredContext`、`etaMs`、`priceMicros`、`retentionSeconds` が異なる複数のスキルを公開できます。認証情報ごとに許可する権限を明示的に列挙します。ハンドラーの任意の第 3 引数には `principal`、`skill`、`locale`、`offerId`、`messageId` が含まれます。認証済みのプリンシパルを使ってプロバイダー内のアカウントを選択します。任意の入出力バリデーターは同期的に実行され、リテラルの `true` を返す必要があります。ハンドラーは JSON オブジェクトまたは Promise を返せます。読み取り専用のコネクターを使い、公開したデータ保持ポリシーを実装してください。このプロバイダーは書き込みの提案を辞退します。

TLS 環境にデプロイするには、信頼できる TLS 終端の背後で、`provider.handler("https://agent.example")` を Node の HTTP リクエストリスナーとして設定します。公開するオリジンは明示的に設定してください。ゲートウェイでリクエストの制限とタイムアウトを設定します。保留中のオファーは 1 つの認証情報にひも付き、アプリケーションコードを呼ぶ前にメモリ上で使用済みになります。この実装は 1 オリジンにつき 1 プロセスで実行します。複数ワーカーでの構成にはアトミックな操作に対応した共有の予約ストアが必要です。既定では有効期間が 60 秒、保留中のオファーは 4,096 件までです。`ttlSeconds` と `capacity` で設定できます。

独立した適合性キットで Node を検証するには、使い捨ての異なる認証情報を `ACP_TEST_TOKEN` と `ACP_TEST_OTHER_TOKEN` に設定します。ビルド後、標準入力を開いたまま `node test/provider.mjs` を実行します。このフィクスチャは英語対応の `org.example.lookup.v1` を公開します。別のターミナルでリポジトリのルートに移動し、同じ認証情報を使います。`jsonschema` をインストールした環境で、表示されたオリジンを `python3 spec/conformance.py --allow-loopback --origin ORIGIN` に渡します。標準入力を閉じるか SIGTERM を送るとフィクスチャが終了します。

## ルーティングを決める

1. 信頼済みの接続先を最大 64 件設定します。任意の `skills` リストで、その接続先に送れる提案を制限します。空のリストはすべてのスキルを拒否します。ルーターはリダイレクトに従いません。`allowLoopback: true` は HTTP オリジンにループバックアドレスを直接指定するテストでのみ有効にします。
2. アプリケーションが入出力の契約を把握しているバージョン付きスキル ID を選びます。第 2 引数には許可済みのタスク入力だけを渡してください。選ばれたプロバイダーには**そのオブジェクト全体**が届きます。会話記録や認証情報は含めません。
3. ルーターは適格な接続先に対し、スキル、ロケール、処理の影響、上限を並列に送信します。これらの項目も情報開示として扱ってください。既定のポリシーでは英語の読み取り、料金ゼロ、保持期間 0 秒、処理時間の見積もり 30 秒以内を要求します。
4. プロバイダーが要求するキーはメモリに存在し、`policy.allowedContext` と接続先に指定した `contextKeys` 制限の両方で許可されている必要があります。タスクの許可リストは既定で空です。許可したキーには入れ子部分を含む値全体が含まれます。キーはできる限り具体的にしてください。
5. ルーターは、必須キーの数が少ないこと、100 万分の 1 米ドル単位の料金が安いこと、秒単位の保持期間が短いこと、ミリ秒単位の見積処理時間が短いこと、設定順が早いことの順で優先します。`result.decisions` に各接続先が選択、適格、除外となった理由が示されます。提示した条件を守る責任はプロバイダーにあります。
6. 選ばれたプロバイダーだけが受諾を受け取ります。`result.output` をスキル契約に照らして検証し、信頼できないデータとして扱ってください。ルーターが出力を実行したり、ホームエージェントのメモリに書き込んだりすることはありません。

## 書き込みを承認する

信頼できるアプリケーションのコールバックと `policy.effect = "write"` を組み合わせて使います。コールバックは、この操作の正確なプロバイダー、条件、入力、コンテキストを変更不能な形で受け取ります。それらを利用者に提示し、承認された場合に限りリテラルの `true` を返してください。同じコールバックで機密性の高い読み取りも制御できます。

```ts
import type { Approval, Router } from "acp-continuity-client";

async function submit(home: Router, confirmAction: (a: Approval) => Promise<boolean>) {
  return home.delegate("org.example.draft.save.v1", { title: "Review" }, {
    policy: { effect: "write", maxPriceMicros: 0 },
    approve: confirmAction
  });
}
```

## 失敗を処理する

`DelegationError` を捕捉し、`code` を調べます。SDK はプロバイダーのエラー文をそのまま転送しません。

| コード | 意味 |
| --- | --- |
| `invalid-config`、`invalid-request` | オリジン、トークン形式、ポリシー、JSON の値とサイズを確認します。 |
| `no-route` | 適格な見積もりがありません。エラーの `decisions` を調べます。 |
| `approval-required`、`denied`、`expired` | 承認がない、拒否された、または間に合いませんでした。受諾は送信されていません。 |
| `replay`、`capacity` | オファーの重複、またはローカルのリプレイ防止キャッシュの容量不足です。 |
| `uncertain` | 受諾を試みました。次の試行の前に `provider`、`offerId`、`messageId` を使ってプロバイダーと照合してください。自動再試行は禁止です。 |

クライアントはルーターごとに最大 4,096 件の使用済みオファー ID を 120 秒間保持します。これはメモリ上の保護策です。プロバイダーには依然として、アトミックな一回限りの実行と、分散システムでの副作用を管理する独自の対策が必要です。ルーターは受諾を試みた後、再試行もほかの接続先への切り替えも行いません。

HTTP のやり取りごとに `timeoutMs` 上限があり、既定値は 30,000 ミリ秒です。承認にかかる時間は別扱いで、送信直前にオファーを再確認します。各本文の上限は 1 MiB、JSON の深さは最大 64 です。ゲッター、クラスインスタンス、疎な配列、安全範囲外の整数、有限でない数値を含まないプレーンな JSON オブジェクトを指定してください。Bearer トークンはサーバー側で保持します。機密性の高い通信では HTTP デバッグとペイロードの記録を無効にしてください。
