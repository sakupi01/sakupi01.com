# sakupi01.com

🌸 `/apps/sakupi01.com` : Home (<https://sakupi01.com>)

Astro で静的生成し、Cloudflare Pages から配信する個人サイト。

## 配信の仕組み

- build 時に、全ページの HTML の隣へ Markdown を出力する（`index.html` に対して `index.md`）。実装は `packages/agent-ready` の `markdown-alternates.ts`。
- Accept に `text/markdown` を含む request は、Cloudflare の URL Rewrite Rule が同じ directory の `index.negotiate.md` へ振り替える。URL は変わらない。
- `dist/_worker.js`（Pages の advanced mode で動く Worker）は、`.md` への request だけを処理する。対象は `public/_routes.json` で絞り、HTML や画像は `_worker.js` を通らない。
  - `index.negotiate.md` には、Accept の q 値を比べ、ページの `index.md` か HTML を返す。HTML には `Content-Signal` などの共通 header と、`/` なら `Link` を付ける。
  - 存在しない `.md` には、`404.md` を status 404 で返す。
  - 存在する `.md` には、Content-Type、`Content-Signal`、canonical の `Link` を付けて返す。
- `_worker.js` は `src/worker.ts` を build 時に esbuild で 1 ファイルへ bundle したもの（`packages/agent-ready` の `pages-worker-build.ts`）。
- response header は `public/_headers` で設定する。`_worker.js` を通る response には適用されないため、`/*` の値を `packages/agent-ready` の `negotiation.ts` に、`/` の `Link` を `src/worker.ts` にも書いている。

## Deploy

Cloudflare Pages の Git 連携が build と deploy を行う。root directory と build command は dashboard の設定にある。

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

`blog.sakupi01.com` と共有する。条件と書き換えの式は [blog の README](../blog.sakupi01.com/README.md#url-rewrite-rule) にある。

## テスト

| script                             | 対象                            |
| ---------------------------------- | ------------------------------- |
| `test:agent-ready:unit`            | Markdown への変換と Worker      |
| `test:agent-ready:build`           | 上記に加えて build 成果物       |
| `test:agent-ready:live:local`      | ローカルの `wrangler pages dev` |
| `test:agent-ready:live:preview`    | `*.pages.dev` の preview        |
| `test:agent-ready:live:production` | `https://sakupi01.com`          |

URL Rewrite Rule は zone の hostname にだけ効くため、同じ URL での出し分けは `production` でだけ検証される。`preview` は対象の URL を `AGENT_READY_BASE_URL` で渡す。
