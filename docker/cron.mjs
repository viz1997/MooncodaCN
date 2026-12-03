// 定时任务边车 —— 跑在跟应用同一个镜像里（compose 的 cron 服务）。
//
// 干的事：每隔 CRON_INTERVAL_MIN 分钟 POST 一次积分过期接口。
// 原来这一档是 Vercel Cron 做的（vercel.json 的 crons），搬到 Docker 部署
// 之后没有 Vercel 了，由这个边车顶上 —— 认证口径跟路由里的约定一致：
// Authorization: Bearer <CRON_SECRET>。
//
// 环境变量：
//   CRON_TARGET        要打的地址（默认走 compose 内网域名 app:3000）
//   CRON_SECRET        必填 —— 跟应用同一个值（/api/jobs/credits/expire 要验）
//   CRON_INTERVAL_MIN  间隔（分钟，默认 60）
const target = process.env.CRON_TARGET ?? "http://app:3000/api/jobs/credits/expire";
const secret = process.env.CRON_SECRET;
const intervalMin = Number(process.env.CRON_INTERVAL_MIN ?? 60);

if (!secret) {
  console.error(
    "[cron] CRON_SECRET 没配 —— /api/jobs/credits/expire 会 401，这个边车没有意义。把 CRON_SECRET 写进 .env 再起来。",
  );
  process.exit(1);
}
if (!Number.isFinite(intervalMin) || intervalMin <= 0) {
  console.error(`[cron] CRON_INTERVAL_MIN 不是正数：${process.env.CRON_INTERVAL_MIN}`);
  process.exit(1);
}

/**
 * 打一次接口。失败只记日志不退出 —— app 重启的窗口期里失败是预期内的，
 * 下一轮接着来。
 */
async function tick() {
  const at = new Date().toISOString();
  try {
    const res = await fetch(target, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    console.log(`[cron] ${at} ${res.status} POST ${target} ${body.slice(0, 200)}`);
  } catch (err) {
    console.error(`[cron] ${at} 请求失败（app 可能还没起来，下一轮再试）：${String(err)}`);
  }
}

await tick();
setInterval(tick, intervalMin * 60_000);
