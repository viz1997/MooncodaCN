import { describe, expect, it } from "vitest";

import {
  isNetdiskUrl,
  MAX_PET_LINKS,
  netdiskMediaKind,
  netdiskPlatformOf,
  normalizeNetdiskUrl,
  PET_LINK_TITLE_MAX,
  PET_LINK_URL_MAX,
} from "@/features/nfc-pet/lib/netdisk";

/**
 * 网盘链接白名单（2026-12-13）
 *
 * 宠物页不托管相册 / 视频 / 音频，只显示主人自己的网盘链接 —— 公开页上的
 * `<a>` 不能变成任意跳板，所以只认常见网盘的域名。
 */

describe("netdiskPlatformOf", () => {
  it("常见网盘都认得出来", () => {
    expect(netdiskPlatformOf("https://pan.baidu.com/s/1abc")).toBe("百度网盘");
    expect(netdiskPlatformOf("https://www.aliyundrive.com/s/abc")).toBe(
      "阿里云盘"
    );
    expect(netdiskPlatformOf("https://alipan.com/s/abc")).toBe("阿里云盘");
    expect(netdiskPlatformOf("https://pan.quark.cn/s/abc")).toBe("夸克网盘");
    expect(netdiskPlatformOf("https://www.123pan.com/s/abc")).toBe("123 云盘");
    expect(netdiskPlatformOf("https://share.weiyun.com/abc")).toBe("腾讯微云");
    expect(netdiskPlatformOf("https://1drv.ms/u/s!abc")).toBe("OneDrive");
    expect(netdiskPlatformOf("https://drive.google.com/file/d/abc")).toBe(
      "Google Drive"
    );
    expect(netdiskPlatformOf("https://www.dropbox.com/s/abc")).toBe("Dropbox");
  });

  it("NAS 自带分享也能贴（飞牛 fnOS / 群晖 / 威联通）", () => {
    expect(
      netdiskPlatformOf("https://share.fnnas.net/s/4d720b1f29e841259a")
    ).toBe("飞牛 NAS");
    expect(netdiskPlatformOf("https://gofile.me/6AbCd/xyz")).toBe("群晖 NAS");
    expect(netdiskPlatformOf("https://abc.myqnapcloud.com/s/1")).toBe(
      "威联通 NAS"
    );
    // 伪装的域名仍然不认
    expect(netdiskPlatformOf("https://fnnas.net.evil.com/s/1")).toBeNull();
    expect(
      netdiskPlatformOf("https://share.fnnas.net.evil.com/s/1")
    ).toBeNull();
  });

  it("子域名也认（后缀匹配），但不是白名单的一律不认", () => {
    expect(netdiskPlatformOf("https://sub.pan.baidu.com/s/1")).toBe("百度网盘");
    expect(netdiskPlatformOf("https://example.com/s/1")).toBeNull();
    // 后缀伪装：evil-pan.baidu.com 是 baidu.com 的子域，但不在名单里
    expect(netdiskPlatformOf("https://evil-pan.baidu.com/s/1")).toBeNull();
    // 把白名单域名放在路径 / 查询里不算
    expect(
      netdiskPlatformOf("https://example.com/?u=pan.baidu.com")
    ).toBeNull();
    expect(netdiskPlatformOf("not a url")).toBeNull();
    expect(netdiskPlatformOf("")).toBeNull();
  });

  it("只收 http / https", () => {
    expect(netdiskPlatformOf("ftp://pan.baidu.com/s/1")).toBeNull();
    expect(netdiskPlatformOf("javascript:alert(1)")).toBeNull();
    expect(netdiskPlatformOf("file:///etc/passwd")).toBeNull();
  });
});

