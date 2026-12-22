/**
 * 酷我音乐 抢提现脚本 (Loon cron)
 *
 * 玩法：提现额度每天 0:00 / 09:00 / 13:00 / 17:00 / 20:00 刷新。
 * 在刷新点前几秒由 cron 触发，脚本读取抓包保存的 getWithdraw 链接，
 * 多账号并发、每账号多线程高频轮询，直到抢到 / 余额不足 / 链接失效。
 *
 * 凭证来源：kw_tx_capture.js 抓包存入 $persistentStore 的 kw_tx_url_list。
 * 链接含登录态与短信验证码票据，约 5 分钟有效，请抓包后尽快使用。
 *
 * 参数（可选，通过 $argument 逗号分隔覆盖，如 "3,400,120"）：
 *   [0] 并发线程数/账号  默认 3
 *   [1] 每线程最大请求次数 默认 400
 *   [2] 每次请求间隔毫秒  默认 120
 */
'use strict';

var STORE_KEY = 'kw_tx_url_list';

// ---------- 可调参数 ----------
var CONCURRENCY = 3;   // 每个账号并发线程数
var MAX_LOOP    = 400; // 每线程最多请求次数
var INTERVAL    = 120; // 每轮间隔（毫秒）
var REQ_TIMEOUT = 15000; // 单次请求超时（毫秒，Loon 单位是 ms）

var HEADERS = {
    'Host': 'integralapi.kuwo.cn',
    'Connection': 'keep-alive',
    'sec-ch-ua': '"Not A(Brand";v="99", "Android WebView";v="121", "Chromium";v="121"',
    'sec-ch-ua-mobile': '?1',
    'sec-ch-ua-platform': '"Android"',
    'Accept': 'application/json, text/plain, */*',
    'Origin': 'https://h5app.kuwo.cn',
    'X-Requested-With': 'cn.kuwo.player',
    'Sec-Fetch-Site': 'same-site',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
    'User-Agent': 'Mozilla/5.0 (Linux; Android 13; MEIZU 20 Build/TKQ1.221114.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.101 Mobile Safari/537.36/ kuwopage',
    'Accept-Language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7'
};

// ---------- 环境兼容 ----------
function getStore(key) {
    try {
        if (typeof $persistentStore !== 'undefined') return $persistentStore.read(key);
        if (typeof $prefs !== 'undefined') return $prefs.valueForKey(key);
    } catch (e) {}
    return null;
}
function notify(title, subtitle, body) {
    try {
        if (typeof $notify !== 'undefined') $notify(title, subtitle, body);
        else if (typeof $notification !== 'undefined') $notification.post(title, subtitle, body);
    } catch (e) {}
    console.log(title + '\n' + subtitle + '\n' + body);
}
function done() {
    if (typeof $done !== 'undefined') $done({});
}
function mask(v) {
    if (!v) return '';
    return v.length > 8 ? v.slice(0, 4) + '****' + v.slice(-4) : v;
}
function sleep(ms, cb) {
    try { setTimeout(cb, ms); } catch (e) { cb(); }
}

// 读取参数覆盖
function loadArgument() {
    try {
        if (typeof $argument === 'undefined' || !$argument) return;
        var a = String($argument).split(',');
        var c = parseInt(a[0], 10); if (c > 0) CONCURRENCY = c;
        var m = parseInt(a[1], 10); if (m > 0) MAX_LOOP = m;
        var s = parseInt(a[2], 10); if (s >= 0) INTERVAL = s;
    } catch (e) {}
}

// ---------- HTTP ----------
function httpGet(url, cb) {
    try {
        // Loon 的 timeout 单位是毫秒；node:'DIRECT' 强制直连国内接口，避免被全局代理绕到境外
        var opts = { url: url, headers: HEADERS, timeout: REQ_TIMEOUT };
        if (typeof $loon !== 'undefined') opts.node = 'DIRECT';
        $httpClient.get(opts, function (error, response, data) {
            cb(error, data);
        });
    } catch (e) {
        cb(String(e), null);
    }
}

