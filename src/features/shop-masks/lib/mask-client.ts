/**
 * 商城风格模板（Go `mask`）—— 服务端 HTTP client
 *
 * 走对方的固定服务 key 接口：
 *
 *   GET  /v1/mask/service/list
 *   POST /v1/mask/service/add
 *   POST /v1/mask/service/update
 *   POST /v1/mask/service/delete
 *
 * 配置由外面传进来（不读 env / DB）—— 跟生图记录那边同一个模式。
 */

import { normalizeShopMask, normalizeShopMaskList } from "./normalize";
import type { ShopMask, ShopMaskErrorCode, ShopMaskInput } from "./types";

const REQUEST_TIMEOUT_MS = 20_000;

export interface ShopMaskClientConfig {
  baseUrl: string;
  serviceKey: string;
}

export class ShopMaskError extends Error {
  constructor(
    readonly code: ShopMaskErrorCode,
    message: string
  ) {
    super(message);
    this.name = "ShopMaskError";
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function request(
  config: ShopMaskClientConfig,
  path: string,
  init?: { method: "GET" | "POST"; body?: unknown }
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      method: init?.method ?? "GET",
      headers: {
        accept: "application/json",
        "X-Effect-Service-Key": config.serviceKey,
        ...(init?.body !== undefined
          ? { "content-type": "application/json" }
          : {}),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : null,
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new ShopMaskError("TIMEOUT", "商城后端响应超时");
    }
    throw new ShopMaskError("UPSTREAM_ERROR", "连不上商城后端");
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new ShopMaskError("BAD_RESPONSE", "商城后端返回的不是 JSON");
  }

  const body = asObject(json);
  const code = Number(body.code);
  if (code !== 200) {
    if (response.status === 401 || response.status === 403) {
      throw new ShopMaskError(
        "NO_PERMISSION",
        String(body.msg ?? "") || "商城后端拒绝了请求（服务 key）"
      );
    }
    throw new ShopMaskError(
      "UPSTREAM_ERROR",
      String(body.msg ?? "") || "商城后端返回失败"
    );
  }
  return body.data;
}

export async function listShopMasks(
  config: ShopMaskClientConfig
): Promise<ShopMask[]> {
  const data = await request(config, "/v1/mask/service/list");
  return normalizeShopMaskList(data);
}

export async function saveShopMask(
  config: ShopMaskClientConfig,
  input: ShopMaskInput
): Promise<ShopMask> {
  const path = input.id ? "/v1/mask/service/update" : "/v1/mask/service/add";
  const data = await request(config, path, {
    method: "POST",
    body: input,
  });
  const mask = normalizeShopMask(data);
  if (!mask) {
    throw new ShopMaskError("BAD_RESPONSE", "商城后端没有返回保存后的模板");
  }
  return mask;
}

export async function deleteShopMask(
  config: ShopMaskClientConfig,
  id: string
): Promise<void> {
  await request(config, "/v1/mask/service/delete", {
    method: "POST",
    body: { id },
  });
}
