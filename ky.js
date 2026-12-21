/**
 * 快音 KY_AUTH 抓取脚本
 * 从 api.kaixinyf.cn 的任意请求中抓取：
 *   device-id      -> 请求头 device-id
 *   refresh_token  -> Cookie 里的 refresh_token=xxx（iOS 客户端实测在 Cookie 中）
 * 组装 KY_AUTH = device_id#refresh_token[#备注]
 * 兼容 Loon / Surge / Quantumult X，多账号自动去重，抓不到则静默放行。
 */
'use strict';

const STORE_KEY = 'ky_auth_list';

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
function lowerHeaders(h) {
    const out = {};
    for (const k in (h || {})) out[k.toLowerCase()] = h[k];
    return out;
}
// Cookie 可能是单个合并字符串，也可能拆成多个 cookie 头，这里统一解析
function parseCookies(headers) {
    const jar = {};
    for (const k in headers) {
        if (k.toLowerCase() !== 'cookie') continue;
        let v = headers[k];
        if (Array.isArray(v)) v = v.join('; ');
        String(v).split(';').forEach(function (pair) {
            const i = pair.indexOf('=');
            if (i < 0) return;
            const ck = pair.slice(0, i).trim();
            let cv = pair.slice(i + 1).trim();
            try { cv = decodeURIComponent(cv); } catch (e) {}
            jar[ck.toLowerCase()] = cv;
        });
    }
    return jar;
}
function decodeForm(body) {
    const obj = {};
    if (!body) return obj;
    try {
        const j = JSON.parse(body);
        if (j && typeof j === 'object') {
            for (const k in j) obj[k.toLowerCase()] = j[k];
            return obj;
        }
    } catch (e) {}
    String(body).split('&').forEach(function (pair) {
        const i = pair.indexOf('=');
        if (i < 0) return;
        let k = pair.slice(0, i), v = pair.slice(i + 1);
        try { k = decodeURIComponent(k); v = decodeURIComponent(v); } catch (e) {}
        obj[k.toLowerCase()] = v;
    });
    return obj;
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

        const headers = lowerHeaders($request.headers);
        const cookies = parseCookies(headers);
        const bodyObj = decodeForm($request.body);

        // device_id：请求头 device-id 优先（iOS 实测在此），其次 cookie / 请求体
        let deviceId = headers['device-id'] || headers['device_id'] ||
                       cookies['device_id'] || bodyObj['device_id'] || '';
        // refresh_token：Cookie 优先（iOS 实测在此），其次请求体 / 请求头
        let refreshToken = cookies['refresh_token'] || bodyObj['refresh_token'] ||
                           headers['refresh-token'] || '';

        // 备注：支持通过 $argument 传入（可选）
        let note = '';
        if (typeof $argument !== 'undefined' && $argument) {
            note = String($argument).trim();
        }

        deviceId = String(deviceId).trim();
        refreshToken = String(refreshToken).trim();

        if (!deviceId || !refreshToken) {
            // 高频请求里大部分不含凭证，静默放行，避免刷屏
            return;
        }

        // 只接受 JWT 形态的 refresh_token，避免抓到脏值
        if (refreshToken.indexOf('eyJ') !== 0) {
            console.log('⚠️ refresh_token 形态异常，已跳过: ' + refreshToken.slice(0, 20));
            if (typeof $done !== 'undefined') $done({});
            return;
        }

        // 组装 KY_AUTH（顺序：device_id#refresh_token）
        const auth = deviceId + '#' + refreshToken + (note ? '#' + note : '');

        // 读取已有列表并去重（按 device_id）
        let list = [];
        try {
            const saved = getStore(STORE_KEY);
            if (saved) {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed)) list = parsed;
            }
        } catch (e) { list = []; }

        let changed = false;
        const idx = list.findIndex(function (item) { return item.id === deviceId; });
        if (idx === -1) {
            list.push({ id: deviceId, auth: auth });
            changed = true;
        } else if (list[idx].auth !== auth) {
            list[idx].auth = auth;   // refresh_token 刷新后更新
            changed = true;
        }

        if (changed) setStore(JSON.stringify(list), STORE_KEY);

        const display = list.map(function (item, i) {
            return (i + 1) + '. ' + item.auth;
        }).join('\n');

        console.log('🔑 [快音] 成功捕获 KY_AUTH：\n' + auth);
        console.log('📋 当前已保存 ' + list.length + ' 个账号：\n' + display);

        if (changed) {
            notify(
                '🎉 快音凭证捕获成功',
                '设备 ' + mask(deviceId) + ' · 共 ' + list.length + ' 个账号',
                '完整 KY_AUTH 已打印至日志，请前往日志复制。'
            );
        } else {
            console.log('🤫 该账号凭证未变化，静默放行。');
        }
    } catch (e) {
        console.log('❌ 快音凭证脚本异常: ' + e);
    }
    if (typeof $done !== 'undefined') $done({});
})();