// ---------- 响应分类 ----------
function classify(data) {
    var text = '';
    try {
        var j = JSON.parse(data);
        text = (j && j.data && j.data.text) || j.text || j.msg || j.message || '';
    } catch (e) {
        text = String(data || '');
    }
    text = String(text);
    // 成功
    if (text.indexOf('成功') >= 0 && text.indexOf('失败') < 0) {
        return { stop: true, ok: true, text: text };
    }
    // 不可继续：余额不足 / 已领取 / 次数用尽
    if (text.indexOf('余额不足') >= 0 || text.indexOf('已领取') >= 0 ||
        text.indexOf('积分不足') >= 0 || text.indexOf('次数') >= 0) {
        return { stop: true, ok: false, text: text };
    }
    // 链接失效 / 登录态过期
    if (text.indexOf('未登录') >= 0 || text.indexOf('登录') >= 0 ||
        text.indexOf('过期') >= 0 || text.indexOf('参数') >= 0 ||
        text.indexOf('验证码') >= 0) {
        return { stop: true, ok: false, text: '链接已失效：' + text };
    }
    return { stop: false, ok: false, text: text };
}

// ---------- 单账号：多线程高频轮询 ----------
function runAccount(task, onFinish) {
    var finished = 0;
    var result = null;

    function workerDone() {
        finished++;
        if (finished >= CONCURRENCY) {
            task.result = result;
            onFinish(task);
        }
    }

    function loop(count) {
        if (result) { workerDone(); return; }
        if (count >= MAX_LOOP) { workerDone(); return; }
        httpGet(task.url, function (error, data) {
            if (result) { workerDone(); return; }
            var r = error ? { stop: false, ok: false, text: '' } : classify(data);
            if (r.stop) {
                // 任一线程拿到终态即停掉整个账号
                result = { ok: r.ok, text: r.text, tries: count + 1 };
                workerDone();
            } else {
                sleep(INTERVAL, function () { loop(count + 1); });
            }
        });
    }

    for (var w = 0; w < CONCURRENCY; w++) loop(0);
}

// ---------- 入口 ----------
!(function () {
    try {
        loadArgument();
        var raw = getStore(STORE_KEY);
        var list = [];
        try {
            var parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) list = parsed;
        } catch (e) {}

        if (!list.length) {
            notify('🎵 酷我抢提现', '未找到凭证',
                '请先用抓包插件在酷我 App 里完成一次提现验证，捕获链接后本任务才能抢。');
            done();
            return;
        }

        console.log('🎵 酷我抢提现：' + list.length + ' 个账号，并发 ' + CONCURRENCY +
            '，上限 ' + MAX_LOOP + ' 次，间隔 ' + INTERVAL + 'ms');

        var results = [];
        var idx = 0;
        function next() {
            if (idx >= list.length) {
                // 汇总
                var okCount = 0, lines = [];
                for (var i = 0; i < results.length; i++) {
                    var r = results[i];
                    if (r.result && r.result.ok) okCount++;
                    lines.push('账号 ' + mask(r.uid) + '：' +
                        (r.result ? r.result.text : '无响应') +
                        (r.result && r.result.tries ? '（' + r.result.tries + ' 次）' : ''));
                }
                var sub = '成功 ' + okCount + '/' + results.length + ' 个账号';
                notify('🎵 酷我抢提现', sub, lines.join('\n'));
                done();
                return;
            }
            var item = list[idx++];
            var task = { uid: item.uid || '', url: item.url, result: null };
            runAccount(task, function (t) {
                results.push(t);
                next();
            });
        }
        next();
    } catch (e) {
        console.log('❌ 酷我抢提现脚本异常: ' + e);
        notify('🎵 酷我抢提现', '脚本异常', String(e).slice(0, 120));
        done();
    }
})();
