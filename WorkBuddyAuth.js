/**
 * WorkBuddy 凭证抓取 —— 完全按原 WorkBuddyCapture.js 写法
 * 抓到 token + uid 就立即弹通知(与原脚本触发条件一致), 通知正文附上拼接好的完整凭证。
 * 存储仍用 wb_accounts, 与原脚本共用, 旧数据可直接复用。
 */
const WB_CAP_STORE_KEY = "wb_accounts";
const wbHeaders = $request.headers || {};

function wbGetHeader(name) {
    const lower = name.toLowerCase();
    for (const k of Object.keys(wbHeaders)) {
        if (k.toLowerCase() === lower) return wbHeaders[k];
    }
    return null;
}

const wbAuth = wbGetHeader("authorization");
const wbUid = wbGetHeader("x-user-id");

if (wbAuth && /^Bearer\s+/i.test(wbAuth) && wbUid) {
    const token = wbAuth.replace(/^Bearer\s+/i, "").trim();
    const note = (typeof $argument !== "undefined" && $argument) ? String($argument).trim() || "账号" : "账号";
    let accounts = {};

    try {
        const raw = $persistentStore.read(WB_CAP_STORE_KEY);
        if (raw) accounts = JSON.parse(raw);
    } catch (e) {
        accounts = {};
    }

    const existing = accounts[wbUid];
    const isNew = !existing;
    const isChanged = existing && existing.token !== token;

    if (isNew || isChanged) {
        accounts[wbUid] = {
            uid: wbUid,
            token: token,
            remark: note,
            updatedAt: new Date().toLocaleString("zh-CN", { hour12: false })
        };
        $persistentStore.write(JSON.stringify(accounts), WB_CAP_STORE_KEY);

        const total = Object.keys(accounts).length;
        const maskedUid = wbUid.length > 8 ? `${wbUid.slice(0, 4)}***${wbUid.slice(-4)}` : wbUid;
        const actionText = isNew ? "新增账号成功" : "账号凭证已更新";

        // 拼接完整凭证: ACCESS_TOKEN#UID#备注#REFRESH_TOKEN
        const lines = [];
        for (const uid in accounts) {
            const a = accounts[uid];
            lines.push((a.token || "") + "#" + (a.uid || uid) + "#" + (a.remark || note) + "#" + (a.refresh || ""));
        }

        $notification.post(
            "WorkBuddy 凭证捕获",
            `${actionText}（当前共 ${total} 个账号）`,
            `UID: ${maskedUid}\n\n完整凭证 ACCESS_TOKEN#UID#备注#REFRESH_TOKEN:\n${lines.join("\n")}`
        );
        console.log(`[WorkBuddyCapture] ${actionText}: ${wbUid} (总计: ${total})`);
        console.log("[WorkBuddyCapture] 完整凭证:\n" + lines.join("\n"));
    }
}

$done({});
