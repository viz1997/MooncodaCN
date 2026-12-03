# syntax=docker/dockerfile:1
# =============================================================================
# Mooncoda —— Docker 镜像（Next.js 16 standalone）
#
# 四个阶段：
#   deps    pnpm 全量安装（补丁 / 原生二进制都在这一层落地，Linux 版）
#   build   next build → .next/standalone（next.config.mjs 的 output: "standalone"）
#   runner  最终运行镜像：standalone + 静态资产 + 出厂自检（不进生产的东西都没有）
#   tools   迁移 / 自检用：带 devDeps + 源码（compose 里挂 tools profile）
#
# 两条硬规矩：
#   1. 构建期不需要任何真实密钥 —— DATABASE_URL / BETTER_AUTH_SECRET 给占位值：
#      src/db/index.ts 在模块顶层就查 DATABASE_URL，缺了构建直接炸；pg.Pool 是
#      懒连接，占位 URL 不会真的去连。密钥只在运行期给（compose 的 env_file）。
#   2. NEXT_PUBLIC_* 是构建期内联进客户端 bundle 的 —— 必须作为 build args
#      在构建时给，运行期再给无效（见 docker-compose.yml 的 args）。
#
# 构建机要给得起内存：next build 要 3GB+ 堆（NODE_OPTIONS 已在下面设好）。
# =============================================================================

ARG NODE_IMAGE=node:22-slim

# ---------------------------------------------------------------- deps
FROM ${NODE_IMAGE} AS deps
# 不走 corepack —— node 镜像里 bundled corepack 的签名密钥经常对不上最新 pnpm，
# 直接 npm 装 pinned 版本（跟 package.json 的 packageManager 一致）。
RUN npm install -g pnpm@10.18.0
WORKDIR /app
# 只先拷依赖清单，吃满层缓存
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/print-tool-core/package.json ./packages/print-tool-core/
# pnpm 补丁必须随上下文进来（@sellbase/sdk 的 require(esm) 补丁）；
# sharp / @swc 等的 postinstall 白名单（allowBuilds）在 pnpm-workspace.yaml 里
COPY patches/ ./patches/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

# ---------------------------------------------------------------- build
FROM deps AS build
WORKDIR /app
# 构建期占位 env（理由见文件头；清单是实测出来的，不是猜的）：
#   - DATABASE_URL：src/db/index.ts 模块顶层就查，缺了炸；pg.Pool 懒连接，占位不真连
#   - BETTER_AUTH_SECRET：auth 模块初始化要
#   - 三个 AI key：src/lib/ai/openai.ts 模块顶层无条件 new OpenAI() ×3，
#     SDK 构造时就查 apiKey，缺了「收集页面数据」阶段炸（实测 /api/canvas/generate）
# 这些值不进最终镜像层。
ENV DATABASE_URL=postgres://placeholder:placeholder@localhost:5432/placeholder \
    BETTER_AUTH_SECRET=build-time-placeholder \
    OPENAI_API_KEY=sk-build-time-placeholder \
    DEEPSEEK_API_KEY=sk-build-time-placeholder \
    MIMO_API_KEY=sk-build-time-placeholder \
    NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS=--max-old-space-size=3072

