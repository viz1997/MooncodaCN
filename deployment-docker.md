# Docker 部署（Mooncoda / NextDevTpl）

> 2026-12-03 新增。这套东西取代 `deploy-build.bat` 那条
> 「本地构建 → tar → scp → 服务器 pm2」的链路 —— 镜像里**连构建带依赖**都是
> Linux 原生的，不再有「Windows 上构建、Linux 上跑」的混搭。
> 旧链路（`deploy-build.bat` / `start-prod.sh` / pm2 3303）**没有删**，两套并行
> 不冲突；`output: "standalone"` 对 `next start` 那条路零影响。

## 文件清单

| 文件 | 干什么 |
|---|---|
| `Dockerfile` | 四阶段构建：`deps`（pnpm 全量安装）→ `build`（standalone 产物）→ `runner`（生产镜像）→ `tools`（迁移/自检，不进生产） |
| `.dockerignore` | 构建上下文排除清单；**`.env*` 一个都不进上下文** —— 密钥绝不进镜像层 |
| `docker-compose.yml` | `app` + `cron`（定时任务边车）+ `tools`（迁移 profile） |
| `docker/cron.mjs` | cron 边车脚本（复用 app 镜像） |
| `next.config.mjs` | `output: "standalone"` —— **按平台开**：非 Windows 才生效（Windows 上 Turbopack 会产出带冒号的 chunk 文件名，standalone 拷贝阶段必然 `EINVAL`；Linux 合法，`deploy-build.bat` 那条 Windows 链路也不需要它） |

## 快速开始

```bash
# 1. 准备运行期变量（服务器上放一份 .env，compose 自动读它；
#    旧链路服务器上已有的 .env / .env.prod 拿来改一改就行 —— .env.example 被
#    gitignore 挡掉了，新机器上不一定有）
#    必填：DATABASE_URL / BETTER_AUTH_SECRET / BETTER_AUTH_URL / 至少一个 AI key
#    另外把 NEXT_PUBLIC_APP_URL / CRON_SECRET / APP_PORT 也写进去（见下表）

# 2. 构建镜像（构建机要给得起 4GB+ 内存；不需要任何真实密钥）
docker compose build

# 3. 起服务
docker compose up -d
docker compose logs -f app

# 4. 冒烟：健康检查端点（免鉴权的 GET）
curl http://127.0.0.1:3303/api/jobs/credits/expire
```

端口默认 `3303`（沿用原来 pm2 那套的习惯），容器内是 3000。要换端口改
`.env` 里的 `APP_PORT`。

## 构建期 vs 运行期 —— 哪个变量在哪一档给

**这是 Docker 化最容易踩的一条**：`NEXT_PUBLIC_*` 是**构建期内联进客户端
bundle** 的，运行期再给无效。改了 `.env` 里这些值必须**重新
`docker compose build`**（只 `up -d` 不生效）。

| 变量 | 哪一档 | 说明 |
|---|---|---|
| `NEXT_PUBLIC_APP_URL` | **构建期** | 结算回跳 / 支付通知地址都靠它拼，必给 |
| `NEXT_PUBLIC_SUPPORT_EMAIL` 等其余 `NEXT_PUBLIC_*` | **构建期** | 全集见 `docker-compose.yml` 的 `x-next-public-args`；没配就是空 |
| `DATABASE_URL` | 运行期 | 构建期给的是占位值（`src/db/index.ts` 模块顶层要查它，缺了构建炸；`pg.Pool` 懒连接，占位值不会真连） |
| `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL` | 运行期 | 同上，构建期占位 |
| 微信 / 支付宝 / R2 / Upstash / Inngest / AI 各 key | 运行期 | 全走 `.env`（compose `env_file`） |
| `CRON_SECRET` | 运行期 | cron 边车跟 `/api/jobs/credits/expire` 之间对暗号用 |
| Shopify 地址 / 客服二维码 / Tawk | 后台配置优先 | 真理源在 DB（`site_setting`），`NEXT_PUBLIC_*` 只是兜底档 —— 跟非 Docker 部署一个口径 |

