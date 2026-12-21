!(function () {
const WB_CAP_STORE_KEY = "wb_auth_accounts";
const wbHeaders = $request.headers || {};

function wbGetHeader(name) {
    const lower = name.toLowerCase();
    for (const k of Object.keys(wbHeaders)) {
        if (k.toLowerCase() === lower) return wbHeaders[k];
    }
    return null;
}

// 备注: 插件参数传入, 默认"账号"
const wbNote = (typeof $argument !== "undefined" && $argument) ? String($argument).trim() || "账号" : "账号";

// ---------- 取值: 沿用原有 WorkBuddyCapture.js 的方式抓 ACCESS_TOKEN + UID ----------
const wbAuth = wbGetHeader("authorization");
const wbUid = wbGetHeader("x-user-id");

// body / 响应体(刷新接口常在这里带新 token 和 refresh) —— 分别解析, 不能拼接(两个 JSON 拼接会非法)
function parseObj(s) {
    try { const j = JSON.parse(s); return (j && typeof j === "object") ? j : {}; } catch (e) { return {}; }
}
const reqBodyObj = parseObj(String($request.body || ""));
const respBodyObj = parseObj(typeof $response !== "undefined" && $response && $response.body ? String($response.body) : "");
function pickBody(obj, keys) {
    if (!obj || typeof obj !== "object") return "";
    for (const k of keys) if (obj[k] && typeof obj[k] === "string") return String(obj[k]).trim();
    for (const nest of ["data", "Data"]) {
        if (obj[nest] && typeof obj[nest] === "object") {
            for (const k of keys) if (obj[nest][k] && typeof obj[nest][k] === "string") return String(obj[nest][k]).trim();
        }
    }
    return "";
}

// REFRESH_TOKEN: X-Refresh-Token 头 -> Cookie -> body/响应体
let wbRefresh = wbGetHeader("x-refresh-token") || wbGetHeader("refreshtoken") || "";

if (!wbRefresh) {
    const cookie = wbGetHeader("cookie") || "";
    const m = /(?:^|;\s*)refresh[_-]?token=([^;]+)/i.exec(String(cookie));
    if (m) wbRefresh = m[1];
}

if (!wbRefresh) {
    wbRefresh = pickBody(respBodyObj, ["refreshToken", "refresh_token", "refresh"]) ||
                pickBody(reqBodyObj, ["refreshToken", "refresh_token", "refresh"]);
}

// ACCESS_TOKEN: Authorization 优先, 其次 body/响应体(刷新响应里的 data.token)
let token = (wbAuth && /^Bearer\s+/i.test(wbAuth)) ? wbAuth.replace(/^Bearer\s+/i, "").trim() : "";
if (!token) token = pickBody(respBodyObj, ["accessToken", "access_token", "token"]) ||
                    pickBody(reqBodyObj, ["accessToken", "access_token", "token"]);
const uid = (wbUid || "").trim();
wbRefresh = (wbRefresh || "").trim();

// 三个值都没有 -> 无关请求, 放行
if (!token && !uid && !wbRefresh) {
    if (typeof $done !== "undefined") $done({});
    return;
}

// ---------- 读账号池 ----------
let accounts = {};
try {
    const raw = $persistentStore.read(WB_CAP_STORE_KEY);
    if (raw) accounts = JSON.parse(raw);
} catch (e) {
    accounts = {};
}

// 定位账号: 优先 uid, 其次 token/refresh 反查
let key = uid || "";
if (!key) {
    for (const k in accounts) {
        if (token && accounts[k].token === token) { key = k; break; }
        if (wbRefresh && accounts[k].refresh === wbRefresh) { key = k; break; }
    }
}

let changed = false;
if (key) {
    const acc = accounts[key] || { uid: key, token: "", refresh: "", remark: wbNote };
    if (token && acc.token !== token) { acc.token = token; changed = true; }
    if (uid && acc.uid !== uid) { acc.uid = uid; changed = true; }
    if (wbRefresh && acc.refresh !== wbRefresh) { acc.refresh = wbRefresh; changed = true; }
    if (!acc.remark) { acc.remark = wbNote; changed = true; }
    accounts[key] = acc;
} else {
    // 暂无 uid 的碎片, 用 token/refresh 临时存档, 等后续请求补 uid
    const tmpKey = token || wbRefresh;
    if (tmpKey && !accounts[tmpKey]) {
        accounts[tmpKey] = { uid: "", token: token, refresh: wbRefresh, remark: wbNote };
        changed = true;
    }
}

// 合并碎片: 无 uid 的记录若能按 token/refresh 对上带 uid 的账号, 并入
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

if (changed) $persistentStore.write(JSON.stringify(accounts), WB_CAP_STORE_KEY);

// ---------- 拼接完整凭证: ACCESS_TOKEN#UID#备注#REFRESH_TOKEN ----------
const lines = [];
for (const k in accounts) {
    const a = accounts[k];
    if (a.token && a.uid && a.refresh) {
        lines.push(a.token + "#" + a.uid + "#" + (a.remark || wbNote) + "#" + a.refresh);
    }
}

if (lines.length) {
    const full = lines.join("\n");
    console.log("WorkBuddy 完整凭证 ACCESS_TOKEN#UID#备注#REFRESH_TOKEN:\n" + full);
    // 完整凭证直接放通知里, 不依赖日志
    $notification.post(
        "WorkBuddy 凭证捕获成功",
        "共 " + lines.length + " 个账号已凑齐",
        full
    );
}

if (typeof $done !== "undefined") $done({});
})();
