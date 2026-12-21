/**
 * WorkBuddy 完整凭证抓取 —— 按原 WorkBuddyCapture.js 的写法
 * 输出: ACCESS_TOKEN#UID#备注#REFRESH_TOKEN
 *
 * 关键: 和原脚本一样, 抓到 token + uid 就立刻弹通知(不再等 refresh 凑齐)。
 * refresh 抓到后会自动补进同一账号并再弹一次完整凭证。
 * 与原脚本共用 storage key "wb_accounts", 旧数据可直接复用。
 */
!(function () {
    const STORE_KEY = "wb_accounts"; // 与原 WorkBuddyCapture.js 相同, 复用已抓数据
    const wbHeaders = $request.headers || {};

    function wbGetHeader(name) {
        const lower = name.toLowerCase();
        for (const k of Object.keys(wbHeaders)) {
            if (k.toLowerCase() === lower) return wbHeaders[k];
        }
        return null;
    }

    // 备注(插件参数)
    const wbNote = (typeof $argument !== "undefined" && $argument) ? String($argument).trim() || "账号" : "账号";

    // ---------- 1) 照抄原脚本: authorization: Bearer + x-user-id ----------
    const wbAuth = wbGetHeader("authorization");
    const wbUid = wbGetHeader("x-user-id");
    const token = (wbAuth && /^Bearer\s+/i.test(wbAuth)) ? wbAuth.replace(/^Bearer\s+/i, "").trim() : "";
    const uid = (wbUid || "").trim();

    // ---------- 2) refresh: 请求头 -> Cookie -> 响应体/请求体 ----------
    let refresh = wbGetHeader("x-refresh-token") || wbGetHeader("refreshtoken") || "";
    if (!refresh) {
        const cookie = String(wbGetHeader("cookie") || "");
        const m = /(?:^|;)\s*refresh[_-]?token=([^;]+)/i.exec(cookie);
        if (m) refresh = m[1].trim();
    }
    function parseObj(s) {
        try { const j = JSON.parse(s); return (j && typeof j === "object") ? j : {}; } catch (e) { return {}; }
    }
    function pick(o, keys) {
        if (!o || typeof o !== "object") return "";
        for (const k of keys) if (typeof o[k] === "string" && o[k]) return o[k].trim();
        for (const nest of ["data", "Data"]) {
            if (o[nest] && typeof o[nest] === "object") {
                for (const k of keys) if (typeof o[nest][k] === "string" && o[nest][k]) return o[nest][k].trim();
            }
        }
        return "";
    }
    const reqObj = parseObj(String($request.body || ""));
    const respObj = parseObj(typeof $response !== "undefined" && $response && $response.body ? String($response.body) : "");
    if (!refresh) refresh = pick(respObj, ["refreshToken", "refresh_token", "refresh"]) ||
                            pick(reqObj, ["refreshToken", "refresh_token", "refresh"]);
    // 刷新响应里常带新 access token, 一并取用
    const respToken = pick(respObj, ["accessToken", "access_token", "token"]);
    const finalToken = token || respToken;
    refresh = (refresh || "").trim();

    // 无关请求: 连 uid/token/refresh 都没有 -> 放行
    if (!uid && !finalToken && !refresh) {
        if (typeof $done !== "undefined") $done({});
        return;
    }

    // ---------- 3) 账号池(与原脚本共用 key) ----------
    let accounts = {};
    try {
        const raw = $persistentStore.read(STORE_KEY);
        if (raw) accounts = JSON.parse(raw);
    } catch (e) { accounts = {}; }

    // 定位账号: uid 优先, 其次 token/refresh 反查
    let key = uid || "";
    if (!key) {
        for (const k in accounts) {
            if (finalToken && accounts[k].token === finalToken) { key = k; break; }
            if (refresh && accounts[k].refresh === refresh) { key = k; break; }
        }
    }
    let changed = false;
    if (key) {
        const acc = accounts[key] || { uid: key, token: "", refresh: "", remark: wbNote };
        if (finalToken && acc.token !== finalToken) { acc.token = finalToken; changed = true; }
        if (uid && acc.uid !== uid) { acc.uid = uid; changed = true; }
        if (refresh && acc.refresh !== refresh) { acc.refresh = refresh; changed = true; }
        if (!acc.remark) { acc.remark = wbNote; changed = true; }
        accounts[key] = acc;
    } else if (finalToken || refresh) {
        // 暂无 uid 的碎片, 先存, 等后续请求补 uid
        const tmp = finalToken || refresh;
        if (!accounts[tmp]) {
            accounts[tmp] = { uid: uid || "", token: finalToken || "", refresh: refresh || "", remark: wbNote };
            changed = true;
        }
    }

    // 合并碎片: 无 uid 的记录按 token/refresh 对上带 uid 的账号, 并入
    for (const k in accounts) {
        const a = accounts[k];
        if (!a.uid) continue;
        for (const kk in accounts) {
            if (kk === k) continue;
            const b = accounts[kk];
            if (b.uid) continue;
            if ((b.token && a.token === b.token) || (b.refresh && a.refresh === b.refresh)) {
                if (!a.token && b.token) a.token = b.token;
                if (!a.refresh && b.refresh) a.refresh = b.refresh;
                delete accounts[kk];
                changed = true;
            }
        }
    }

    if (changed) $persistentStore.write(JSON.stringify(accounts), STORE_KEY);

    // ---------- 4) 拼接: 抓到 token + uid 就通知(和原脚本一致) ----------
    const lines = [];
    for (const k in accounts) {
        const a = accounts[k];
        if (a.token && a.uid) {
            lines.push(a.token + "#" + a.uid + "#" + (a.remark || wbNote) + "#" + (a.refresh || ""));
        }
    }
    if (changed && lines.length) {
        const full = lines.join("\n");
        const hasRefresh = lines.some(function (l) { return !!l.split("#")[3]; });
        const sub = hasRefresh
            ? "共 " + lines.length + " 个账号, 完整凭证已凑齐"
            : "已抓到 token+uid, 还差 refresh(触发一次 token 刷新即可补齐)";
        $notification.post("WorkBuddy 凭证捕获成功", sub, full);
        console.log("[WorkBuddyAuth] " + full);
    }

    if (typeof $done !== "undefined") $done({});
})();