**密钥纪律不变**：只进服务器上的 `.env`，绝不进仓库、绝不进镜像、绝不进聊天。

### 文件型的密钥变量

微信支付支持 `WECHAT_PAY_PRIVATE_KEY_PATH` / `WECHAT_PAY_PLATFORM_CERT_DIR`
（从磁盘读文件）。容器里**优先用字符串型**变量（`WECHAT_PAY_PRIVATE_KEY` /
`WECHAT_PAY_PUBLIC_KEY` + `WECHAT_PAY_PUBLIC_KEY_ID`）—— 往 `.env` 里贴 PEM
就行。真要用文件，compose 里给服务挂一个 volume，路径指进容器。

## 数据库迁移 —— tools profile

迁移**永远由工作室自己跑**（这条规矩不因为 Docker 而变）。`tools` 这个
service 带 devDeps + 源码，跑完即走、不常驻：

```bash
# 先看「我连的是哪个库」+ 列出漂移和该跑哪几条迁移（按顺序）
docker compose run --rm tools pnpm schema:check

# 按它给的清单跑，例如：
docker compose run --rm tools pnpm migrate:apply-print-order-idempotency

# 支付沙箱自检也在这儿（要连 DB 读 payment_setting）
docker compose run --rm tools pnpm payment:check-sandbox
```

`.env` 里的 `DATABASE_URL` 是哪个库，tools 就连哪个库 —— 跟线上一致就行。
（「连错库跟跑成功长得一模一样」的教训见 CLAUDE.md「迁移前先看我连的是
哪个库」；`schema:check` 每次都先打库身份。）

## 定时任务（cron 边车）

原来 Vercel Cron 负责的积分过期（`POST /api/jobs/credits/expire`），Docker
部署后由 `cron` 服务顶上：每隔 `CRON_INTERVAL_MIN` 分钟（默认 60）打一次，
带 `Authorization: Bearer <CRON_SECRET>`。`.env` 里没配 `CRON_SECRET` 的话
cron 容器会**直接退出报错**（打过去也是 401，没意义）。

Inngest / 各支付通道的 webhook 不需要本地任何东西 —— 它们是**平台回调公网
地址**（`https://<域名>/api/webhooks/...`、`/api/inngest`），只要域名解析到
这台服务器、TLS 由前置的 Nginx / Caddy 终结即可。

## 镜像里守着的那几道闸（改 Dockerfile 前先读）

1. **pnpm 补丁必须走 pnpm 装** —— `patches/` 里那两条 `@sellbase` 的
   `require(esm)` 补丁由 pnpm 自动应用，`deps` 阶段用的是 pinned 的
   `pnpm@10.18.0`。换包管理器 = 补丁没打 = 运行时炸。
2. **`@resvg` 的兜底拷贝** —— resvg 的原生二进制走「平台包动态 require」，
   node-file-trace 不一定追得进 standalone。`build` 阶段把 pnpm 虚拟商店里
   `@resvg` 的整个邻域实拷（`cp -rL`）进 standalone。**别删那段**，删了
   小程序图片归一化那条路（SVG 光栅化）会在运行时炸。
3. **runner 层的出厂自检** —— `node -e require(...)` 逐个验
   `@resvg/resvg-js / jimp / image-type / pino / @aws-sdk/* / ws` 真的在
   standalone 里（那一层没有全量 node_modules，藏不住）。将来加了新的
   `serverExternalPackages`，记得把名字补进那个数组。
4. **`node:22-slim`** —— Next 16 要求 Node ≥ 20；原生依赖（resvg / sharp）
   在 `deps` 阶段装的是 Linux gnu 版。

## 常见坑

