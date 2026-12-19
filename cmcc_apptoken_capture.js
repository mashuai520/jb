/**
 * 中国移动 appTokenLogin 抓包脚本（Loon 3.5.1+ 新版 Script 语法）
 *
 * 匹配 wx.10086.cn/qwhdsso/appTokenLogin 的 POST 请求体（明文 JSON），
 * 取出 token / provinceCode / cityCode：
 *   1) 一律发通知，展示完整值 —— 直接照抄进 config.json 的三个字段：
 *        token        -> app_token
 *        provinceCode -> province_code
 *        cityCode     -> city_code
 *   2) 若同时填写了 GitHubToken + GistId，则额外回传私密 gist 的
 *      app_token.json（不覆盖 autoLogin 用的 capture.json）。
 *
 * 抓到一次后请关闭插件的「抓包开关」，避免重复通知/回传。
 */
(function () {
  function argVal(obj, name) {
    if (obj && typeof obj === "object") {
      var v = obj[name];
      return v == null ? "" : String(v).trim();
    }
    var s = String(obj || "");
    var m = s.match(new RegExp("(?:^|&)" + name + "=([^&]*)"));
    return m ? decodeURIComponent(m[1]).trim() : "";
  }

  function notify(title, subtitle, body) {
    if (typeof $notification !== "undefined" && $notification &&
        typeof $notification.post === "function") {
      $notification.post(title, subtitle, body);
    } else {
      console.log(title + " | " + subtitle + " | " + body);
    }
  }

  var arg = typeof $argument === "undefined" ? null : $argument;
  var githubToken = argVal(arg, "GitHubToken");
  var gistId = argVal(arg, "GistId");

  var req = $request || {};
  var url = req.url || "";

  // 严格二次校验，避免误抓其它含 Login 的请求
  if (!/qwhdsso\/appTokenLogin/i.test(url)) {
    console.log("非目标请求，跳过: " + url);
    $done({});
    return;
  }

  var body = req.body || "";
  var parsed = null;
  try { parsed = JSON.parse(body); } catch (e) { parsed = null; }

  var appToken = parsed && parsed.token ? String(parsed.token) : "";
  var provinceCode = parsed && parsed.provinceCode != null ? String(parsed.provinceCode) : "";
  var cityCode = parsed && parsed.cityCode != null ? String(parsed.cityCode) : "";

  if (!appToken) {
    notify("CMCC 抓包失败：未解析到 token",
      "省市=" + provinceCode + "/" + cityCode,
      "请确认抓的是 qwhdsso/appTokenLogin 的 POST 请求体，且 Loon 已开启 MitM 并信任证书。" +
      "body 长度=" + body.length);
    $done({});
    return;
  }

  var place = provinceCode + "/" + cityCode;
  console.log({ url: url, provinceCode: provinceCode, cityCode: cityCode, tokenLen: appToken.length });

  // 主路径：通知展示完整值（长按可复制），照抄进 config.json
  notify("CMCC appToken 已抓到 (" + place + ")",
    "province_code=" + provinceCode + "  city_code=" + cityCode,
    appToken);

  // 可选：回传私密 gist（仅当两个参数都填了）
  if (githubToken && gistId) {
    var payload = {
      url: url,
      captured_at: new Date().toISOString(),
      app_token: appToken,
      provinceCode: provinceCode,
      cityCode: cityCode,
      province_code: provinceCode,
      city_code: cityCode,
      body: body,
      headers: req.headers || {}
    };
    try {
      $httpClient.patch({
        url: "https://api.github.com/gists/" + gistId,
        headers: {
          "Authorization": "token " + githubToken,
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
        notify(ok ? "CMCC gist 回传成功" : "CMCC gist 回传失败(" + code + ")",
          place,
          ok ? "app_token.json 已更新，记得关闭抓包开关"
             : String((err && err.message) || code || data || "").slice(0, 160));
        $done({});
      });
    } catch (e) {
      notify("CMCC gist 回传异常", place, String(e && e.message || e).slice(0, 160));
      $done({});
    }
  } else {
    $done({});
  }
})();
