/**
 * 酷狗音乐 提现凭证捕获脚本 (Loon / Surge / Quantumult X)
 *
 * 用途：在酷狗 App 里进提现页、绑定微信、发起一次提现验证，
 * 本脚本从提现相关请求/响应里抓下 token / userid / mid / dfid / 微信openid / nickname，
 * 按 userid 合并去重存入 $persistentStore 的 kg_tx_accounts。
 *
 * 抓包来源（实读 gateway.kugou.com/yutc/youth/v1/... 提现接口）：
 *   - 请求参数 URL query 里有 token / userid / mid / uuid / dfid
 *   - 微信 openid / nickname 在提现页某请求里明文出现（清缓存后进提现页抓一次），
 *     也可能在 POST body 或响应里 —— 本脚本对 URL/body/response 都做宽泛匹配。
 *
 * 提示：openid 若抓不到，说明该请求被加密，请手动在 lpx 参数
 * 「微信绑定」里按 备注#openid#nickname 填，脚本会以手动值为准。
 *
 * 存储：kg_tx_accounts（JSON 数组，元素 {uid, token, mid, dfid, openid, nickname, ts}）
 */
'use strict';

var STORE_KEY = 'kg_tx_accounts';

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
    v = String(v);
    return v.length > 8 ? v.slice(0, 4) + '****' + v.slice(-4) : v;
}
// 从任意文本里宽泛找 openid / nickname（兼容 query 串、JSON、form 表单）
function findField(text, names) {
    if (!text) return '';
    text = String(text);
    for (var i = 0; i < names.length; i++) {
        var n = names[i];
        var re = new RegExp('["\']?' + n + '["\']?\\s*[:=]\\s*["\']?([^"\'&,\\s}]+)', 'i');
        var m = text.match(re);
        if (m && m[1]) {
            try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
        }
    }
    return '';
}

// ---------- 主逻辑 ----------
!(function () {
    try {
        var url = (typeof $request !== 'undefined' && $request.url) ? String($request.url) : '';
        var respBody = (typeof $response !== 'undefined' && $response.body) ? String($response.body) : '';
        var reqBody = (typeof $request !== 'undefined' && $request.body) ? String($request.body) : '';
        var all = url + '\n' + reqBody + '\n' + respBody;

        // 只处理酷狗提现/用户相关请求，避免噪声
        if (!/gateway\.kugou\.com|yutc|youth\/v1/.test(all)) { done(); return; }

        var q = parseQuery(url);
        var token = q['token'] || findField(all, ['token']);
        var uid   = q['userid'] || q['user_id'] || findField(all, ['userid', 'user_id']);
        var mid   = q['mid'] || findField(all, ['mid']);
        var dfid  = q['dfid'] || findField(all, ['dfid']);
        var openid = findField(all, ['openid', 'wx_openid', 'wxopenid']);
        var nickname = findField(all, ['nickname', 'wx_nickname', 'nick_name']);

        if (!uid && !token) {
            console.log('⚠️ 未识别到 token/userid，跳过（请在提现页触发请求）');
            done();
            return;
        }
        var key = uid || token;

        var raw = getStore(STORE_KEY);
        var list = [];
        try {
            var parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) list = parsed;
        } catch (e) {}

        var item = null;
        for (var i = 0; i < list.length; i++) {
            if (String(list[i].uid || list[i].token) === String(key)) { item = list[i]; break; }
        }
        var isNew = !item;
        if (!item) {
            item = { uid: '', token: '', mid: '', dfid: '', openid: '', nickname: '', ts: Date.now() };
            list.push(item);
        }
        // 合并：只在抓到新值时覆盖，避免分散在多个请求里的信息互相冲掉
        var changed = false;
        [['uid', uid], ['token', token], ['mid', mid], ['dfid', dfid],
         ['openid', openid], ['nickname', nickname]].forEach(function (p) {
            if (p[1] && String(item[p[0]]) !== String(p[1])) { item[p[0]] = p[1]; changed = true; }
        });
        if (!changed && !isNew) { done(); return; }
        item.ts = Date.now();

        setStore(JSON.stringify(list), STORE_KEY);
        var got = [];
        if (item.token) got.push('token');
        if (item.openid) got.push('openid');
        notify('🎵 酷狗提现', (isNew ? '已捕获账号' : '已更新凭证'),
            '账号 ' + mask(item.uid || item.token) + '\n' +
            '本次抓到: ' + (got.join(' + ') || '部分字段') + '\n' +
            '共 ' + list.length + ' 个账号' +
            (item.token && item.openid ? '\n✅ 凭证齐全，可参与定时抢兑' :
             '\n⚠️ 还缺 ' + (!item.token ? 'token ' : '') + (!item.openid ? 'openid（清缓存进提现页再抓，或在参数里手填）' : '')));
        done();
    } catch (e) {
        console.log('❌ 酷狗提现捕获异常: ' + e);
        done();
    }
})();
