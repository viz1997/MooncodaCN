// 定时任务边车 —— 跑在跟应用同一个镜像里（compose 的 cron 服务）。
//
// 干的事：每隔 CRON_INTERVAL_MIN 分钟打一轮后台任务接口：
//   1. /api/jobs/credits/expire     积分批次过期
//   2. /api/jobs/orders/advance     生图订单（promptOrder）在途推进
//   3. /api/jobs/image-jobs/advance image-gen 任务（imageJob）在途推进
//
// 原来这一档是 Vercel Cron 做的（vercel.json 的 crons），搬到 Docker 部署
// 之后没有 Vercel 了，由这个边车顶上 —— 认证口径跟路由里的约定一致：
// Authorization: Bearer <CRON_SECRET>。
//
// 2026-12-09：从「只打积分过期」扩成**多目标**。
// `/image-gen` 的任务是「提交 → 前端轮询推进」两段式，用户关掉页面之后
// 没人推进 ⇒ 上游已出图、任务却停在 processing ⇒ 用户看到「生成超时」。
// 第 3 个目标就是那个兜底（上游那单实测要 4~5 分钟，比前端 5 分钟超时还紧）。
//
// 环境变量：
//   CRON_TARGETS       逗号分隔的完整地址列表（优先）
//   CRON_TARGET        单个地址（旧变量，兼容；CRON_TARGETS 没配时用它）
//   CRON_SECRET        必填 —— 跟应用同一个值（各接口都验它）
//   CRON_INTERVAL_MIN  间隔（分钟，默认 2）
const DEFAULT_TARGETS = [
  "http://app:3000/api/jobs/credits/expire",
  "http://app:3000/api/jobs/orders/advance",
  "http://app:3000/api/jobs/image-jobs/advance",
];
const targets = (
  process.env.CRON_TARGETS ??
  process.env.CRON_TARGET ??
  DEFAULT_TARGETS.join(",")
)
  .split(",")
  .map((t) => t.trim())
  .filter(Boolean);

const secret = process.env.CRON_SECRET;
const intervalMin = Number(process.env.CRON_INTERVAL_MIN ?? 2);

if (!secret) {
  console.error(
    "[cron] CRON_SECRET 没配 —— 各 /api/jobs/* 接口会 401，这个边车没有意义。把 CRON_SECRET 写进 .env 再起来。",
  );
  process.exit(1);
}
if (!Number.isFinite(intervalMin) || intervalMin <= 0) {
  console.error(`[cron] CRON_INTERVAL_MIN 不是正数：${process.env.CRON_INTERVAL_MIN}`);
  process.exit(1);
}

/**
 * 打一轮所有目标。单个失败只记日志不退出 —— app 重启的窗口期里失败是
 * 预期内的，下一轮接着来。
 */
async function tick() {
  const at = new Date().toISOString();
  for (const target of targets) {
    try {
      const res = await fetch(target, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}` },
      });
      const body = await res.text();
      console.log(
        `[cron] ${at} ${res.status} POST ${target} ${body.slice(0, 200)}`,
      );
    } catch (err) {
      console.error(
        `[cron] ${at} 请求失败 ${target}（app 可能还没起来，下一轮再试）：${String(err)}`,
      );
    }
  }
}

await tick();
setInterval(tick, intervalMin * 60_000);