# NEXT_PUBLIC_* 构建期内联清单（全集见 src/ 里的 grep）。
# 其中 Shopify 地址 / 客服二维码 / Tawk 那几项的真理源在 DB（site_setting 表），
# 这里只是「后台没配那一行」时的兜底档。
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_APP_DOMAIN
ARG NEXT_PUBLIC_SUPPORT_EMAIL
ARG NEXT_PUBLIC_TWITTER_URL
ARG NEXT_PUBLIC_GITHUB_URL
ARG NEXT_PUBLIC_DISCORD_URL
ARG NEXT_PUBLIC_SHOPIFY_STOREFRONT_URL
ARG NEXT_PUBLIC_SERVICE_WECHAT_QR_URL
ARG NEXT_PUBLIC_TAWK_PROPERTY_ID
ARG NEXT_PUBLIC_TAWK_WIDGET_ID
ARG NEXT_PUBLIC_GA_ID
ARG NEXT_PUBLIC_ANALYTICS_GA4_ID
ARG NEXT_PUBLIC_ANALYTICS_BAIDU_ID
ARG NEXT_PUBLIC_CANVAS_ENABLED
ARG NEXT_PUBLIC_GENERATE_V2_ENABLED
ARG NEXT_PUBLIC_DOCS_URL
ARG NEXT_PUBLIC_PLUGIN_REGISTRY_URL
ARG NEXT_PUBLIC_DEV_PLUGINS
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_AVATARS_BUCKET_NAME
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SELLBASE_URL
ARG NEXT_PUBLIC_CREEM_PRICE_STARTER_MONTHLY
ARG NEXT_PUBLIC_CREEM_PRICE_STARTER_YEARLY
ARG NEXT_PUBLIC_CREEM_PRICE_PRO_MONTHLY
ARG NEXT_PUBLIC_CREEM_PRICE_PRO_YEARLY
ARG NEXT_PUBLIC_CREEM_PRICE_ULTRA_MONTHLY
ARG NEXT_PUBLIC_CREEM_PRICE_ULTRA_YEARLY
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_APP_DOMAIN=$NEXT_PUBLIC_APP_DOMAIN \
    NEXT_PUBLIC_SUPPORT_EMAIL=$NEXT_PUBLIC_SUPPORT_EMAIL \
    NEXT_PUBLIC_TWITTER_URL=$NEXT_PUBLIC_TWITTER_URL \
    NEXT_PUBLIC_GITHUB_URL=$NEXT_PUBLIC_GITHUB_URL \
    NEXT_PUBLIC_DISCORD_URL=$NEXT_PUBLIC_DISCORD_URL \
    NEXT_PUBLIC_SHOPIFY_STOREFRONT_URL=$NEXT_PUBLIC_SHOPIFY_STOREFRONT_URL \
    NEXT_PUBLIC_SERVICE_WECHAT_QR_URL=$NEXT_PUBLIC_SERVICE_WECHAT_QR_URL \
    NEXT_PUBLIC_TAWK_PROPERTY_ID=$NEXT_PUBLIC_TAWK_PROPERTY_ID \
    NEXT_PUBLIC_TAWK_WIDGET_ID=$NEXT_PUBLIC_TAWK_WIDGET_ID \
    NEXT_PUBLIC_GA_ID=$NEXT_PUBLIC_GA_ID \
    NEXT_PUBLIC_ANALYTICS_GA4_ID=$NEXT_PUBLIC_ANALYTICS_GA4_ID \
    NEXT_PUBLIC_ANALYTICS_BAIDU_ID=$NEXT_PUBLIC_ANALYTICS_BAIDU_ID \
    NEXT_PUBLIC_CANVAS_ENABLED=$NEXT_PUBLIC_CANVAS_ENABLED \
    NEXT_PUBLIC_GENERATE_V2_ENABLED=$NEXT_PUBLIC_GENERATE_V2_ENABLED \
    NEXT_PUBLIC_DOCS_URL=$NEXT_PUBLIC_DOCS_URL \
    NEXT_PUBLIC_PLUGIN_REGISTRY_URL=$NEXT_PUBLIC_PLUGIN_REGISTRY_URL \
    NEXT_PUBLIC_DEV_PLUGINS=$NEXT_PUBLIC_DEV_PLUGINS \
    NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN \
    NEXT_PUBLIC_AVATARS_BUCKET_NAME=$NEXT_PUBLIC_AVATARS_BUCKET_NAME \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SELLBASE_URL=$NEXT_PUBLIC_SELLBASE_URL \
    NEXT_PUBLIC_CREEM_PRICE_STARTER_MONTHLY=$NEXT_PUBLIC_CREEM_PRICE_STARTER_MONTHLY \
    NEXT_PUBLIC_CREEM_PRICE_STARTER_YEARLY=$NEXT_PUBLIC_CREEM_PRICE_STARTER_YEARLY \
    NEXT_PUBLIC_CREEM_PRICE_PRO_MONTHLY=$NEXT_PUBLIC_CREEM_PRICE_PRO_MONTHLY \
    NEXT_PUBLIC_CREEM_PRICE_PRO_YEARLY=$NEXT_PUBLIC_CREEM_PRICE_PRO_YEARLY \
    NEXT_PUBLIC_CREEM_PRICE_ULTRA_MONTHLY=$NEXT_PUBLIC_CREEM_PRICE_ULTRA_MONTHLY \
    NEXT_PUBLIC_CREEM_PRICE_ULTRA_YEARLY=$NEXT_PUBLIC_CREEM_PRICE_ULTRA_YEARLY

