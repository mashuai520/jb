const TITLE = "铛铛一下";
const STORE_KEY = "dd1x_tokens";
const LOCK_KEY = "dd1x_grab_lock";
const SLOT_COUNT = 10;

!(async () => {
    if (typeof $request !== "undefined") {
        let headers = $request.headers || {};
        let token = headers['token'] || headers['Token'] || "";

        if (token && token !== "null" && token.length > 10) {
            await sleep(Math.floor(Math.random() * 1000));

            let lastGrabTime = parseInt($persistentStore.read(LOCK_KEY) || "0");
            let nowTime = Date.now();

            if (nowTime - lastGrabTime < 5000) {
                console.log("拦截到并发请求，处于 5 秒冷却期内，静默跳过");
                return;
            }

            let oldData = $persistentStore.read(STORE_KEY);
            let tokenArr = oldData ? oldData.split('\n').map(t => t.trim()).filter(Boolean) : [];
            let existingTokens = new Set(tokenArr.map(item => item.split('#')[0].trim()));

            if (!existingTokens.has(token.trim())) {
                tokenArr.push(token.trim());
                $persistentStore.write(tokenArr.join('\n'), STORE_KEY);
                $persistentStore.write(Date.now().toString(), LOCK_KEY);

                $notification.post(TITLE, "🎉 成功抓取 Token", `已保存第 ${tokenArr.length} 个账号。`);
                console.log(`✅ Token 新增成功: ${token.substring(0, 15)}...`);
            } else {
                console.log("✅ Token 已存在，静默跳过");
            }
        }
    } else {
        console.log(`==== 开始执行 ${TITLE} 任务 ====`);

        let manualList = getManualTokens();
        let storeData = $persistentStore.read(STORE_KEY) || "";
        let storeList = storeData.split('\n').map(t => t.trim()).filter(Boolean);

        let mergedList = mergeTokens(manualList, storeList);

        if (mergedList.length === 0) {
            $notification.post(TITLE, "❌ 执行失败", "未找到 Token！请在插件参数填入账号1~10Token，或先去微信小程序抓包提取。");
            return;
        }

        console.log(`手动配置 ${manualList.length} 个，持久化存储 ${storeList.length} 个，去重合并后共 ${mergedList.length} 个账号...`);

        let allSummary = [];

        for (let i = 0; i < mergedList.length; i++) {
            console.log(`\n--- 正在执行账号 [${i + 1}] ---`);
            let resultMsg = await runAccount(mergedList[i], i + 1);
            allSummary.push(resultMsg);
            if (i < mergedList.length - 1) await sleep(3000);
        }

        console.log(`\n==== ${TITLE} 全部任务执行结束 ====`);
        $notification.post(TITLE, `✅ 任务执行完毕 (共 ${mergedList.length} 个账号)`, allSummary.join('\n\n'));
    }
})().catch(err => {
    console.log("❌ 脚本执行发生严重错误: " + err);
}).finally(() => {
    $done({});
});

function getManualTokens() {
    let manualList = [];

    if (typeof $argument !== "undefined" && $argument !== null) {
        if (Array.isArray($argument)) {
            extractFromArray($argument);
        } else if (typeof $argument === "string" && $argument.trim()) {
            let trimmed = $argument.trim();
            if (trimmed.startsWith("[")) {
                try {
                    let arr = JSON.parse(trimmed);
                    if (Array.isArray(arr)) {
                        extractFromArray(arr);
                    }
                } catch (e) {
                    console.log("解析 $argument 数组失败: " + e);
                }
            } else if (trimmed.startsWith("{")) {
                try {
                    let obj = JSON.parse(trimmed);
                    if (obj && typeof obj === "object") {
                        for (let i = 1; i <= SLOT_COUNT; i++) {
                            let val = obj[`账号${i}Token`] ?? obj[`t${i}`] ?? "";
                            pushSlotToken(manualList, val, i);
                        }
                    }
                } catch (e) {}
            } else {
                trimmed.split("&").forEach(pair => {
                    let idx = pair.indexOf("=");
                    if (idx > -1) {
                        let k = decodeURIComponent(pair.slice(0, idx)).trim();
                        let v = decodeURIComponent(pair.slice(idx + 1)).trim();
                        let m = k.match(/^t(\d+)$/);
                        if (m) {
                            let slotIdx = parseInt(m[1], 10);
                            if (slotIdx >= 1 && slotIdx <= SLOT_COUNT) {
                                pushSlotToken(manualList, v, slotIdx);
                            }
                        }
                    }
                });
            }
        } else if (typeof $argument === "object") {
            for (let i = 1; i <= SLOT_COUNT; i++) {
                let val = $argument[`账号${i}Token`] ?? $argument[`t${i}`] ?? "";
                pushSlotToken(manualList, val, i);
            }
        }
    }

    function extractFromArray(arr) {
        for (let i = 0; i < SLOT_COUNT && i < arr.length; i++) {
            pushSlotToken(manualList, arr[i], i + 1);
        }
    }

    return manualList;
}

