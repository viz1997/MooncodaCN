/**
 * 网盘链接（2026-12-13）
 *
 * 宠物页**不再托管**相册 / 视频 / 音频 —— 媒体留在主人自己的网盘，页面只摆
 * 一条能点开的链接。这样带宽、存储、内容审核都不归我们管。
 *
 * ## 白名单
 *
 * 公开页上的链接是给**捡到宠物的人**点的，不能变成一个任意跳板 —— 只认常见
 * 网盘 / NAS 分享的域名（按 hostname 后缀匹配，`pan.baidu.com` 也放过
 * `www.pan.baidu.com`）。NAS 认飞牛 fnOS（`*.fnnas.net`）、群晖（`gofile.me`）
 * 和威联通（`myqnapcloud.com`）。
 *
 * ## 能直接展示的链接（2026-12-14）
 *
 * 网盘**分享页**（`/s/xxx`）的内容第三方页面拿不到 —— 飞牛 / 群晖那一类要
 * 按分享会话签一串头（`auth` / `authx`），百度 / 阿里 / 夸克干脆没有公开接口。
 * 所以页面只对**直链**做内联渲染：地址本身就是一个图片 / 视频文件时直接画出来，
 * 其余仍然是「点一下跳过去」的卡片。
 *
 * 直链也**必须过白名单** —— 公开页不能变成任意第三方图片的宿主（访客的 IP
 * 会漏给那个主机），所以这里只认白名单主机上的直链。
 *
 * 纯函数、零依赖（不 import 任何东西）⇒ 客户端、服务端、单测都能用。
 */

/** 一条网盘链接最多存多少条 */
export const MAX_PET_LINKS = 8;

export const PET_LINK_TITLE_MAX = 40;
export const PET_LINK_URL_MAX = 500;

type NetdiskPlatform = {
  /** 展示名（品牌名，中英站一致） */
  name: string;
  /** 认的域名（后缀匹配） */
  hosts: string[];
};

const NETDISK_PLATFORMS: NetdiskPlatform[] = [
  { name: "百度网盘", hosts: ["pan.baidu.com", "yun.baidu.com"] },
  { name: "阿里云盘", hosts: ["alipan.com", "aliyundrive.com"] },
  { name: "夸克网盘", hosts: ["pan.quark.cn"] },
  { name: "123 云盘", hosts: ["123pan.com", "123684.com", "123865.com"] },
  { name: "腾讯微云", hosts: ["weiyun.com"] },
  { name: "迅雷云盘", hosts: ["pan.xunlei.com"] },
  { name: "天翼云盘", hosts: ["cloud.189.cn"] },
  { name: "移动云盘", hosts: ["caiyun.139.com"] },
  { name: "坚果云", hosts: ["jianguoyun.com"] },
  // NAS 自带的分享域名（2026-12-14）：飞牛 fnOS / 群晖 / 威联通
  { name: "飞牛 NAS", hosts: ["fnnas.net"] },
  { name: "群晖 NAS", hosts: ["gofile.me"] },
  { name: "威联通 NAS", hosts: ["myqnapcloud.com"] },
  { name: "OneDrive", hosts: ["onedrive.live.com", "1drv.ms"] },
  { name: "Google Drive", hosts: ["drive.google.com"] },
  { name: "Dropbox", hosts: ["dropbox.com"] },
];

function hostOf(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
}

/** 这条链接是哪家网盘（不认识返回 null） */
export function netdiskPlatformOf(raw: string): string | null {
  const host = hostOf(raw);
  if (!host) return null;
  for (const platform of NETDISK_PLATFORMS) {
    if (
      platform.hosts.some(
        (allowed) => host === allowed || host.endsWith(`.${allowed}`)
      )
    ) {
      return platform.name;
    }
  }
  return null;
}

/** 只收 http / https 的常见网盘链接 */
export function isNetdiskUrl(raw: string): boolean {
  return netdiskPlatformOf(raw) !== null;
}

/**
 * 归一化成可存的地址（去空格 + `new URL` 规范化）；不是网盘链接返回 null。
 *
 * 存规范化之后的地址，渲染时直接用 —— 不在这里丢原始输入，避免
 * 「校验过的字符串」和「存下来的字符串」不是同一个。
 */
export function normalizeNetdiskUrl(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > PET_LINK_URL_MAX) return null;
  if (!isNetdiskUrl(trimmed)) return null;
  try {
    return new URL(trimmed).href;
  } catch {
    return null;
  }
}

/** 页面可以直接画出来的媒体类型（`null` = 只能当卡片链接） */
export type NetdiskMediaKind = "image" | "video";

/** 认扩展名就够 —— 不认 `image/svg+xml`（SVG 里可以带脚本） */
const IMAGE_EXTS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
  "avif",
  "bmp",
  "apng",
]);

const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "m4v", "ogv"]);

/** `/s/a/photo.JPG` → `jpg`（最后一个点之后；隐藏文件 / 没有点返回空串） */
function extensionOf(pathname: string): string {
  const slash = pathname.lastIndexOf("/");
  const name = slash >= 0 ? pathname.slice(slash + 1) : pathname;
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

/**
 * 这条链接能不能**直接内联渲染**（图片 / 视频直链）。
 *
 * 只认白名单主机上的直链：
 * - 路径扩展名是图片 / 视频常见格式；
 * - OneDrive 的分享短链 `1drv.ms/i/…`（图片）/ `/v/…`（视频）；
 * - Google Drive 的 `/uc?export=view|download`。
 *
 * 判断错了也没有副作用 —— 宿主页面 `<img>` / `<video>` 加载失败会退回卡片。
 */
export function netdiskMediaKind(raw: string): NetdiskMediaKind | null {
  if (!isNetdiskUrl(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }

  const ext = extensionOf(url.pathname);
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const path = url.pathname.toLowerCase();

  // OneDrive：/i/ 是图片分享，/v/ 是视频分享（302 到 *.livefilestore.com 的直出地址）
  if (host === "1drv.ms" || host.endsWith(".1drv.ms")) {
    if (path.startsWith("/i/")) return "image";
    if (path.startsWith("/v/")) return "video";
  }

  // Google Drive：/uc?export=view|download&id=… 才是直出，/file/d/… 是网页
  if (host === "drive.google.com" || host.endsWith(".drive.google.com")) {
    const exp = (url.searchParams.get("export") ?? "").toLowerCase();
    if (path === "/uc" && (exp === "view" || exp === "download")) {
      return "image";
    }
  }

  return null;
}
