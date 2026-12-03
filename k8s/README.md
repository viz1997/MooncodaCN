# 商城站 k8s 部署（阿里云 ECS 上的集群）

这套把 Next.js 商城站部署到工作室自己的 k8s 集群（master = 阿里云 ECS
`47.85.204.145`，`mooncoda` 命名空间，跟 figcloud / tdgen / shopify 同住）。
Docker 镜像跟 docker-compose 那条路**共用同一个 Dockerfile**（standalone）。

## 文件

| 文件 | 作用 |
|---|---|
| `40-deployment.yaml` | Deployment（1 副本，envFrom Secret `web-env`，探针走免鉴权 GET `/api/jobs/credits/expire`，2Gi limit） |
| `50-service.yaml` | ClusterIP Service（80 → 容器 3000） |
| `60-ingress.yaml` | `shop.mooncoda.com` + 现成的泛证书 `mooncoda-tls`（`*.mooncoda.com`） |
| `deploy.sh` | master 上跑：nerdctl 构建 → 推 registry（失败降级 `ctr -n k8s.io import`）→ apply → 滚动 |

**Secret 不进仓库** —— `web-env` 由 `deploy.sh` 从仓库根的 `.env` 现场生成
（`kubectl create secret --from-env-file`）。

## 部署（一次性铺垫之后就是一条命令）

```bash
# ① 代码上服务器：bundle → scp → clone（服务器不直连 GitHub）
git bundle create /tmp/web.bundle main
scp /tmp/web.bundle root@47.85.204.145:/root/
ssh root@47.85.204.145 'git clone /root/web.bundle /root/web'

# ② .env 放到 /root/web/.env（运行期密钥；NEXT_PUBLIC_* 同时当构建参数用）
#    注意：值的引号要去掉（k8s from-env-file 不剥引号）

# ③ 构建发布
ssh root@47.85.204.145 'cd /root/web && ./k8s/deploy.sh'
```

## DNS（让公网能访问）

在 mooncoda.com 的 DNS 里加一条：

```
shop.mooncoda.com.    A    47.85.204.145
```

加完即生效（证书是 `*.mooncoda.com` 泛域名，不用新签）。DNS 生效前可以
`curl --resolve shop.mooncoda.com:443:47.85.204.145 https://shop.mooncoda.com/` 先验。

## 换域名 / 上 aimake3d.com

- 换子域：改 `60-ingress.yaml` 的两处 host + 加 DNS。
- 上 `aimake3d.com`：先解决 Cloudflare 那边的 402，再在 CF 把域名指到
  `47.85.204.145`（CF 代理开着就回源 HTTP，或 DNS-only + 给 ingress 配
  aimake3d.com 的证书——泛证书只盖 `*.mooncoda.com`）。

## 跟 docker-compose 那套的关系

`../Dockerfile` + `../docker-compose.yml` 是「单机 docker」那条路（服务器上
装 docker compose up 就能用）；这套是「集群」那条路。**这台服务器是 k8s
节点（containerd 被 kubelet 占着），装 docker-ce 会打架 —— 用这套，别用
compose。**
