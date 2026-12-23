/**
 * 酷狗概念版 KG_CK 抓取脚本
 * 从 gateway.kugou.com/yutc/youth/* 的请求 URL query 中抓取：
 *   userid / token / mid / dfid
 * 组装 KG_CK = 备注#userid#token#mid#dfid
 * 兼容 Loon / Surge / Quantumult X，多账号自动去重，抓不到则静默放行。
 */
'use strict';

const STORE_KEY = 'kg_concept_ck_list';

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

// ---------- 工具函数 ----------
function getQuery(url, name) {
    const re = new RegExp('[?&]' + name + '=([^&#]*)');
    const m = String(url || '').match(re);
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
}
function mask(v) {
    if (!v) return '';
    return v.length > 8 ? v.slice(0, 4) + '****' + v.slice(-4) : v;
}

// ---------- 主逻辑 ----------
!(function () {
    try {
        if (typeof $request === 'undefined') {
            if (typeof $done !== 'undefined') $done({});
            return;
        }
        const url = $request.url || '';
        if (url.indexOf('/yutc/youth/') === -1) return;

        let userid = String(getQuery(url, 'userid')).trim();
        let token = String(getQuery(url, 'token')).trim();
        let mid = String(getQuery(url, 'mid')).trim();
        let dfid = String(getQuery(url, 'dfid')).trim();

        if (!userid || !token || !mid || !dfid) return;
        if (!/^\d+$/.test(userid)) return;

        // 备注：支持通过 $argument 传入（可选），不能含 #
        let note = '酷狗概念版';
        if (typeof $argument !== 'undefined' && $argument) {
            note = String($argument).trim().replace(/#/g, '') || '酷狗概念版';
        }

        const ck = note + '#' + userid + '#' + token + '#' + mid + '#' + dfid;

        let list = [];
        try {
            const saved = getStore(STORE_KEY);
            if (saved) {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed)) list = parsed;
            }
        } catch (e) { list = []; }

        let changed = false;
        const idx = list.findIndex(function (item) { return item.userid === userid; });
        if (idx === -1) {
            list.push({ userid: userid, ck: ck });
            changed = true;
        } else if (list[idx].ck !== ck) {
            list[idx].ck = ck;   // token 刷新后更新
            changed = true;
        }
        if (changed) setStore(JSON.stringify(list), STORE_KEY);

        const display = list.map(function (item, i) {
            return (i + 1) + '. ' + item.ck;
        }).join('\n');

        console.log('🎵 [酷狗概念版] 成功捕获 KG_CK：\n' + ck);
        console.log('📋 当前已保存 ' + list.length + ' 个账号：\n' + display);

        if (changed) {
            notify(
                '🎉 酷狗概念版 KG_CK 捕获成功',
                '账号 ' + mask(userid) + ' · 共 ' + list.length + ' 个账号',
                ck + '\n(完整 KG_CK 已打印至日志，请填入 kg-auto 的 secret KG_CK)'
            );
        } else {
            console.log('🤫 该账号凭证未变化，静默放行。');
        }
    } catch (e) {
        console.log('❌ 酷狗概念版 CK 脚本异常: ' + e);
    }
    if (typeof $done !== 'undefined') $done({});
})();
