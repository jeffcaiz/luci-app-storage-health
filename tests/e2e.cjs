// SPDX-License-Identifier: LicenseRef-NoAnthropic
// Only run against the ephemeral local test container.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

const base = process.env.BASE_URL || 'http://127.0.0.1:18982';
const zh = process.argv.includes('--zh');
const t = zh ? {
	storage: '存储',
	status: '状态',
	thresholds: '阈值',
	alerts: '告警',
	monitoring: '监控',
	deviceSections: ['寿命阈值', '闪存空间压力阈值', '文件系统使用率阈值', '温度阈值', 'NAND / UBI 阈值'],
	alertSections: ['告警行为', '通知渠道'],
	monitorSections: ['后台服务', '测试'],
	alertCountLabel: '告警数量',
	genericWebhook: '通用 Webhook',
	scriptLabel: '脚本',
	test: '测试',
	disable: '禁用',
	enable: '启用',
	disabled: '已禁用',
	testSuccess: '测试通知发送成功。',
	testResult: '测试结果',
	noChannels: '检查完成：发现需要告警的问题，但没有启用的通知渠道，未发送通知。',
	savedHint: '已保存的配置'
} : {
	storage: 'Storage',
	status: 'Status',
	thresholds: 'Thresholds',
	alerts: 'Alerts',
	monitoring: 'Monitoring',
	deviceSections: ['Life Thresholds', 'Flash Space Pressure Thresholds', 'Filesystem Usage Thresholds', 'Temperature Thresholds', 'NAND / UBI Thresholds'],
	alertSections: ['Alert Behavior', 'Notification Channels'],
	monitorSections: ['Background Service', 'Test'],
	alertCountLabel: 'Alert Count',
	genericWebhook: 'Generic Webhook',
	scriptLabel: 'Script',
	test: 'Test',
	disable: 'Disable',
	enable: 'Enable',
	disabled: 'Disabled',
	testSuccess: 'Test notification sent successfully.',
	testResult: 'Test Result',
	noChannels: 'Check completed: alerts required, but no notification channels are enabled; no notification was sent.',
	savedHint: 'saved configuration'
};

async function launch() {
	if (process.env.CHROME_PATH)
		return chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
	try {
		return await chromium.launch({ channel: 'chrome', headless: true });
	}
	catch (e) {
		return chromium.launch({ headless: true });
	}
}

async function openPage(page, tab) {
	await Promise.all([
		page.waitForURL(url => url.pathname.endsWith('/status/storage/' + tab)),
		page.locator(`#tabmenu a[href$="/status/storage/${tab}"]`).click()
	]);
	await page.locator('#cbi-storage-health').waitFor();
	await page.waitForTimeout(250);
}

async function pageTitle(page) {
	return page.locator('#sh-page-title').innerText();
}

async function pageSections(page) {
	return page.locator('#cbi-storage-health h3').evaluateAll(els => els.map(e => e.textContent.trim()));
}

async function applyChanges(page) {
	await page.locator('.cbi-page-actions .cbi-button-apply').click();
	await page.waitForTimeout(3000);
	await page.waitForLoadState('networkidle');
	await page.locator('#cbi-storage-health').waitFor();
}

function channelRows(page) {
	return page.locator('#cbi-storage-health-channel tbody tr').filter({ has: page.locator('button') });
}

async function clearChannels(page) {
	let deleted = false;
	for (let i = 0; i < 10 && await channelRows(page).count() > 0; i++) {
		await channelRows(page).first().locator('button').last().click();
		await page.waitForTimeout(800);
		deleted = true;
	}
	if (deleted)
		await applyChanges(page);
}

