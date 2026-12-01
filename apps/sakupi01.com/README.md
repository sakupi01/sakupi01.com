# sakupi01.com

🌸 `/apps/sakupi01.com` : Home (<https://sakupi01.com>)

Astro で静的生成し、Cloudflare Pages から配信する個人サイト。

## 配信の仕組み

- build 時に、全ページの HTML の隣へ Markdown を出力する（`index.html` に対して `index.md`）。実装は `packages/agent-ready` の `markdown-alternates.ts`。
- `Accept: text/markdown` を送る request は、Cloudflare の URL Rewrite Rule が同じ directory の `index.md` へ振り替える。URL は変わらない。
- `.md` への request だけを `public/_routes.json` で Pages Functions へ回し、`dist/_worker.js` が処理する。HTML や画像は Function を通らない。
  - 存在しない `.md` には、`404.md` を status 404 で返す。
  - 存在する `.md` には、Content-Type、`Content-Signal`、canonical の `Link` を付けて返す。
- `_worker.js` は `src/worker.ts` を build 時に esbuild で 1 ファイルへ bundle したもの（`packages/agent-ready` の `pages-worker-build.ts`）。
- response header は `public/_headers` で設定する。Worker を通る `.md` の response には適用されないため、同じ値を `packages/agent-ready` の `negotiation.ts` にも書いている。

## Local development

```sh
pnpm --filter sakupi01.com dev
pnpm --filter sakupi01.com check
pnpm --filter sakupi01.com test:agent-ready:build
```

Cloudflare Pages と同じ配信経路（静的ファイル、`_worker.js`、`_headers`）で確認する場合:

```sh
pnpm --filter sakupi01.com preview:cloudflare
pnpm --filter sakupi01.com test:agent-ready:live:local
```

## URL Rewrite Rule

`blog.sakupi01.com` と同じ rule を使い、条件の host に `sakupi01.com` を加える。

```text
http.host in {"blog.sakupi01.com" "sakupi01.com"} and any(lower(http.request.headers["accept"][*])[*] contains "text/markdown") and ends_with(http.request.uri.path, "/")
```

## テスト

| script                             | 対象                            |
| ---------------------------------- | ------------------------------- |
| `test:agent-ready:unit`            | Markdown への変換と Worker      |
| `test:agent-ready:build`           | 上記に加えて build 成果物       |
| `test:agent-ready:live:local`      | ローカルの `wrangler pages dev` |
| `test:agent-ready:live:preview`    | `*.pages.dev` の preview        |
| `test:agent-ready:live:production` | `https://sakupi01.com`          |

URL Rewrite Rule は zone の hostname にだけ効くため、同じ URL での出し分けは `production` でだけ検証される。`preview` は対象の URL を `AGENT_READY_BASE_URL` で渡す。
