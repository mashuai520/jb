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
            updatedAt: new Date().toLocaleString("zh-CN", { hour12: false })
        };
        $persistentStore.write(JSON.stringify(accounts), WB_CAP_STORE_KEY);

        const total = Object.keys(accounts).length;
        const maskedUid = wbUid.length > 8 ? `${wbUid.slice(0, 4)}***${wbUid.slice(-4)}` : wbUid;
        const actionText = isNew ? "新增账号成功" : "账号凭证已更新";

        $notification.post(
            "WorkBuddy 凭证捕获",
            `${actionText}（当前共 ${total} 个账号）`,
            `UID: ${maskedUid}`
        );
        console.log(`[WorkBuddyCapture] ${actionText}: ${wbUid} (总计: ${total})`);
    }
}

$done({});
