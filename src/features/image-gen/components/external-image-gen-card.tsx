"use client";

/**
 * 生图工作台 → 代理商管理 入口（紧凑 Popover）
 *
 * 给工作台用户一个去处：代理商管理那块在哪儿、代理商怎么拿到自己的入口。
 *
 * ⚠️ **2026-12-01 改口** —— 这个 Popover 原来写着「免登录 · 分享给合作伙伴」，
 * 指的是 `/{locale}/image-gen`；但那一页 2026-11-19 搬回来时加了登录门槛
 * （代理商进不去），说「免登录」是**错的**。
 *
 * 现在的口径：
 * - 代理商的免登录链接在**后台 → 代理商管理**里按代理商生成
 *   （`/{locale}/ext/<代理商 id>`），那才是发给代理商的东西；
 * - 本 Popover 指向的这一条是**工作室自己看的**（要登录）。
 */

import { Copy, ExternalLink, Globe } from "lucide-react";
import { useParams } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export function ExternalImageGenCard() {
  const params = useParams<{ locale: string }>();
  const locale = params?.locale ?? "zh";
  const href = `/${locale}/image-gen`;

  const handleCopy = async () => {
    if (typeof window === "undefined") return;
    const absoluteUrl = `${window.location.origin}${href}`;
    try {
      await navigator.clipboard.writeText(absoluteUrl);
      toast.success("已复制生图页链接");
    } catch {
      toast.error("复制失败，请手动复制");
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          title="代理商管理 · 入口说明"
        >
          <Globe className="h-3.5 w-3.5 mr-1" />
          代理商管理
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" className="w-64 space-y-2">
        <div className="space-y-0.5">
          <p className="text-sm font-medium leading-tight">代理商入口</p>
          <p className="text-[10px] text-muted-foreground leading-tight">
            代理商的免登录链接在「后台 → 代理商管理」里按代理商生成
          </p>
        </div>
        <div className="space-y-0.5">
          <p className="text-[10px] text-muted-foreground leading-tight">
            下面这一条是工作室自己看的（需登录）
          </p>
          <div className="rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[10px] break-all text-muted-foreground">
            {href}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleCopy}
            className="h-7 flex-1 text-xs"
          >
            <Copy className="h-3 w-3 mr-1" />
            复制链接
          </Button>
          <Button asChild size="sm" className="h-7 flex-1 text-xs">
            <a href={href} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="h-3 w-3 mr-1" />
              打开
            </a>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