| 症状 | 原因 / 解法 |
|---|---|
| 构建挂掉，日志有 `JS heap out of memory` | 构建机内存不够 —— `NODE_OPTIONS=--max-old-space-size=3072` 已经写死在 build 阶段了，机器本身要给得起 4GB+ |
| 改了 `.env` 里的 `NEXT_PUBLIC_*` 没生效 | 这些是构建期内联的 —— 重新 `docker compose build` |
| runner 自检那步失败 `standalone 缺依赖: …` | 新加的 `serverExternalPackages` 没被 trace 进 standalone —— 把包名补进 Dockerfile 里那个 `require` 数组，必要时照 `@resvg` 那样加一段兜底拷贝 |
| cron 容器起来就退 | `.env` 里没配 `CRON_SECRET` |
| 支付回调收不到、订单永远 unpaid | 公网地址 / TLS / 回调登记那一套跟非 Docker 部署完全一样 —— 见 CLAUDE.md「支付宝主动查单兜底」和「上线清单」 |
| 容器健康检查一直不绿 | `docker compose logs app` 看启动报错；健康检查打的是免鉴权的 `GET /api/jobs/credits/expire`，连它都 404 说明路由没起来 |
| 在 **Windows** 上手动 `pnpm build` 报 `EINVAL: copyfile …[externals]_node:…` | 那是有人把 `output: "standalone"` 在 Windows 上打开了 —— next.config.mjs 里的平台开关就是防这个的（Turbopack 的 chunk 文件名带冒号，Windows 文件名不允许）。Windows 本地构建不需要 standalone |

## 低内存服务器：在别的机器上构建、目标机只跑（2026-12-03 实测）

深圳那台 ECS（1.8G 内存）**跑不动 `next build`**——3G 堆 + swap 不是慢，是
活锁：机器被换页压死，SSH / 云助手全无响应，只能控制台强制重启。正确姿势：

```
① 构建机（内存 ≥4G；我们用的是 HK 那台 k8s master，nerdctl 现成）：
     nerdctl build --target runner <NEXT_PUBLIC build args> -t mooncoda-app:runner .
   ⚠️ 必须显式 --target runner —— Dockerfile 最后一个 stage 是 tools
   （CMD 是 sleep infinity），不指定 target 默认构建最后一个 stage，
   产出的镜像跑起来就是个睡觉的容器（实测踩过）。
     nerdctl save mooncoda-app:runner | gzip > runner.tar.gz   # ~127M

② 搬运：HK↔境内直连只有 KB/s 级（跨境公网被限）；
   经本机代理中转（~4MB/s）：
     scp -o "ProxyCommand=connect -H 127.0.0.1:7897 %h %p" build机:runner.tar.gz .
     scp runner.tar.gz 深圳机:/root/

③ 目标机：docker load -i runner.tar.gz \
     && docker tag mooncoda-app:runner mooncoda-app:latest \
     && docker compose up -d --no-build
```

### standalone 追踪的三条实测结论（改 Dockerfile / next.config 前先读）

1. **node-file-trace 会把 externals 以 pnpm 符号链接形式放进 standalone，
   但顶层链接建不建看心情**（实测：pino 有、jimp / image-type 没有），
   还可能只拷骨架不拷 `dist` 内容 —— externals 在运行时静默炸。
2. **纯 JS 的包别 externalize**：jimp / image-type 2026-12-03 起从
   `serverExternalPackages` 里拿掉了，让 Turbopack 打进 server chunk ——
   bundling 是确定性的，externalize 只省一点冷启动，换来一个静默炸点。
3. **原生二进制（@resvg）必须 external + 实拷**：Dockerfile 里那段
   `rm -rf + cp -rL` 从 pnpm 虚拟商店把 @resvg 邻域（本体 + Linux 平台包）
   拷进 standalone，别删。runner 层的出厂自检（require 数组）守着这些 ——
   加新的 `serverExternalPackages` 时记得把名字补进去。

## 跟 Vercel 部署的差异清单

- **cron**：Vercel Cron → 本仓库的 cron 边车。
- **`maxDuration`**：Vercel 按函数超时；容器里没有 10s/60s 那道闸，长时间
  的 AI 路由不会被平台掐（但也别真让它跑无限长 —— 前置 Nginx 记得配
  `proxy_read_timeout`）。
- **环境变量快照**：Vercel 的「改变量要重新部署才生效」在容器里等价于
  「改 `.env` 要 `docker compose up -d` 重建容器」；`NEXT_PUBLIC_*` 则是
  重新 build。