function pushSlotToken(targetArr, raw, slotIndex) {
    if (raw === undefined || raw === null) return;
    let str = String(raw).trim();
    if (!str || str === "null" || (str.startsWith("{") && str.endsWith("}"))) return;

    let hashIdx = str.indexOf("#");
    let tk = (hashIdx > -1 ? str.slice(0, hashIdx) : str).trim();
    if (!tk || tk.length < 5) return;

    let remark = (hashIdx > -1 ? str.slice(hashIdx + 1).trim() : "") || `手动账号${slotIndex}`;
    targetArr.push(`${tk}#${remark}`);
}

function mergeTokens(manualArr, storeArr) {
    let seen = new Set();
    let finalArr = [];

    for (let item of manualArr) {
        let tk = item.split("#")[0].trim();
        if (tk && !seen.has(tk)) {
            seen.add(tk);
            finalArr.push(item);
        }
    }

    for (let item of storeArr) {
        let tk = item.split("#")[0].trim();
        if (tk && !seen.has(tk)) {
            seen.add(tk);
            finalArr.push(item);
        }
    }

    return finalArr;
}

async function runAccount(tokenStr, index) {
    let hashIdx = tokenStr.indexOf("#");
    let token = (hashIdx > -1 ? tokenStr.slice(0, hashIdx) : tokenStr).trim();
    let remark = (hashIdx > -1 ? tokenStr.slice(hashIdx + 1).trim() : "") || `账号[${index}]`;

    const baseUrl = 'https://vues.dd1x.cn';
    const channelId = "154";
    const headers = {
        "token": token,
        "content-type": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541923) XWEB/19823",
        "Referer": "https://servicewechat.com/wxe378d2d7636c180e/824/page-frame.html"
    };

    let summary = [];

    try {
        let signRes = await request("GET", `${baseUrl}/api/v2/sign_join`, headers);
        if (signRes && signRes.code === 0) {
            summary.push(`📝 签到: ${signRes.data?.name || "成功"}`);
            console.log(`[${remark}] ✅ 签到成功`);
        } else {
            summary.push(`📝 签到: ${signRes?.msg || signRes?.message || "失败或已签到"}`);
        }
        await sleep(1500);

        let lotteryInfo = await request("GET", `${baseUrl}/front/activity/get_lottery_info?id=13&channelId=${channelId}`, headers);
        let drawChances = parseInt(lotteryInfo?.data?.member_count || 0);

        let prizeList = [];
        for (let j = 0; j < drawChances; j++) {
            await sleep(2000 + Math.random() * 1000);
            let drawRes = await request("GET", `${baseUrl}/front/activity/get_lottery_result?id=13`, headers);
            if (drawRes && drawRes.code === 0) {
                let prizeName = drawRes.data?.prizeName || drawRes.data?.goodName || "未知奖品";
                prizeList.push(prizeName);
            }
        }
        summary.push(`🎰 抽奖: ${prizeList.length > 0 ? prizeList.join("、") : "0次机会"}`);

        let accountRes = await request("GET", `${baseUrl}/api/h/get_account_detailed`, headers);
        let totalMoneyRaw = accountRes?.data?.total || 0;
        let totalMoney = parseFloat(totalMoneyRaw);
        summary.push(`💰 余额: ${totalMoney.toFixed(2)} 元`);

        if (totalMoney >= 0.3) {
            let tradeListRes = await request("GET", `${baseUrl}/api/h/get_withdrawal_trade_list`, headers);
            let tradeList = tradeListRes?.data || [];

            let availableTrades = [];
            if (Array.isArray(tradeList)) {
                availableTrades = tradeList.filter(item => item.disabled !== true && parseFloat(item.money || 0) > 0);
            } else if (tradeList.list && Array.isArray(tradeList.list)) {
                availableTrades = tradeList.list.filter(item => item.disabled !== true && parseFloat(item.money || 0) > 0);
            }

            if (availableTrades.length > 0) {
                let moneyStr = totalMoney.toFixed(2);
                let payload = JSON.stringify({
                    "totalMoney": moneyStr,
                    "type": 1,
                    "withdrawalDetailPojoList": availableTrades
                });
                let withdrawRes = await request("POST", `${baseUrl}/api/h/withdrawal`, headers, payload);

                if (withdrawRes && (withdrawRes.code === 0 || withdrawRes.msg === "success" || withdrawRes.message === "success")) {
                    summary.push(`💸 提现: 提现成功 ${moneyStr} 元`);
                    console.log(`[${remark}] 💸 提现成功: ${moneyStr} 元`);
                } else {
                    let failMsg = withdrawRes?.msg || withdrawRes?.message || "未知原因";
                    summary.push(`💸 提现: 失败 (${failMsg})`);
                    console.log(`[${remark}] ❌ 提现失败: ${failMsg}`);
                }
            } else {
                summary.push(`💸 提现: 无可用单`);
            }
        } else {
            summary.push(`💸 提现: 未满0.3`);
        }

    } catch (e) {
        summary.push(`❌ 异常: ${e.message || e}`);
    }

    return `【${remark}】\n${summary.join('\n')}`;
}

function request(method, url, headers, body = null) {
    return new Promise((resolve) => {
        let options = { url: url, headers: headers };
        if (body) options.body = body;

        let callback = (error, response, data) => {
            if (error) resolve(null);
            else {
                try { resolve(data ? JSON.parse(data) : null); }
                catch (e) { resolve(data); }
            }
        };

        if (method === "POST") $httpClient.post(options, callback);
        else $httpClient.get(options, callback);
    });
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}
