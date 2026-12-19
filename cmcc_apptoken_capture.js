/**
 * 中国移动 appTokenLogin 抓包回传脚本 (Loon 3.5.2 新版插件对象参数)
 * 抓取 wx.10086.cn/qwhdsso/appTokenLogin 的 POST 请求体（明文 JSON），
 * 回传到私密 gist 的 app_token.json，用于生成/更新 CI 的 CMCC_APP_TOKEN。
 *
 * $argument 是插件对象：{ GitHubToken: "ghp_xxx", GistId: "xxx" }
 * （由配置里 script("...", {${GitHubToken}, ${GistId}}) 传入）
 */
var arg = $argument;
function argVal(name) {
  if (arg && typeof arg === "object" && arg[name] != null) return String(arg[name]).trim();
  var s = String(arg || "");
  var m = s.match(new RegExp("(?:^|&)" + name + "=([^&]*)"));
  return m ? decodeURIComponent(m[1]).trim() : "";
}
var token = argVal("GitHubToken");
var GIST_ID = argVal("GistId");

var url = $request.url || "";
// 严格二次校验：只处理 qwhdsso/appTokenLogin，避免误抓其他含 Login 的请求
if (!/qwhdsso\/appTokenLogin/i.test(url)) { $done({}); return; }

var body = $request.body || "";
var headers = $request.headers || {};

var parsed = null;
try { parsed = JSON.parse(body); } catch (e) { parsed = null; }
var appToken = parsed && parsed.token ? String(parsed.token) : "";
var jwt = parsed && parsed.jwtToken ? String(parsed.jwtToken) : "";

var diag = "token=" + appToken.length + "字符, jwt=" + (jwt ? jwt.length + "字符" : "无") +
  ", 省市=" + (parsed ? parsed.provinceCode + "/" + parsed.cityCode : "?") +
  ", body=" + body.length;

// 单独抽出可直接使用的值，同时保留原始 body/headers 备查
var payload = {
  url: url,
  captured_at: new Date().toISOString(),
  app_token: appToken,
  jwtToken: jwt,
  provinceCode: parsed ? parsed.provinceCode : "",
  cityCode: parsed ? parsed.cityCode : "",
  userCheckId: parsed ? parsed.userCheckId : "",
  carrierOperator: parsed ? parsed.carrierOperator : "",
  appVersionCode: parsed ? parsed.appVersionCode : "",
  body: body,
  headers: headers
};

if (!token || !GIST_ID) {
  $notification.post("CMCC抓到appTokenLogin(缺参数)", diag, "token=" + token + " gist=" + GIST_ID);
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
    files: { "app_token.json": { content: JSON.stringify(payload, null, 2) } }
  }),
  timeout: 15000
}, function (err, resp, data) {
  var code = resp ? resp.status : 0;
  var ok = !err && code >= 200 && code < 300;
  $notification.post(ok ? "CMCC appToken 抓包成功" : "CMCC回传失败(" + code + ")",
    diag,
    ok ? "已回传 app_token.json，回对话继续" : String(err || code || data || "").slice(0, 120));
  $done({});
});
