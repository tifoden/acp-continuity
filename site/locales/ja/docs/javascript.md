# Node.js でスキルを提供して呼び出す

読み取り専用の蔵書検索サービスを作り、利用者が希望する分館に本があるかを問い合わせます。プロバイダーとホームエージェントは同じ Node プロセス内で動き、HTTP 経由でやり取りします。この例では JavaScript モジュールとコンパイル済みの TypeScript SDK を使います。

## SDK をビルドする

Node.js 22 以降と npm を使用します。リポジトリをすでにクローンしている場合は、ルートディレクトリから始めて、最初の 2 コマンドを省略してください。

```sh
git clone https://github.com/tifoden/acp-continuity
cd acp-continuity
cd sdk/typescript
npm ci
npm run build
```

`sdk/typescript` ディレクトリで作業を続けます。ビルドによって `dist/index.js` が生成されます。パッケージの公開やコンパイラーのグローバルインストールは不要で、そのままインポートできます。

## サービスとクライアントを定義する

次のコードを `sdk/typescript` 内に `catalog.mjs` として保存します。例で使う `org.example.library.stock.v1` 契約は、蔵書 ID を入力とし、分館を必須として、真偽値を返します。このサンプルは契約の入出力を両方とも検証します。

```javascript
import { randomBytes } from "node:crypto";
import { Provider, Router, serve } from "./dist/index.js";

const id = "org.example.library.stock.v1";
const token = randomBytes(32).toString("hex");
const stock = new Map([["Juniper", ["A17"]], ["Willow", []]]);
const valid = out => Object.keys(out).length === 1 &&
  typeof out.available === "boolean";

const library = new Provider({
  name: "Library catalog",
  credentials: [{ token, principal: "reader", skills: [id] }],
  skills: [{
    id,
    description: "Check a title at one branch",
    requiredContext: ["branch"],
    validateInput: (data, ctx) => Object.keys(data).length === 1 &&
      data.bookId === "A17" && stock.has(ctx.branch),
    handler: (data, ctx) => ({
      available: stock.get(ctx.branch).includes(data.bookId)
    }),
    validateOutput: valid
  }]
});

const server = await serve(library);
try {
  const peer = { origin: server.origin, token, skills: [id], contextKeys: ["branch"] };
  const home = new Router([peer], { allowLoopback: true });
  const memory = { branch: "Juniper", readingList: ["A17", "B16"] };
  const result = await home.delegate(id, { bookId: "A17" }, {
    memory,
    policy: { allowedContext: ["branch"] }
  });
  if (!valid(result.output)) throw new Error("Invalid stock result");
  console.log(memory.branch, result.output.available ? "in stock" : "unavailable");
} finally {
  await server.close();
}
```

## 蔵書を検索する

```sh
node catalog.mjs
```

```text
Juniper in stock
```

`memory.branch` を `"Willow"` に設定してもう一度試してください。同じスキルで今度は `Willow unavailable` と表示されます。ハンドラーに届くのは蔵書 ID と指定した分館だけです。読書リストはホームエージェントが保持します。

## 適用される権限を把握する

プロバイダーの認証情報が許可するのは 1 つのスキルへのアクセスです。ホームエージェントでは、`contextKeys` がこのプロバイダーへの開示を、`allowedContext` がこのタスクでの開示を制限します。分館は両方で許可されている必要があります。どちらかを `[]` に設定すると、ルーターは `no-route` コードでオファーを拒否します。

Node プロバイダーは読み取りに対応します。書き込みに対応したプロバイダーを呼び出すアプリケーションは、ローカルで承認を得る必要があります。受諾が `uncertain` コードで失敗した場合は、プロバイダーとメッセージの識別子を保持し、次の操作の前に結果を確認してください。

パッケージのインストール、デプロイ、エラー処理については[TypeScript SDK リファレンス](https://github.com/tifoden/acp-continuity/blob/main/sdk/typescript/README.md)をご覧ください。
