#!/usr/bin/env bash
# =============================================================================
# k8s/deploy.sh —— 在 master（阿里云 ECS 47.85.204.145）上构建并发布商城站。
# 跟 /root/mooncada/gobuild.sh（figcloud 那套）一个路子：nerdctl 构建 →
# 推 registry.mooncoda.com，推不上去降级 ctr -n k8s.io import → kubectl 滚动。
#
# 用法（仓库根目录，服务器上）：
#   ./k8s/deploy.sh            # 版本号默认 v0.1.0-<时间戳>
#   ./k8s/deploy.sh v0.2.0
#
# 前置（一次性）：
#   1. 仓库已从 bundle clone 到服务器（如 /root/web）
#   2. 仓库根有 .env（运行期密钥 + NEXT_PUBLIC_* 构建参数）—— 不进 git
#   3. registry 凭据：有 /root/mooncada/deploy/k8s/25-image-pull-secret.yaml
#      就自动 nerdctl login（凭据不回显）；没有则直接走 import 降级
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."

NS=mooncoda
DEPLOYMENT=web
REGISTRY=registry.mooncoda.com/mooncoda/web
VERSION="${1:-v0.1.0-$(date +%Y%m%d%H%M%S)}"
IMAGE="${REGISTRY}:${VERSION}"
PULL_SECRET=/root/mooncada/deploy/k8s/25-image-pull-secret.yaml

# NEXT_PUBLIC_* 是构建期内联的 —— 从 .env 现取，转成 --build-arg
BUILD_ARGS=()
while IFS='=' read -r k v; do
  case "$k" in
    NEXT_PUBLIC_*) BUILD_ARGS+=(--build-arg "$k=$v") ;;
  esac
done < <(grep -E '^NEXT_PUBLIC_[A-Z_]+=' .env 2>/dev/null || true)

echo "==> nerdctl build $IMAGE（${#BUILD_ARGS[@]} 个 NEXT_PUBLIC 构建参数）"
# ⚠️ 必须显式 --target runner —— Dockerfile 最后一个 stage 是 tools（CMD 是
# sleep infinity），不指定 target 默认构建最后一个 stage，产出的镜像跑起来
# 就是个睡觉的容器（2026-12-03 实测踩过）
nerdctl build --target runner "${BUILD_ARGS[@]}" -t "$IMAGE" .

echo "==> 运行期变量 -> Secret web-env（从 .env 现场生成，不落盘 yaml）"
kubectl -n "$NS" create secret generic web-env \
  --from-env-file=.env --dry-run=client -o yaml | kubectl apply -f -

echo "==> 推镜像"
PUSHED=0
if nerdctl push "$IMAGE" 2>/tmp/web-push.err; then
  PUSHED=1
  echo "    push OK"
else
  echo "    push 失败：$(head -2 /tmp/web-push.err || true)"
  if [ -f "$PULL_SECRET" ]; then
    echo "    用 image-pull-secret 里的凭据登录再试一次（凭据不回显）"
    if kubectl get secret registry-cred -n "$NS" -o jsonpath='{.data.\.dockerconfigjson}' \
        | base64 -d | python3 -c '
import base64, json, sys
cfg = json.load(sys.stdin)
auth = cfg["auths"]["registry.mooncoda.com"]["auth"]
user, _, pw = base64.b64decode(auth).decode().partition(":")
print(f"{user}\n{pw}")
' 2>/dev/null | nerdctl login registry.mooncoda.com --password-stdin 2>/dev/null \
        && nerdctl push "$IMAGE"; then
      PUSHED=1
      echo "    push OK（登录后）"
    else
      echo "    还是推不上去 —— 降级为 ctr import"
    fi
  fi
fi
if [ "$PUSHED" != "1" ]; then
  # 降级：镜像进本机 containerd 的 k8s.io 命名空间（IfNotPresent 直接可用，
  # 但 pod 只会调度到 master —— 多副本 / 挪节点时对其它节点重复 import）
  nerdctl save "$IMAGE" | ctr -n k8s.io images import -
fi

echo "==> apply manifests + 滚动"
kubectl apply -f k8s/
kubectl -n "$NS" set image deployment/"$DEPLOYMENT" "$DEPLOYMENT=$IMAGE"
kubectl -n "$NS" rollout status deployment/"$DEPLOYMENT" --timeout=300s

echo "==> 完成：$IMAGE"
echo "    集群内冒烟：kubectl -n $NS run curl-test --rm -i --restart=Never --image=curlimages/curl -- curl -s http://web/api/jobs/credits/expire"