COPY . .
RUN pnpm build \
    # 兜底：@resvg/resvg-js 的原生二进制走「平台包动态 require」，
    # node-file-trace 只保证追到 JS 本体（且以 pnpm 符号链接形式进 standalone），
    # Linux 平台二进制不一定在 —— 把 pnpm 虚拟商店里 @resvg 的整个邻域
    # （本体 + Linux 平台包，-L 解引用）实拷进去盖掉链接。
    # rm -rf 先清：cp 不允许拿目录覆盖符号链接（2026-12-03 HK 构建实测踩过）。
    && rm -rf .next/standalone/node_modules/@resvg \
    && mkdir -p .next/standalone/node_modules/@resvg \
    && cp -rL node_modules/.pnpm/@resvg+resvg-js@*/node_modules/@resvg/* \
        .next/standalone/node_modules/@resvg/ \
    # node-file-trace 把完整闭包（.pnpm 里 200+ 个包）都拷进来了，但个别
    # serverExternalPackages 没建顶层符号链接（2026-12-03 实测：pino 有、
    # jimp / image-type 没有）—— externals stub 从根 node_modules 解析不到，
    # 运行时一调就炸。补上指向 .pnpm 的相对链接（口径跟 pnpm 自己的一样）。
    # 将来 serverExternalPackages 加新包，名字往这个循环里补。
    && cd .next/standalone/node_modules \
    && for pkg in jimp image-type; do \
        [ -e "$pkg" ] || ln -s .pnpm/"${pkg}"@*/node_modules/"$pkg" "$pkg"; \
    done \
    && cd /app

# ---------------------------------------------------------------- runner
FROM ${NODE_IMAGE} AS runner
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
# standalone 自带精简 node_modules；静态资产按 Next 官方口径手动补拷
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# cron 边车复用这个镜像（compose 里的 cron 服务跑同一段脚本）
COPY --chown=node:node docker/cron.mjs ./docker/cron.mjs
# 出厂自检：这一层没有全量 node_modules，require 得到 = standalone 真的自包含。
# serverExternalPackages 那几个（resvg / jimp / image-type / pino / aws-sdk）
# 以及 Neon 模式要的 ws —— 任何一个是缺的当场失败，不带病出厂。
RUN node -e "\
['@resvg/resvg-js','jimp','image-type','pino','@aws-sdk/client-s3','@aws-sdk/s3-request-presigner','ws']\
.forEach((m)=>{try{require(m)}catch(e){console.error('standalone 缺依赖:',m,String(e));process.exit(1)}})" \
    && test -f server.js \
    && test -f public/manifold.wasm
USER node
EXPOSE 3000
CMD ["node", "server.js"]

# ---------------------------------------------------------------- tools
# 迁移 / 自检用（不进生产镜像）：
#   docker compose run --rm tools pnpm schema:check
#   docker compose run --rm tools pnpm migrate:apply-print-order-idempotency
#   docker compose run --rm tools pnpm payment:check-sandbox
# 迁移永远由工作室自己跑 —— 这只是省掉「服务器上还要装一套 node」。
FROM build AS tools
CMD ["sleep", "infinity"]
