/**
 * WorkBuddy 完整凭证抓取脚本
 * 抓取 ACCESS_TOKEN#UID#备注#REFRESH_TOKEN
 *  - ACCESS_TOKEN : 请求头 Authorization: Bearer <JWT>
 *  - UID          : 请求头 X-User-Id / X-User-ID / uid
 *  - REFRESH_TOKEN: 请求头 X-Refresh-Token / 响应体 refreshToken / refresh_token
 * 三个值不一定出现在同一个请求, 脚本按 uid 跨请求累积, 凑齐后输出完整凭证。
 * 兼容 Loon / Surge / Quantumult X, 多账号去重, 抓不全时静默放行。
 */
'use strict';

const STORE_KEY = 'wb_auth_list';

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
function parseBody(body) {
    if (!body) return {};
    try {
        const j = JSON.parse(body);
        if (j && typeof j === 'object') return j;
    } catch (e) {}
    const obj = {};
    String(body).split('&').forEach(function (pair) {
        const i = pair.indexOf('=');
        if (i < 0) return;
        let k = pair.slice(0, i), v = pair.slice(i + 1);
        try { k = decodeURIComponent(k); v = decodeURIComponent(v); } catch (e) {}
        obj[k.toLowerCase()] = v;
    });
    return obj;
}
// 从对象里找 refresh token(支持 data 嵌套)
function findRefresh(o) {
    if (!o || typeof o !== 'object') return '';
    const keys = ['refresh_token', 'refreshtoken', 'refreshToken', 'refresh'];
    for (const k of keys) if (o[k] && typeof o[k] === 'string') return o[k];
    for (const nest of ['data', 'Data']) {
        if (o[nest] && typeof o[nest] === 'object') {
            for (const k of keys) if (o[nest][k] && typeof o[nest][k] === 'string') return o[nest][k];
        }
    }
    return '';
}
function isJWT(v) {
    return typeof v === 'string' && v.indexOf('eyJ') === 0;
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
        const reqBody = parseBody($request.body);
        // http-response 阶段才有 $response.body
        let respBody = {};
        if (typeof $response !== 'undefined' && $response && $response.body) {
            respBody = parseBody($response.body);
        }

        // 1) ACCESS_TOKEN: Authorization: Bearer xxx -> 响应体 -> 请求体
        let access = '';
        const auth = String(headers['authorization'] || '').trim();
        const m = /^Bearer\s+(.+)$/i.exec(auth);
        if (m) access = m[1].trim();
        if (!access) {
            // 刷新接口响应里常带新 token(data.token / accessToken)
            for (const o of [respBody, reqBody]) {
                if (!o || typeof o !== 'object') continue;
                access = String(o['access_token'] || o['accessToken'] || o['token'] || '').trim();
                if (o.data && typeof o.data === 'object') {
                    access = String(o.data['access_token'] || o.data['accessToken'] || o.data['token'] || '').trim() || access;
                }
                if (access) break;
            }
        }
        if (access && !isJWT(access)) access = '';

        // 2) UID: X-User-Id 等
        let uid = headers['x-user-id'] || headers['x-userid'] || headers['uid'] ||
                  reqBody['uid'] || reqBody['user_id'] || '';
        uid = String(uid).trim();

        // 3) REFRESH_TOKEN: 请求头 X-Refresh-Token -> 响应体 -> 请求体
        let refresh = String(headers['x-refresh-token'] || headers['x-refreshtoken'] || '').trim();
        if (!refresh) refresh = findRefresh(respBody);
        if (!refresh) refresh = findRefresh(reqBody);
        if (refresh && !isJWT(refresh)) refresh = '';

        // 备注: $argument 传入
        let note = '';
        if (typeof $argument !== 'undefined' && $argument) note = String($argument).trim();

        if (!access && !refresh && !uid) return; // 无关请求静默放行

        // 读取已有列表(按 uid 索引)
        let list = [];
        try {
            const saved = getStore(STORE_KEY);
            if (saved) {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed)) list = parsed;
            }
        } catch (e) { list = []; }

        let changed = false;

        // 定位账号: 优先 uid, 其次 token, 其次 refresh(三个值分散在不同请求, 任一命中即同一账号)
        let acc = null;
        if (uid) acc = list.find(function (x) { return x.uid === uid; });
        if (!acc && access) acc = list.find(function (x) { return x.token === access; });
        if (!acc && refresh) acc = list.find(function (x) { return x.refresh === refresh; });

        if (acc) {
            // 命中已有账号: 用本次抓到的字段补全(只覆盖非空)
            if (uid && !acc.uid) { acc.uid = uid; changed = true; }
            if (access && acc.token !== access) { acc.token = access; changed = true; }
            if (refresh && acc.refresh !== refresh) { acc.refresh = refresh; changed = true; }
            if (note && !acc.remark) { acc.remark = note; changed = true; }
        } else if (access || refresh) {
            // 未命中: 新建碎片记录(可能暂时没有 uid, 后续请求再补)
            list.push({ uid: uid || '', token: access || '', refresh: refresh || '', remark: note });
            changed = true;
        }

        // 合并碎片: 无 uid 的记录若 token/refresh 能对上带 uid 的账号, 并入后删除
        for (let i = list.length - 1; i >= 0; i--) {
            const a = list[i];
            if (a.uid) continue;
            const matched = list.find(function (x) {
                if (!x.uid || x === a) return false;
                return (a.token && x.token === a.token) || (a.refresh && x.refresh === a.refresh);
            });
            if (matched) {
                if (!matched.token && a.token) matched.token = a.token;
                if (!matched.refresh && a.refresh) matched.refresh = a.refresh;
                list.splice(i, 1);
                changed = true;
            }
        }

        // 兜底: 仅一个带 uid 账号且它缺 refresh, 同时存在一条"只有 refresh"的碎片 -> 并入
        // (单账号场景最常见; 多账号不做, 避免串号)
        const withUid = list.filter(function (x) { return x.uid; });
        const onlyRefresh = list.filter(function (x) { return !x.uid && x.refresh && !x.token; });
        if (withUid.length === 1 && onlyRefresh.length) {
            const acc0 = withUid[0];
            if (!acc0.refresh) {
                acc0.refresh = onlyRefresh[0].refresh;
                list = list.filter(function (x) { return x !== onlyRefresh[0]; });
                changed = true;
            }
        }

        // 输出: 三段齐全的账号
        const complete = [];
        const partial = [];
        list.forEach(function (a, i) {
            const line = a.token + '#' + (a.uid || '(待补全UID)') + '#' + (a.remark || '账号') + '#' + (a.refresh || '(待补全REFRESH)');
            if (a.token && a.uid && a.refresh) complete.push(line);
            else partial.push(mask(a.uid || a.token) + ' 缺' + (!a.token ? 'TOKEN' : !a.uid ? 'UID' : 'REFRESH'));
        });

        if (changed) setStore(JSON.stringify(list), STORE_KEY);

        if (complete.length) {
            const display = complete.map(function (x, i) { return (i + 1) + '. ' + x; }).join('\n');
            console.log('🔑 [WorkBuddy] 成功捕获完整凭证 ACCESS_TOKEN#UID#备注#REFRESH_TOKEN：\n' + display);
            notify('🎉 WorkBuddy 凭证捕获成功',
                '共 ' + complete.length + ' 个账号已凑齐',
                '完整凭证已打印至脚本日志, 请前往复制。');
        } else if (partial.length) {
            console.log('⏳ [WorkBuddy] 已抓到部分字段, 等待其余请求补全: ' + partial.join(', '));
        }
    } catch (e) {
        console.log('❌ WorkBuddy 凭证脚本异常: ' + e);
    }
    if (typeof $done !== 'undefined') $done({});
})();
