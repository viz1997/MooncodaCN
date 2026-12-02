/**
 * GET /api/admin/shop-effect-records/image —— 商城生图记录的原图 / 结果图代理
 *
 * 2026-12-02 新增。记录与图片都在对方项目里：
 *
 * - 列表接口返回的是**相对路径 + 签名 token**（`/v1/effect/<id>?token=...`）
 * - 浏览器直接访问会跨域、跨域名，而且对方的服务地址可能根本不在公网
 *
 * ⇒ 这里由**本站服务端**去取，再把字节流回给浏览器。下载也走同一条路由
 * （`download=1` ⇒ `Content-Disposition: attachment`），所以浏览器只需要
 * 认本站的域名。
 *
 * ## 只放行两条路径
 *
 * `path` 参数**不是任意 URL** —— 必须是 `/v1/effect/...` 或 `/v1/image/...`
 * 且带 `token`（见 `isAllowedUpstreamPath`）。否则这个端点就变成了一个
 * 能访问任意地址的代理（SSRF）。
 *
 * ## 只有管理员能看
 *
 * 图片是工作室的运营数据，不是公开资源 —— 跟后台其他页面一样要 admin。
 */

import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";

import {
  isAllowedUpstreamPath,
  resolveUpstreamUrl,
} from "@/features/shop-effect-records/lib/normalize";
import { getResolvedShopAdminSettings } from "@/features/shop-effect-records/lib/settings-store";
import { withApiLogging } from "@/lib/api-logger";
import { auth } from "@/lib/auth";

export const runtime = "nodejs";
/** 大图 / 慢网络，30s 够 */
export const maxDuration = 30;

function extensionFor(contentType: string): string {
  if (contentType.includes("jpeg")) return "jpg";
  if (contentType.includes("webp")) return "webp";
  if (contentType.includes("gif")) return "gif";
  if (contentType.includes("avif")) return "avif";
  return "png";
}

async function handle(request: NextRequest) {
  // ---- 管理员鉴权 ----
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return NextResponse.json(
      { success: false, error: "未登录", code: "UNAUTHORIZED" },
      { status: 401 }
    );
  }
  if (session.user.role !== "admin") {
    return NextResponse.json(
      { success: false, error: "无管理员权限", code: "FORBIDDEN" },
      { status: 403 }
    );
  }

  const settings = await getResolvedShopAdminSettings();
  if (!settings.configured) {
    return NextResponse.json(
      { success: false, error: "商城后端未配置", code: "NOT_CONFIGURED" },
      { status: 503 }
    );
  }

  const upstreamPath = request.nextUrl.searchParams.get("path") ?? "";
  if (!isAllowedUpstreamPath(upstreamPath)) {
    return NextResponse.json(
      { success: false, error: "图片地址不合法", code: "INVALID_PATH" },
      { status: 400 }
    );
  }

  const upstreamUrl = resolveUpstreamUrl(settings.apiBase, upstreamPath);
  if (!upstreamUrl) {
    return NextResponse.json(
      { success: false, error: "图片地址不合法", code: "INVALID_PATH" },
      { status: 400 }
    );
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: "GET",
      // 图片路径自带访问 token，不需要管理员 Token 头
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return NextResponse.json(
      { success: false, error: "连不上商城后端", code: "UPSTREAM_ERROR" },
      { status: 502 }
    );
  }

  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { success: false, error: "图片取不到", code: "UPSTREAM_ERROR" },
      { status: 502 }
    );
  }

  const upstreamType = upstream.headers.get("content-type") ?? "";
  // 只回图片 / 二进制 —— 不让上游的 text/html 以本站域名渲染（XSS 面）
  const contentType = upstreamType.startsWith("image/")
    ? upstreamType
    : "application/octet-stream";

  const download = request.nextUrl.searchParams.get("download") === "1";
  const filename = `shop-effect.${extensionFor(contentType)}`;

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": download
        ? `attachment; filename="${filename}"`
        : "inline",
    },
  });
}

export const GET = withApiLogging(handle);
