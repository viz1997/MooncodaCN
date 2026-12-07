# 商城站 k8s 部署（阿里云 ECS 上的集群）

这套把 Next.js 商城站部署到工作室自己的 k8s 集群（master = 阿里云 ECS
`47.85.204.145`，`mooncoda` 命名空间，跟 figcloud / tdgen / shopify 同住）。
Docker 镜像跟 docker-compose 那条路**共用同一个 Dockerfile**（standalone）。

## 文件

| 文件 | 作用 |
|---|---|
| `40-deployment.yaml` | Deployment（1 副本，envFrom Secret `web-env`，探针走免鉴权 GET `/api/jobs/credits/expire`，2Gi limit） |
| `50-service.yaml` | ClusterIP Service（80 → 容器 3000） |
| `60-ingress.yaml` | `aimake3d.com` + `aimake3d-tls` 证书（阿里云 SSL 证书，**要自己放进集群**，见下面「域名 / 证书」一节） |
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

## 域名 / 证书（阿里云）

域名解析在**阿里云云解析**（不在 Cloudflare），加一条 A 记录：

```
主机记录   @
记录类型   A
记录值     47.85.204.145
```

前面**没有 CDN 终止 TLS**，集群得自己出证书 ⇒ ingress 要一张**含
`aimake3d.com` 的证书**。在阿里云 SSL 证书控制台签发 / 下载「Nginx」格式
（两个文件：`fullchain.pem` + `privkey.pem`），然后：

```bash
kubectl -n mooncoda create secret tls aimake3d-tls \
  --cert=fullchain.pem --key=privkey.pem
```

`60-ingress.yaml` 的 `secretName` 就是 `aimake3d-tls`。集群里现成的
`mooncoda-tls` 是 `*.mooncoda.com` 泛证书，**盖不住这个域名**。

解析生效后：

```bash
curl --resolve aimake3d.com:443:47.85.204.145 https://aimake3d.com/
```

## 换域名 / 临时用子域

- 换子域：改 `60-ingress.yaml` 的两处 host + 在云解析加对应记录。集群里现成的
  `mooncoda-tls` 是 `*.mooncoda.com` 泛证书，换回子域可以直接用。
- 换成别的根域 ⇒ 证书也得跟着换一张（见上面 `aimake3d-tls` 那一段）。
- **别只改 ingress** —— `NEXT_PUBLIC_APP_URL` / `BETTER_AUTH_URL` 也得跟着改，
  否则浏览器会把认证请求打到旧域名（线上真踩过：`get-session` 直接
  `ERR_NAME_NOT_RESOLVED`）。`NEXT_PUBLIC_*` 是构建期内联的 ⇒ 改完要重新构建
  发布（`k8s/deploy.sh` 会从 `.env` 取它当 `--build-arg`）。

## 跟 docker-compose 那套的关系

`../Dockerfile` + `../docker-compose.yml` 是「单机 docker」那条路（服务器上
装 docker compose up 就能用）；这套是「集群」那条路。**这台服务器是 k8s
节点（containerd 被 kubelet 占着），装 docker-ce 会打架 —— 用这套，别用
compose。**
