/**
 * 中国移动 autoLogin 抓包回传脚本 (Loon http-request) - 通用诊断版
 * 任意域名下路径含 autoLogin 的请求都抓，回传真实 URL/Cookie/加密body 到私密 gist。
 * 兼容 uamonekeylogin / uamrandcodelogin 等所有路径变体；域名不写死。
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
// 放宽匹配：任意域名，只要路径含 autoLogin（大小写不敏感）
if (!/autoLogin/i.test(url)) { $done({}); return; }

var headers = $request.headers || {};
var cookie = "";
for (var k in headers) {
  if (String(k).toLowerCase() === "cookie") { cookie = headers[k]; break; }
}

// 解析真实域名和路径，用于诊断（不用 URL 对象，兼容老 JS 引擎）
var host = "";
var path = "";
var mm = url.match(/^https?:\/\/([^\/]+)(\/[^?]*)?/);
if (mm) { host = mm[1]; path = mm[2] || ""; }
var diag = host + path + " | body=" + body.length + " | cookie=" + (cookie ? "有" : "无");

var payload = {
  url: url,
  host: host,
  path: path,
  cookie: cookie,
  body: body,
  headers: headers,
  captured_at: new Date().toISOString()
};

if (!token || !GIST_ID) {
  $notification.post("CMCC抓到autoLogin(缺参数)", diag, "请填 GitHub Token 后重来一次");
  $done({}); return;
}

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
  $notification.post(ok ? "CMCC抓包成功" : "CMCC回传失败(但已抓到)",
    diag,
    ok ? "已回传，回对话继续" : String(err || (resp && resp.status) || data || ""));
  $done({});
});
