/**
 * 快音钱包数据脚本 (Loon / Surge / Quantumult X)
 *
 * 两种运行模式，脚本自动识别：
 *   1) 抓包模式（http-response）：拦截钱包/福利接口响应，静默提取金额与金币写入快照，不弹通知。
 *   2) 定时模式（cron，每天 9:30）：读取快照，推送一次完整的钱包信息（金额 + 金币）。
 *
 * 提取字段：
 *   余额总额 / 可用 / 可提 <- /api/me/wallet (data.profile)
 *   金币                   <- /api/welfare/myWelfareNew (data.userInfo)
 *
 * 特性：
 * - 字段名宽松匹配（递归查找 + 多别名），兼容 iOS/Android 响应差异
 * - 抓包静默，不再每次请求都弹通知，避免刷屏
 * - 缺失字段显示 —，不再出现 None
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
    for (const k of want) {
        if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
    }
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
    } catch (e) {
        return '';
    }
}
function readSnap() {
    try {
        const saved = getStore(STORE_KEY);
        if (saved) {
            const p = JSON.parse(saved);
            if (p && typeof p === 'object') return p;
        }
    } catch (e) {}
    return {};
}
function walletLine(snap) {
    return `钱包: 余额总额=${fmt(snap.balance_total)}元 可用=${fmt(snap.balance_available)}元 可提=${fmt(snap.balance_withdrawable)}元 金币=${fmt(snap.coin)}`;
}

// ---------- 模式识别 ----------
// cron 定时脚本没有 $request / $response；插件里也可显式传 argument="push"
function isPushMode() {
    try {
        if (typeof $argument !== 'undefined' && $argument) {
            const a = String($argument).toLowerCase();
            if (a.indexOf('push') >= 0) return true;
            if (a.indexOf('capture') >= 0) return false;
        }
    } catch (e) {}
    return (typeof $request === 'undefined' && typeof $response === 'undefined');
}

// ---------- 抓包模式：静默写入快照，不推送 ----------
function captureMode() {
    if (typeof $response === 'undefined' || !$response.body) { done(); return; }
    const json = parseBody($response.body);
    if (!json || Object.keys(json).length === 0) { done(); return; }

    const snap = readSnap();
    let hit = false;
    const balTotal = deepFind(json, ['balance_total', 'balanceTotal', 'total_balance']);
    const balAvail = deepFind(json, ['balance_available', 'balanceAvailable', 'available_balance']);
    const balWith = deepFind(json, ['balance_withdrawable', 'balanceWithdrawable', 'withdrawable_balance']);
    const coin = findCoin(json);
    if (balTotal !== null) { snap.balance_total = balTotal; hit = true; }
    if (balAvail !== null) { snap.balance_available = balAvail; hit = true; }
    if (balWith !== null) { snap.balance_withdrawable = balWith; hit = true; }
    if (coin !== null) { snap.coin = coin; hit = true; }
    if (!hit) { done(); return; }

    snap.updatedAt = nowStr();
    setStore(JSON.stringify(snap), STORE_KEY);
    console.log('💰 [快音] 钱包快照已静默更新：' + walletLine(snap));
    done();
}

// ---------- 定时模式：读取快照，推送一次钱包信息 ----------
function pushMode() {
    const snap = readSnap();
    const line = walletLine(snap);
    if (!snap || Object.keys(snap).length === 0) {
        console.log('⚠️ [快音] 暂无钱包快照，等待 App 抓包后再推送。');
        notify('💰 快音钱包', '今日暂无数据', '尚未抓到钱包数据，请打开快音 App 触发一次。');
        done();
        return;
    }
    console.log('💰 [快音] 每日钱包推送：\n' + line);
    notify(
        '💰 快音钱包',
        `余额 ${fmt(snap.balance_total)}元 · 金币 ${fmt(snap.coin)}`,
        line + (snap.updatedAt ? `\n（数据更新于 ${snap.updatedAt}）` : '')
    );
    done();
}

// ---------- 入口 ----------
!(function () {
    try {
        if (isPushMode()) pushMode();
        else captureMode();
    } catch (e) {
        console.log('❌ 快音钱包脚本异常: ' + e);
        done();
    }
})();