(async () => {
	const browser = await launch();
	try {
		const page = await browser.newPage();
		page.setDefaultTimeout(12000);
		await page.goto(base + '/cgi-bin/luci/admin/status/storage/status');
		await page.locator('input[name="luci_username"]').fill('root');
		await page.locator('input[name="luci_password"]').fill(process.env.TEST_PASSWORD);
		await Promise.all([
			page.waitForNavigation(),
			page.locator('input[name="luci_password"]').press('Enter')
		]);

		const menuLink = page.locator('#topmenu a[href$="/status/storage"]');
		await menuLink.waitFor({ state: 'attached' });
		assert.equal((await menuLink.innerText()).trim(), t.storage);
		const activeTab = page.locator('#tabmenu li.active a[href$="/status/storage/status"]');
		await activeTab.waitFor({ state: 'attached' });
		assert.equal((await activeTab.innerText()).trim(), t.status);
		await page.locator('.fm-device').first().waitFor();
		assert.equal(await pageTitle(page), t.storage);
		assert.equal(await page.locator('.fm-toolbar').count(), 0, 'status page should not show a toolbar');
		const titleBox = await page.locator('#sh-page-title').boundingBox();
		const tabBox = await page.locator('#tabmenu').boundingBox();
		assert.ok(titleBox && tabBox && titleBox.y < tabBox.y, 'page title should be above tabs');
		assert.ok(await page.locator('.fm-device').count() >= 1, 'expected at least one device card');
		await page.locator('#indicators [data-indicator="poll-status"]').waitFor({ state: 'attached' });
		assert.equal(await page.getByRole('button', { name: zh ? '刷新' : 'Refresh' }).count(), 0);
		assert.equal(await page.locator('.cbi-page-actions').count(), 0, 'status page should not show edit/apply footer');
		assert.ok((await page.locator('#maincontent').innerText()).includes(t.alertCountLabel), 'expected alert count label');
		for (const kind of ['eMMC', 'NAND / UBI', 'NVMe', 'SATA SSD'])
			await page.locator('.fm-device').filter({ hasText: kind }).first().waitFor();
		console.log('PASS status page title, devices and no toolbar');

		await Promise.all([
			page.waitForURL(url => url.pathname.endsWith('/status/storage/devices')),
			page.locator('#tabmenu a[href$="/status/storage/devices"]').click()
		]);
		await page.locator('#cbi-storage-health').waitFor();
		await page.waitForTimeout(250);
		const tabs = await page.locator('#tabmenu li a').evaluateAll(els => els.map(e => e.textContent.trim()));
		assert.deepEqual(tabs, [t.status, t.thresholds, t.alerts, t.monitoring]);
		assert.equal(await pageTitle(page), t.storage);
		assert.deepEqual(await pageSections(page), t.deviceSections);
		assert.equal(await page.locator('#cbi-storage-health .cbi-map-descr').count(), 0, 'threshold page should not show a page hint');
		assert.equal(await page.locator('#cbi-storage-health button.cbi-button-action').count(), 0, 'no test button on thresholds page');
		await openPage(page, 'alert');
		assert.equal(await pageTitle(page), t.storage);
		assert.deepEqual(await pageSections(page), t.alertSections);
		await openPage(page, 'monitor');
		assert.equal(await pageTitle(page), t.storage);
		assert.deepEqual(await pageSections(page), t.monitorSections);
		assert.equal(await page.locator('#cbi-storage-health button.cbi-button-action').count(), 1);
		console.log('PASS top-level tabs, titles and sections');

		await openPage(page, 'alert');
		await clearChannels(page);
		await page.locator('#cbi-storage-health-channel .cbi-section-create button').click();
		const modal = page.locator('.modal');
		await modal.waitFor();
		assert.equal(await modal.locator('select').inputValue(), 'webhook');
		await modal.locator('input[id*="url"]').fill('http://127.0.0.1/test-hook');
		await modal.locator('.cbi-button-positive').click();
		await page.waitForTimeout(1000);
		let row = channelRows(page).first();
		await row.waitFor();
		const rowText = await row.innerText();
		assert.match(rowText, new RegExp(t.genericWebhook));
		assert.match(rowText, /http:\/\/127\.0\.0\.1\/test-hook/);
		const actionLabels = await row.locator('button').allInnerTexts();
		assert.equal(actionLabels.length, 4);
		assert.equal(actionLabels[0], t.test);
		assert.equal(actionLabels[1], t.disable);
		console.log('PASS add channel row and actions');

		await applyChanges(page);
		row = channelRows(page).first();
		await row.locator('button').nth(0).click();
		await page.waitForTimeout(1500);
		const testNote = await page.locator('.alert-message').last().innerText();
		assert.ok(testNote.includes(t.testSuccess), testNote);
		console.log('PASS channel test action');

		await row.locator('button').nth(2).click();
		const editModal = page.locator('.modal');
		await editModal.waitFor();
		assert.equal(await editModal.locator('input[id*="url"]').inputValue(), 'http://127.0.0.1/test-hook');
		await editModal.locator('input[id*="url"]').fill('http://127.0.0.1/test-hook2');
		await editModal.locator('.cbi-button-positive').click();
		await page.waitForTimeout(1000);
		assert.match(await channelRows(page).first().innerText(), /http:\/\/127\.0\.0\.1\/test-hook2/);
		console.log('PASS edit channel modal');

		await channelRows(page).first().locator('button').nth(1).click();
		await page.waitForTimeout(1000);
		row = channelRows(page).first();
		assert.equal(await row.locator('button').nth(1).innerText(), t.enable);
		assert.equal(await row.locator('[data-channel-state]').count(), 1);
		assert.match(await row.innerText(), new RegExp(t.disabled, 'i'));
		await applyChanges(page);
		row = channelRows(page).first();
		assert.equal(await row.locator('button').nth(1).innerText(), t.enable);
		console.log('PASS disable channel persisted');

		await row.locator('button').nth(1).click();
		await page.waitForTimeout(1000);
		row = channelRows(page).first();
		assert.equal(await row.locator('button').nth(1).innerText(), t.disable);
		assert.equal(await row.locator('[data-channel-state]').count(), 0);
		await row.locator('button').nth(3).click();
		await page.waitForTimeout(1000);
		assert.equal(await channelRows(page).count(), 0);
		await applyChanges(page);
		assert.equal(await channelRows(page).count(), 0);
		console.log('PASS enable and delete channel');

		await page.locator('#cbi-storage-health-channel .cbi-section-create button').click();
		const scriptModal = page.locator('.modal');
		await scriptModal.waitFor();
		await scriptModal.locator('select').selectOption('script');
		await page.waitForTimeout(200);
		await scriptModal.locator('input[id*="path"]').fill('/bin/true');
		await scriptModal.locator('.cbi-button-positive').click();
		await page.waitForTimeout(1000);
		row = channelRows(page).first();
		await row.waitFor();
		const scriptText = await row.innerText();
		assert.match(scriptText, new RegExp(t.scriptLabel));
		assert.match(scriptText, /\/bin\/true/);
		await row.locator('button').nth(3).click();
		await page.waitForTimeout(1000);
		await applyChanges(page);
		assert.equal(await channelRows(page).count(), 0);
		console.log('PASS script channel type');

		await openPage(page, 'monitor');
		assert.deepEqual(await pageSections(page), t.monitorSections);
		assert.ok((await page.locator('#cbi-storage-health').innerText()).includes(t.savedHint), 'expected saved-config hint in Test section');
		await page.locator('#cbi-storage-health button.cbi-button-action').click();
		await page.waitForTimeout(2500);
		const resultNote = await page.locator('.alert-message').last().innerText();
		assert.ok(resultNote.includes(t.testResult), resultNote);
		assert.ok(resultNote.includes(t.noChannels), resultNote);
		await page.locator('#cbi-storage-health button.cbi-button-action').waitFor();
		console.log('PASS test section result');

		const interval = page.locator('input[id="widget.cbid.storage-health.main.interval"], input[name="cbid.storage-health.main.interval"]');
		await interval.waitFor();
		await interval.fill('7200');
		await applyChanges(page);
		assert.equal(await page.locator('#cbi-storage-health button.cbi-button-action').count(), 1);
		console.log('PASS monitoring settings saved');
	}
	finally {
		await browser.close();
	}
})().catch(err => {
	console.error(err);
	process.exit(1);
});
