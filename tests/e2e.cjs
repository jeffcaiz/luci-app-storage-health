// SPDX-License-Identifier: LicenseRef-NoAnthropic
// Only run against the ephemeral local test container.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

const base = process.env.BASE_URL || 'http://127.0.0.1:18982';
const zh = process.argv.includes('--zh');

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
		assert.equal((await menuLink.innerText()).trim(), zh ? '存储' : 'Storage');
		const activeTab = page.locator('#tabmenu li.active a[href$="/status/storage/status"]');
		await activeTab.waitFor({ state: 'attached' });
		assert.equal((await activeTab.innerText()).trim(), zh ? '状态' : 'Status');
		await page.locator('.fm-device').first().waitFor();
		assert.ok(await page.locator('.fm-device').count() >= 1, 'expected at least one device card');
		await page.locator('#indicators [data-indicator="poll-status"]').waitFor({ state: 'attached' });
		assert.equal(await page.getByRole('button', { name: zh ? '刷新' : 'Refresh' }).count(), 0);
		assert.equal(await page.locator('.cbi-page-actions').count(), 0, 'status page should not show edit/apply footer');
		for (const kind of ['eMMC', 'NAND / UBI', 'NVMe', 'SATA SSD'])
			await page.locator('.fm-device').filter({ hasText: kind }).first().waitFor();
		console.log('PASS status page loaded rendered devices');

		await page.getByText(zh ? '立即检查告警' : 'Check Alerts Now').click();
		await page.waitForFunction(() => {
			const b = document.querySelector('.fm-toolbar-actions button');
			return b && !b.disabled;
		});
		await page.locator('.fm-device').first().waitFor();
		console.log('PASS manual check action');

		await page.locator('a[href$="/status/storage/settings"]').first().click();
		await page.locator('#cbi-storage-health').waitFor();
		await page.getByText(zh ? '存储健康告警设置' : 'Storage Health Alert Settings', { exact: true }).waitFor();
		const interval = page.locator('input[id="widget.cbid.storage-health.main.interval"], input[name="cbid.storage-health.main.interval"]');
		await interval.waitFor();
		await interval.fill('7200');
		await page.locator('.cbi-page-actions .cbi-button-apply').click();
		await page.waitForTimeout(3000);
		console.log('PASS settings page saved');
	}
	finally {
		await browser.close();
	}
})().catch(err => {
	console.error(err);
	process.exit(1);
});
