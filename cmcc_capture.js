/**
 * CMCC autoLogin 抓包回传脚本 (Loon http-request)
 * 冷启动中国移动 App 时拦截 autoLogin 请求，把 URL/Cookie/加密body 写入私密 gist。
 * token 通过 argument 传入，不硬编码到脚本里。
 *
 * Loon 配置片段：
 * [Script]
 * http-request ^https?://client\.app\.coc\.10086\.cn/.*autoLogin script-path=https://raw.githubusercontent.com/mashuai520/jb/main/cmcc_capture.js,requires-body=true,timeout=20,argument="你的token",tag=cmccCapture
 * [MitM]
 * hostname = client.app.coc.10086.cn
 */
var GIST_ID = "baa1269dae799d55e032c15430aa5885";
var token = String($argument || "").trim();
var url = $request.url || "";
var body = $request.body || "";

if (url.indexOf("autoLogin") < 0) { $done({}); return; }

var headers = $request.headers || {};
var cookie = "";
for (var k in headers) {
  if (String(k).toLowerCase() === "cookie") { cookie = headers[k]; break; }
}

if (!token) {
  $notification.post("CMCC抓包失败", "缺 token", "argument 里填 GitHub token");
  $done({}); return;
}

var payload = {
  url: url,
  cookie: cookie,
  body: body,
  captured_at: new Date().toISOString()
};

$httpClient.patch({
  url: "https://api.github.com/gists/" + GIST_ID,
  headers: {
    "Authorization": "token " + token,
    "User-Agent": "Loon-CMCC-Capture",
    "Accept": "application/vnd.github+json",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    files: { "capture.json": { content: JSON.stringify(payload, null, 2) } }
  }),
  timeout: 15000
}, function(err, resp, data) {
  var ok = !err && resp && resp.status >= 200 && resp.status < 300;
  $notification.post(ok ? "CMCC抓包成功" : "CMCC抓包失败",
    ok ? "已回传，回对话继续" : "",
    ok ? "" : String(err || (resp && resp.status) || data || ""));
  $done({});
});
