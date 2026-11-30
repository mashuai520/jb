const TITLE = "中国移动多账号签到";
const BASE_URL = "https://wx.10086.cn";
const SSO_LOGIN = `${BASE_URL}/qwhdsso/login`;
const API_MARK = `${BASE_URL}/qwhdhub/api/mark`;
const USER_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/12.5.5/CMCCIT";

const DEFAULT_PROV = "731";
const DEFAULT_CITY = "0731";
const DEFAULT_CARRIER = "002";
const DEFAULT_VER = "12.5.5";
const DEFAULT_ACT_ID = "1021122301";
const DEFAULT_CHANNEL = "P00000109876";

function parseArgs() {
  const opts = { prefixes: ["cm1", "cm2"] };
  if (typeof $argument !== "undefined" && $argument) {
    for (const part of String($argument).split("&")) {
      const idx = part.indexOf("=");
      if (idx === -1) {
        const raw = part.trim();
        if (/^[A-Za-z0-9_]+$/.test(raw)) opts.prefixes = [raw];
        continue;
      }
      const key = part.slice(0, idx).trim();
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      if ((key === "prefixes" || key === "prefix") && val) {
        const list = val.split(/[,，\s]+/).map((s) => s.replace(/[^A-Za-z0-9_]/g, "")).filter(Boolean);
        if (list.length) opts.prefixes = list;
      }
    }
  }
  return opts;
}

function extractPhone(raw) {
  if (!raw) return "";
  const m = String(raw).match(/\b1[3-9]\d{9}\b/) || String(raw).match(/\d{11}/);
  return m ? m[0] : "";
}

function loadAccounts(prefixes = ["cm1", "cm2"]) {
  const list = [];
  for (const p of prefixes) {
    const cookie = ($persistentStore.read(`${p}_cookie`) || "").trim();
    let phone = extractPhone($persistentStore.read(`${p}_phone_backup`) || "");

    if (!phone) {
      try {
        const dsRaw = $persistentStore.read(`${p}_datasource`);
        if (dsRaw) {
          const ds = JSON.parse(dsRaw);
          phone = extractPhone(ds && ds.phone);
        }
      } catch (e) {}
    }

    if (!phone && cookie) {
      phone = extractPhone(cookie);
    }

    if (cookie && phone) {
      list.push({
        prefix: p,
        phone,
        token: cookie,
        prov: DEFAULT_PROV,
        city: DEFAULT_CITY,
        carrier: DEFAULT_CARRIER,
        ver: DEFAULT_VER,
        actId: DEFAULT_ACT_ID,
        channelId: DEFAULT_CHANNEL
      });
    } else {
      console.log(`[${p}] 跳过: cookie=${cookie ? "有" : "无"}, phone=${phone || "无"}`);
    }
  }
  return list;
}

function getHeaders(referer, cookieStr = "") {
  const h = {
    "accept": "*/*",
    "content-type": "application/json;charset=UTF-8",
    "origin": BASE_URL,
    "referer": referer,
    "login-check": "1",
    "x-requested-with": "XMLHttpRequest",
    "user-agent": USER_AGENT,
    "accept-language": "zh-CN,zh-Hans;q=0.9"
  };
  if (cookieStr) h["cookie"] = cookieStr;
  return h;
}

function requestRaw(method, url, headers, body = null, followRedirect = true) {
  return new Promise((resolve) => {
    const opts = {
      url,
      headers,
      "auto-redirect": followRedirect
    };
    if (body !== null && body !== undefined) {
      opts.body = typeof body === "string" ? body : JSON.stringify(body);
    }
    const cb = (error, response, data) => {
      resolve({
        error,
        status: response ? response.status : 0,
        headers: response ? (response.headers || {}) : {},
        body: data || ""
      });
    };
    if (method === "POST") $httpClient.post(opts, cb);
    else $httpClient.get(opts, cb);
  });
}

function requestJson(method, url, headers, body = null) {
  return new Promise((resolve) => {
    const opts = { url, headers };
    if (body !== null && body !== undefined) {
      opts.body = typeof body === "string" ? body : JSON.stringify(body);
    }
    const cb = (error, response, data) => {
      if (error || !data) return resolve(null);
      try {
        resolve(JSON.parse(data));
      } catch (e) {
        resolve(null);
      }
    };
    if (method === "POST") $httpClient.post(opts, cb);
    else $httpClient.get(opts, cb);
  });
}

