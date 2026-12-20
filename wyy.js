/**
 * 网易云音乐 Cookie 抓取脚本
 * 用途：抓取请求头中的 MUSIC_U Cookie，用于填写 ncmm-actions 仓库的 NCMM_COOKIE Secret。
 *
 * 说明：
 * - MUSIC_U 是 HttpOnly Cookie，页面 JS 读不到，只能从网络请求头里抓。
 * - 本脚本监听网易云请求，从 Cookie 头提取 MUSIC_U，输出到日志与系统通知。
 * - 同一 Cookie 只通知一次（用持久化存储去重），避免 App 高频请求反复弹通知；
 *   但每次都会完整打印到日志，方便随时到日志复制。
 * - 抓到后可在 Loon 插件里关闭「抓取Cookie开关」。
 */

(function () {
  function log(s) {
    console.log("[网易云Cookie] " + s);
  }

  function main() {
    var req = $request || {};
    var headers = req.headers || {};

    // Cookie 头大小写不固定，统一小写比对
    var ck = "";
    for (var k in headers) {
      if (k && String(k).toLowerCase() === "cookie") {
        ck = headers[k];
        break;
      }
    }
    if (!ck) {
      log("本请求无 Cookie 头，跳过");
      return;
    }

    // 提取 MUSIC_U（到分号为止）
    var m = String(ck).match(/MUSIC_U=([^;]+)/);
    if (!m || !m[1] || !m[1].trim()) {
      log("Cookie 中未找到 MUSIC_U，跳过");
      return;
    }

    var value = m[1].trim();
    var musicU = "MUSIC_U=" + value;
    var full = String(ck).trim();

    log("抓取成功，MUSIC_U 长度 " + value.length);
    log("NCMM_COOKIE 填写值: " + musicU);
    log("完整 Cookie（备选）: " + full);

    // 去重：相同 Cookie 不重复弹通知，但日志每次都打印
    var last = "";
    try {
      last = $persistentStore.read("WYY_MUSIC_U_LAST") || "";
    } catch (e) {}
    if (value === last) {
      log("与上次抓取相同，不重复通知（完整值已打印至日志）");
      return;
    }
    try {
      $persistentStore.write(value, "WYY_MUSIC_U_LAST");
    } catch (e) {}

    var title = "🎵 网易云 Cookie 抓取成功";
    var body =
      "NCMM_COOKIE 填写值：\n" + musicU +
      "\n\n完整 Cookie（备选）：\n" + full +
      "\n\n复制上面一行填入 GitHub Secret，抓到后可关闭本插件的抓取开关。";

    if (typeof $notify !== "undefined") {
      $notify(title, "", body);
    } else if (typeof $notification !== "undefined") {
      $notification.post(title, "", body);
    } else {
      log("当前环境无通知接口，请到日志复制");
    }
  }

  // 任何异常都不能拦截请求，必须放行
  try {
    main();
  } catch (e) {
    log("异常: " + (e && e.message ? e.message : e));
  }

  if (typeof $done !== "undefined") {
    $done({});
  }
})();
