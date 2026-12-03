# blog.sakupi01.com

Astro で静的生成し、Cloudflare Workers Static Assets から配信する個人ブログ。

## 配信の仕組み

- build 時に、全ページの HTML の隣へ Markdown を出力する（`index.html` に対して `index.md`）。実装は `packages/agent-ready` の `markdown-alternates.ts`。
- Accept に `text/markdown` を含む request は、Cloudflare の URL Rewrite Rule が同じ directory の `index.negotiate.md` へ振り替える。URL は変わらない。
- 一致する静的ファイルがない request だけを `src/worker.ts` が受ける。
  - `index.negotiate.md` には、Accept の q 値を比べ、ページの `index.md` か HTML を返す。ページがなければ、選んだ形式の 404 を返す。
  - それ以外は、Markdown を求める client には Markdown の 404 を、それ以外には HTML の 404 を返す。
  - `wrangler.json` の `assets_navigation_has_no_effect` で、browser のナビゲーション (`Sec-Fetch-Mode: navigate`) もこの Worker に届くようにしている。外すと、ナビゲーションで `index.negotiate.md` へ振り替えた request に、static assets が 404 ページを返す。
- response header は `public/_headers` で設定する。Worker が返す 404 には適用されないため、同じ値を `packages/agent-ready` の `negotiation.ts` にも書いている。

## Local development

```sh
pnpm --filter blog.sakupi01.com dev
pnpm --filter blog.sakupi01.com check
pnpm --filter blog.sakupi01.com test:agent-ready:build
```

Cloudflare と同じ配信経路（静的ファイル、Worker、`_headers`）で確認する場合:

```sh
pnpm --filter blog.sakupi01.com preview:cloudflare
pnpm --filter blog.sakupi01.com test:agent-ready:live:local
```

build には次の環境変数が必要。

- `PUBLIC_BLOG`（末尾の `/` はあってもなくてもよい）
- `PUBLIC_HOME`
- `PUBLIC_ZENN_BASE_URL`
- `PUBLIC_SLIDES`
- `PUBLIC_STUDIO`
- `ZENN_URL`

## Deploy

`main` への push で Cloudflare Workers Builds が build と deploy を行う。設定は `wrangler.json`。`wrangler preview` は `previews` がないと error で終了するため、空の `"previews": {}` も消さない。

## URL Rewrite Rule

`sakupi01.com`（`apps/sakupi01.com`）と共有する 1 つの rule。

- 条件:

  ```text
  http.host in {"blog.sakupi01.com" "sakupi01.com"} and any(lower(http.request.headers["accept"][*])[*] contains "text/markdown") and ends_with(http.request.uri.path, "/")
  ```

- 書き換え後の Path（Dynamic）:

  ```text
  concat(http.request.uri.path, "index.negotiate.md")
  ```

条件は文字列の部分一致なので、`Accept: text/markdown;q=0` のように Markdown を拒否する request も振り替える。HTML と Markdown のどちらを返すかは Worker が q 値で決める。

書き換え式を変えるときは、両 site の Worker が新しい振り替え先を処理できる状態でデプロイしてから rule を変える。先に rule を変えると、振り替え先を知らない Worker が 404 を返す。

## テスト

| script                             | 対象                        |
| ---------------------------------- | --------------------------- |
| `test:agent-ready:unit`            | Markdown への変換と Worker  |
| `test:agent-ready:build`           | 上記に加えて build 成果物   |
| `test:agent-ready:live:local`      | ローカルの `wrangler dev`   |
| `test:agent-ready:live:preview`    | workers.dev の preview      |
| `test:agent-ready:live:production` | `https://blog.sakupi01.com` |

URL Rewrite Rule は zone の hostname にだけ効くため、同じ URL での出し分けは `production` でだけ検証される。`preview` は対象の URL を `AGENT_READY_BASE_URL` で渡す。
