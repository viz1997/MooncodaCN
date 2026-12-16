import { siteConfig } from "@/config";

/**
 * ICP 备案号链接 —— 挂在页脚
 *
 * 国内站点的备案号需要展示并链接到工信部备案系统，所以统一走这里，
 * 避免各个页脚各写一份地址 / rel 属性。
 */
export function IcpFiling({ className }: { className?: string }) {
  return (
    <a
      href={siteConfig.icpUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      {siteConfig.icpNumber}
    </a>
  );
}