function extractSessionCookie(headersObj, prefixRegex) {
  const rawStr = JSON.stringify(headersObj || {});
  const m = rawStr.match(prefixRegex);
  return m ? `${m[1]}=${m[2]}` : "";
}

async function exchangeSession(acc, customActUrl = null) {
  const actUrl = customActUrl || `${BASE_URL}/qwhdhub/qwhdmark/${acc.actId}?channelId=${acc.channelId}`;
  const jwtKey = `cmcc_jwt_${acc.prefix || "cm"}_${acc.phone.slice(-4)}`;
  const cachedJwt = $persistentStore.read(jwtKey) || "";

  const ssoUrl = `${SSO_LOGIN}?dlwmh=true&actUrl=${encodeURIComponent(actUrl)}`;
  const ssoRes = await requestRaw("GET", ssoUrl, {
    "user-agent": USER_AGENT,
    "accept-language": "zh-CN,zh-Hans;q=0.9"
  });

  const sidMatch = String(ssoRes.body || "").match(/loginPath\s*=\s*'([^']+)'/);
  if (!sidMatch) {
    throw new Error("获取 SSO sid 失败");
  }
  const loginApiUrl = `${BASE_URL}/qwhdsso${sidMatch[1]}`;

  const baseBody = {
    provinceCode: acc.prov,
    cityCode: acc.city,
    userCheckId: parseInt(acc.phone, 10).toString(16),
    carrierOperator: acc.carrier,
    appVersionCode: acc.ver,
    took: Math.floor(Math.random() * 780) + 120
  };

  const loginHeaders = {
    "Content-Type": "application/json;charset=UTF-8",
    "User-Agent": USER_AGENT,
    "accept-language": "zh-CN,zh-Hans;q=0.9"
  };

  let loginResp = null;
  if (cachedJwt) {
    loginResp = await requestJson("POST", loginApiUrl, loginHeaders, {
      ...baseBody,
      jwtToken: cachedJwt,
      token: ""
    });
    if (loginResp && loginResp.code === "SUCCESS") {
      console.log(`[鉴权] ${acc.prefix}:${acc.phone.slice(-4)} 使用本地 JWT 续期成功`);
    } else {
      loginResp = null;
    }
  }

  if (!loginResp) {
    console.log(`[鉴权] ${acc.prefix}:${acc.phone.slice(-4)} 使用 app_token 引导登录`);
    loginResp = await requestJson("POST", loginApiUrl, loginHeaders, {
      ...baseBody,
      jwtToken: null,
      token: acc.token
    });
  }

  if (!loginResp || loginResp.code !== "SUCCESS" || !loginResp.data || !loginResp.data.url) {
    throw new Error(`登录失败: ${loginResp ? (loginResp.msg || loginResp.code) : "无响应"}`);
  }

  if (loginResp.data.jwt) {
    $persistentStore.write(String(loginResp.data.jwt), jwtKey);
  }

  const finalUrl = loginResp.data.url;
  const actRes = await requestRaw("GET", finalUrl, {
    "user-agent": USER_AGENT,
    "accept-language": "zh-CN,zh-Hans;q=0.9"
  }, null, false);

  const sessionCookie = extractSessionCookie(actRes.headers, /([A-Z0-9_]*SESSION_TOKEN)=([^;"]+)/);
  if (!sessionCookie) {
    throw new Error("未获取到 SESSION_TOKEN");
  }

  return { cookie: sessionCookie, referer: finalUrl };
}

function parsePrize(markResult) {
  const prize = markResult && markResult.data && markResult.data.markPrize;
  if (!prize) return "";
  const unit = prize.prizeCategory === "FLOW" ? "MB" : (prize.prizeCategory === "FEE" ? "元" : "");
  return `${prize.name || ""}${prize.prizeValue ? ` ${prize.prizeValue}${unit}` : ""}`.trim();
}

async function claimAwards(headers, statusData) {
  const names = {};
  const pools = [
    statusData.taskAwardChance || [],
    statusData.accumulateTaskInfo || [],
    statusData.myTaskInfo || []
  ];
  for (const pool of pools) {
    for (const t of pool) {
      const tid = t && t.id;
      if (!tid || names[tid]) continue;
      const n = (t.prize && t.prize.name) || t.lotteryText || t.prizeAlertText || "";
      if (n) names[tid] = n;
    }
  }

  const out = [];
  for (const task of (statusData.taskAwardChance || [])) {
    const tid = task && task.id;
    if (!tid) continue;
    await sleep(1000 + Math.random() * 800);
    const r = await requestJson("POST", `${API_MARK}/mark31/taskAward/${tid}`, headers, {});
    const d = (r && r.data) || {};
    if (d.prizeName) {
      const unit = d.prizeCategory === "FLOW" ? "MB" : (d.prizeCategory === "FEE" ? "元" : "");
      out.push(`领到 ${d.prizeName}${d.prizeValue ? `(${d.prizeValue}${unit})` : ""}`);
    } else {
      out.push(`任务${tid}: ${(r && (r.status || r.code)) || "?"} ${(r && r.msg) || ""}`.trim());
    }
  }
  return out;
}

function getTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

!(async () => {
  const opts = parseArgs();
  const accounts = loadAccounts(opts.prefixes);
  if (!accounts.length) {
    $notification.post(TITLE, "❌ 配置缺失", "未找到 cm1/cm2 的 cookie 或手机号");
    return $done({});
  }

  const today = getTodayStr();
  const summary = [];

  for (let i = 0; i < accounts.length; i++) {
    const acc = accounts[i];
    const mask = acc.phone.length === 11 ? `${acc.phone.slice(0, 3)}****${acc.phone.slice(7)}` : acc.phone;
    const parts = [];

    try {
      let sess = await exchangeSession(acc);
      let hdrs = getHeaders(sess.referer, sess.cookie);
      let stResp = await requestJson("POST", `${API_MARK}/mark31/markstatus`, hdrs, {});

      if (!stResp || stResp.code !== "SUCCESS") {
        sess = await exchangeSession(acc);
        hdrs = getHeaders(sess.referer, sess.cookie);
        stResp = await requestJson("POST", `${API_MARK}/mark31/markstatus`, hdrs, {});
      }

      if (!stResp || stResp.code !== "SUCCESS" || !stResp.data) {
        throw new Error(`markstatus 失败: ${(stResp && stResp.msg) || "无响应"}`);
      }

      const data = stResp.data;
      let accDays = (data.userinfo && data.userinfo.accumulateTimes) || "?";
      const signed = (data.markstatus || []).some((d) => d.date === today && d.status === "1");

      if (signed) {
        parts.push(`✅已签(累${accDays}天)`);
      } else {
        const doResp = await requestJson("POST", `${API_MARK}/mark31/domark`, hdrs, { date: today });
        if (doResp && (doResp.code === "SUCCESS" || doResp.status === "HAVE_MARKED" || String(doResp.msg || "").includes("已签"))) {
          const latest = await requestJson("POST", `${API_MARK}/mark31/markstatus`, hdrs, {});
          if (latest && latest.data && latest.data.userinfo && latest.data.userinfo.accumulateTimes != null) {
            accDays = latest.data.userinfo.accumulateTimes;
          }
          const prize = parsePrize(doResp);
          parts.push(`✅签到成功(累${accDays}天)${prize ? `·${prize}` : ""}`);
        } else {
          parts.push(`❌签到失败(${(doResp && (doResp.msg || doResp.code)) || "未知"})`);
        }
      }

      const latestForAward = await requestJson("POST", `${API_MARK}/mark31/markstatus`, hdrs, {});
      if (latestForAward && latestForAward.data && (latestForAward.data.taskAwardChance || []).length > 0) {
        const awards = await claimAwards(hdrs, latestForAward.data);
        if (awards.length) parts.push(`🎁${awards.join("、")}`);
      }
    } catch (e) {
      parts.push(`❌异常: ${e.message || e}`);
    }

    summary.push(`【${i + 1} | ${mask}】${parts.join(" | ")}`);
    if (i < accounts.length - 1) {
      await sleep(1500 + Math.random() * 1500);
    }
  }

  $notification.post(TITLE, `完成 (${accounts.length} 个账号)`, summary.join("\n"));
  $done({});
})();