describe("normalizeNetdiskUrl", () => {
  it("去空格 + 规范化", () => {
    expect(normalizeNetdiskUrl("  https://pan.baidu.com/s/1abc  ")).toBe(
      "https://pan.baidu.com/s/1abc"
    );
    // 裸域名会被补上末尾斜杠（new URL 的行为）
    expect(normalizeNetdiskUrl("https://pan.baidu.com")).toBe(
      "https://pan.baidu.com/"
    );
  });

  it("不是网盘 / 空 / 超长都返回 null", () => {
    expect(normalizeNetdiskUrl("https://example.com/x")).toBeNull();
    expect(normalizeNetdiskUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeNetdiskUrl("")).toBeNull();
    expect(normalizeNetdiskUrl(null)).toBeNull();
    expect(normalizeNetdiskUrl(undefined)).toBeNull();
    expect(
      normalizeNetdiskUrl(
        `https://pan.baidu.com/${"a".repeat(PET_LINK_URL_MAX)}`
      )
    ).toBeNull();
  });

  it("存的地址一定是校验过的那个（不会存原始输入）", () => {
    const normalized = normalizeNetdiskUrl("https://pan.baidu.com/s/1abc");
    expect(normalized).not.toBeNull();
    expect(isNetdiskUrl(normalized!)).toBe(true);
  });
});

describe("常量", () => {
  it("条数 / 长度上限有明确的值", () => {
    expect(MAX_PET_LINKS).toBe(8);
    expect(PET_LINK_TITLE_MAX).toBe(40);
    expect(PET_LINK_URL_MAX).toBe(500);
  });
});

describe("netdiskMediaKind（直链才内联）", () => {
  it("图片 / 视频扩展名认得出来（大小写无关、查询串不算）", () => {
    expect(netdiskMediaKind("https://pan.baidu.com/s/1abc/photo.JPG")).toBe(
      "image"
    );
    expect(netdiskMediaKind("https://www.dropbox.com/s/abc/pic.png?dl=1")).toBe(
      "image"
    );
    expect(
      netdiskMediaKind("https://www.dropbox.com/s/abc/clip.mp4?dl=1")
    ).toBe("video");
    expect(netdiskMediaKind("https://1drv.ms/u/s!abc/clip.MOV")).toBe("video");
  });

  it("OneDrive / Google Drive 的直出形态", () => {
    expect(netdiskMediaKind("https://1drv.ms/i/s!AnExample")).toBe("image");
    expect(netdiskMediaKind("https://1drv.ms/v/s!AnExample")).toBe("video");
    // /u/ 是普通文件分享页，拿不到直出
    expect(netdiskMediaKind("https://1drv.ms/u/s!AnExample")).toBeNull();
    expect(
      netdiskMediaKind("https://drive.google.com/uc?export=view&id=abc")
    ).toBe("image");
    expect(
      netdiskMediaKind("https://drive.google.com/uc?export=download&id=abc")
    ).toBe("image");
    // /file/d/… 是网页，不是直链
    expect(
      netdiskMediaKind("https://drive.google.com/file/d/abc/view")
    ).toBeNull();
  });

  it("分享页 / 普通链接不是直链（只能当卡片）", () => {
    expect(
      netdiskMediaKind("https://share.fnnas.net/s/4d720b1f29e841259a")
    ).toBeNull();
    expect(netdiskMediaKind("https://pan.baidu.com/s/1abc")).toBeNull();
    expect(netdiskMediaKind("https://pan.quark.cn/s/abc")).toBeNull();
    // 扩展名只在查询串里不算
    expect(
      netdiskMediaKind("https://pan.baidu.com/s/1?f=photo.jpg")
    ).toBeNull();
  });

  it("白名单之外的主机一律不内联（公开页不当第三方图床）", () => {
    expect(netdiskMediaKind("https://example.com/a.jpg")).toBeNull();
    expect(netdiskMediaKind("https://pan.baidu.com.evil.com/a.jpg")).toBeNull();
    expect(
      netdiskMediaKind("https://share.fnnas.net.evil.com/a.png")
    ).toBeNull();
  });

  it("SVG 不内联（能带脚本）、非法输入不炸", () => {
    expect(netdiskMediaKind("https://pan.baidu.com/s/1/icon.svg")).toBeNull();
    expect(netdiskMediaKind("javascript:alert(1)")).toBeNull();
    expect(netdiskMediaKind("not a url")).toBeNull();
    expect(netdiskMediaKind("")).toBeNull();
  });
});
