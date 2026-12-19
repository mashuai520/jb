/**
 * 中国移动 autoLogin 抓包回传脚本 (Loon http-request)
 * 拦截中国移动 App 冷启动时的一键登录请求，把 URL/Cookie/加密body 写入私密 gist。
 *
 * 参数（argument，查询串格式）：
 *   token=<GitHub Token>&gist=<gist ID>
 * 两者都从 argument 读取，不硬编码在脚本里。
 */
var arg = String($argument || "");
function getArg(name) {
  var m = arg.match(new RegExp("(?:^|&)" + name + "=([^&]*)"));
  return m ? decodeURIComponent(m[1]) : "";
}
var token = getArg("token").trim();
var GIST_ID = getArg("gist").trim();

var url = $request.url || "";
var body = $request.body || "";
if (url.indexOf("autoLogin") < 0) { $done({}); return; }

var headers = $request.headers || {};
var cookie = "";
for (var k in headers) {
  if (String(k).toLowerCase() === "cookie") { cookie = headers[k]; break; }
}

if (!token || !GIST_ID) {
  $notification.post("CMCC抓包失败", "参数缺失", "请在配置参数里填 GitHub Token 和 gist ID");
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
