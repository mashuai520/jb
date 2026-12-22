/**
 * 酷我音乐 提现链接捕获脚本 (Loon / Surge / Quantumult X)
 *
 * 在酷我 App 里走一遍：进入提现 → 选择金额 → 发短信验证码 → 验证通过，
 * 此时 App 会请求 integralapi.kuwo.cn/.../getWithdraw，本脚本抓下这条完整 URL。
 * 该 URL（含登录态与验证码票据）有效期约 5 分钟，抓到后请尽快让抢提现任务使用。
 *
 * 存储：kw_tx_url_list（JSON 数组，元素 {url, uid, ts}），按 uid 去重，最新覆盖旧的。
 */
'use strict';

var STORE_KEY = 'kw_tx_url_list';

// ---------- 环境兼容 ----------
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
    console.log(title + '\n' + subtitle + '\n' + body);
    try {
        if (typeof $notify !== 'undefined') $notify(title, subtitle, body);
        else if (typeof $notification !== 'undefined') $notification.post(title, subtitle, body);
    } catch (e) {}
}
function done() {
    if (typeof $done !== 'undefined') $done({});
}
function parseQuery(url) {
    var obj = {};
    try {
        var q = String(url).split('?')[1] || '';
        q.split('&').forEach(function (pair) {
            var i = pair.indexOf('=');
            if (i < 0) return;
            var k = pair.slice(0, i), v = pair.slice(i + 1);
            try { k = decodeURIComponent(k); v = decodeURIComponent(v); } catch (e) {}
            obj[k.toLowerCase()] = v;
        });
    } catch (e) {}
    return obj;
}
function mask(v) {
    if (!v) return '';
    return v.length > 8 ? v.slice(0, 4) + '****' + v.slice(-4) : v;
}

// ---------- 主逻辑 ----------
!(function () {
    try {
        if (typeof $request === 'undefined' || !$request.url) { done(); return; }
        var url = String($request.url);
        if (url.indexOf('/getWithdraw') < 0) { done(); return; }

        var q = parseQuery(url);
        // 账号标识：优先 loginUid，其次 appUid / phone，用于多账号去重
        var uid = q['loginuid'] || q['appuid'] || q['phone'] || '';
        if (!uid) {
            console.log('⚠️ 未识别到账号标识，跳过');
            done();
            return;
        }

        var raw = getStore(STORE_KEY);
        var list = [];
        try {
            var parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) list = parsed;
        } catch (e) {}

        var item = { url: url, uid: String(uid), ts: Date.now() };
        var replaced = false;
        for (var i = 0; i < list.length; i++) {
            if (String(list[i].uid) === String(uid)) {
                list[i] = item;
                replaced = true;
                break;
            }
        }
        if (!replaced) list.push(item);

        setStore(JSON.stringify(list), STORE_KEY);
        notify('🎵 酷我提现', '链接已捕获' + (replaced ? '（更新）' : ''),
            '账号 ' + mask(String(uid)) + '\n共 ' + list.length + ' 个账号\n链接约 5 分钟有效，请尽快抢提现。');
        done();
    } catch (e) {
        console.log('❌ 酷我提现捕获异常: ' + e);
        done();
    }
})();
