/**
 * 中国移动 autoLogin 抓包回传脚本 (Loon Script v2 / 插件对象参数)
 * 任意域名下路径含 autoLogin 的请求都抓，回传真实 URL/Cookie/加密body 到私密 gist。
 *
 * $argument 是插件对象：{ GitHubToken: "ghp_xxx", GistId: "xxx" }
 * （由配置里 script("...", {${GitHubToken}, ${GistId}}) 传入）
 */
var arg = $argument;
function argVal(name) {
  if (arg && typeof arg === "object" && arg[name] != null) return String(arg[name]).trim();
  // 兼容字符串形式（旧语法遗留）
  var s = String(arg || "");
  var m = s.match(new RegExp("(?:^|&)" + name + "=([^&]*)"));
  return m ? decodeURIComponent(m[1]).trim() : "";
}
var token = argVal("GitHubToken");
var GIST_ID = argVal("GistId");

var url = $request.url || "";
var body = $request.body || "";
if (!/autoLogin/i.test(url)) { $done({}); return; }

var headers = $request.headers || {};
var cookie = "";
for (var k in headers) {
  if (String(k).toLowerCase() === "cookie") { cookie = headers[k]; break; }
}

var host = "";
var path = "";
var mm = url.match(/^https?:\/\/([^\/]+)(\/[^?]*)?/);
if (mm) { host = mm[1]; path = mm[2] || ""; }
var diag = host + path + " | body=" + body.length + " | cookie=" + (cookie ? "有" : "无");

var payload = {
  url: url, host: host, path: path, cookie: cookie, body: body,
  headers: headers, captured_at: new Date().toISOString()
};

if (!token || !GIST_ID) {
  $notification.post("CMCC抓到autoLogin(缺参数)", diag, "token=" + token + " gist=" + GIST_ID);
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
  var code = resp ? resp.status : 0;
  var ok = !err && code >= 200 && code < 300;
  $notification.post(ok ? "CMCC抓包成功" : "CMCC回传失败(" + code + ")",
    diag,
    ok ? "已回传，回对话继续" : String(err || code || data || "").slice(0, 120));
  $done({});
});
