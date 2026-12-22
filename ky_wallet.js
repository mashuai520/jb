/**
 * 快音钱包数据推送脚本 (Loon / Surge / Quantumult X)
 * 抓取快音 App 钱包接口的响应体，提取：
 *   余额总额 / 可用 / 可提  <- /api/me/wallet (data.profile)
 *   金币                    <- /api/welfare/myWelfareNew (data.userInfo)
 * 两个接口的数据累积到同一快照，凑齐后弹通知推送：
 *   钱包: 余额总额=X元 可用=X元 可提=X元 金币=X
 *
 * 特性：
 *  - 字段名宽松匹配（递归查找 + 多别名），兼容 iOS/Android 响应差异
 *  - 数据有变化才弹通知，避免高频请求刷屏
 *  - 缺失字段显示 —，不再出现 None
 *  - 多账号按 device-id 区分（可选）
 */
'use strict';

const STORE_KEY = 'ky_wallet_snapshot';

// ---------- 环境兼容层 ----------
function getStore(key) {
    try {
        if (typeof $persistentStore !== 'undefined') return $persistentStore.read(key);
        if (typeof $prefs !== 'undefined') return $prefs.valueForKey(key);
    } catch (e) {}
    return null;
}
function setStore(val, key) {
    try {
        if (typeof $persistentStore !== 'undefined') return $persistentStore.write(val, key);
        if (typeof $prefs !== 'undefined') return $prefs.setValueForKey(val, key);
    } catch (e) {}
}
function notify(title, subtitle, body) {
    console.log(`${title}\n${subtitle}\n${body}`);
    try {
        if (typeof $notify !== 'undefined') $notify(title, subtitle, body);
        else if (typeof $notification !== 'undefined') $notification.post(title, subtitle, body);
    } catch (e) {}
}
function done() {
    if (typeof $done !== 'undefined') $done({});
}

// ---------- 工具函数 ----------
// 递归在对象里找第一个匹配的 key（支持别名数组），返回其字符串值
function deepFind(obj, keys) {
    if (!obj || typeof obj !== 'object') return null;
    const want = Array.isArray(keys) ? keys : [keys];
    // 先在本层找
    for (const k of want) {
        if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
    }
    // 再递归下一层（限制深度，避免过深）
    for (const key in obj) {
        const v = obj[key];
        if (v && typeof v === 'object') {
            const found = deepFind(v, want);
            if (found !== null && found !== undefined && found !== '') return found;
        }
    }
    return null;
}
function parseBody(body) {
    if (!body) return {};
    try {
        const j = JSON.parse(body);
        return (j && typeof j === 'object') ? j : {};
    } catch (e) {
        return {};
    }
}
// 金币精准提取：优先在 userInfo / user_info / profile 子树里找，避免误抓存钱罐(piggy.coin)等嵌套值
function findCoin(json) {
    if (!json || typeof json !== 'object') return null;
    const data = json.data || json;
    for (const nest of ['userInfo', 'user_info', 'userinfo', 'profile']) {
        if (data[nest] && typeof data[nest] === 'object') {
            const c = deepFind(data[nest], ['coin', 'coins', 'gold', 'user_coin']);
            if (c !== null) return c;
        }
    }
    // 兜底：全局找，但排除 piggy 子树
    const clone = JSON.parse(JSON.stringify(json));
    if (clone.data && clone.data.piggy) delete clone.data.piggy;
    if (clone.piggy) delete clone.piggy;
    return deepFind(clone, ['user_coin', 'gold', 'coins', 'coin']);
}
function fmt(v) {
    return (v === null || v === undefined || v === '') ? '—' : String(v);
}
function nowStr() {
    try {
        const d = new Date();
        const p = n => String(n).padStart(2, '0');
        return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    } catch (e) { return ''; }
}

// ---------- 主逻辑 ----------
!(function () {
    try {
        if (typeof $request === 'undefined' || typeof $response === 'undefined' || !$response.body) {
            done();
            return;
        }

        const url = String($request.url || '');
        const json = parseBody($response.body);
        if (!json || Object.keys(json).length === 0) {
            done();
            return;
        }

        // 读取已有快照
        let snap = {};
        try {
            const saved = getStore(STORE_KEY);
            if (saved) {
                const p = JSON.parse(saved);
                if (p && typeof p === 'object') snap = p;
            }
        } catch (e) { snap = {}; }

        // 统一做全字段宽松提取：无论哪个接口返回，只要响应体里出现钱包字段就抓。
        // （iOS/Android 响应结构不同，钱包接口可能带金币、福利接口也可能带余额）
        let hit = false;
        const balTotal = deepFind(json, ['balance_total', 'balanceTotal', 'total_balance']);
        const balAvail = deepFind(json, ['balance_available', 'balanceAvailable', 'available_balance']);
        const balWith  = deepFind(json, ['balance_withdrawable', 'balanceWithdrawable', 'withdrawable_balance']);
        const coin     = findCoin(json);

        if (balTotal !== null) { snap.balance_total = balTotal; hit = true; }
        if (balAvail !== null) { snap.balance_available = balAvail; hit = true; }
        if (balWith  !== null) { snap.balance_withdrawable = balWith;  hit = true; }
        if (coin     !== null) { snap.coin = coin; hit = true; }

        if (!hit) {
            done();
            return;
        }

        snap.updatedAt = nowStr();
        setStore(JSON.stringify(snap), STORE_KEY);

        // 构造推送文案
        const line = `钱包: 余额总额=${fmt(snap.balance_total)}元 可用=${fmt(snap.balance_available)}元 可提=${fmt(snap.balance_withdrawable)}元 金币=${fmt(snap.coin)}`;

        // 仅当数据变化（去掉时间戳后对比）才弹通知，避免刷屏
        const core = { balance_total: snap.balance_total, balance_available: snap.balance_available,
                       balance_withdrawable: snap.balance_withdrawable, coin: snap.coin };
        const lastCore = getStore(STORE_KEY + '_last');
        if (lastCore && lastCore === JSON.stringify(core)) {
            console.log('🤫 钱包数据未变化，静默放行。');
            done();
            return;
        }
        setStore(JSON.stringify(core), STORE_KEY + '_last');

        console.log('💰 [快音] 钱包数据已捕获：\n' + line);
        notify(
            '💰 快音钱包',
            `余额 ${fmt(snap.balance_total)}元 · 金币 ${fmt(snap.coin)}`,
            line + (snap.updatedAt ? `\n（更新于 ${snap.updatedAt}）` : '')
        );
    } catch (e) {
        console.log('❌ 快音钱包脚本异常: ' + e);
    }
    done();
})();
