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
		await page.goto(base + '/cgi-bin/luci/admin/services/flash-monitor/status');
		await page.locator('input[name="luci_username"]').fill('root');
		await page.locator('input[name="luci_password"]').fill(process.env.TEST_PASSWORD);
		await Promise.all([
			page.waitForNavigation(),
			page.locator('input[name="luci_password"]').press('Enter')
		]);

		const menuLink = page.locator('#topmenu a[href$="/services/flash-monitor"]');
		await menuLink.waitFor({ state: 'attached' });
		assert.equal((await menuLink.innerText()).trim(), zh ? '闪存健康' : 'Flash Health');
		await page.locator('#view h2').waitFor();
		assert.equal((await page.locator('#view h2').innerText()).trim(), zh ? '闪存健康' : 'Flash Health');
		await page.getByText(zh ? 'eMMC / NAND / NVMe / SATA 健康监控与主动告警' : 'eMMC / NAND / NVMe / SATA health monitoring and alerts').waitFor();
		await page.locator('.fm-device').first().waitFor();
		assert.ok(await page.locator('.fm-device').count() >= 1, 'expected at least one device card');
		await page.getByText('eMMC', { exact: true }).first().waitFor();
		await page.getByText('NAND / UBI').first().waitFor();
		await page.getByText('NVMe', { exact: true }).first().waitFor();
		await page.getByText('SATA SSD', { exact: true }).first().waitFor();
		console.log('PASS status page loaded rendered devices');

		await Promise.all([
			page.waitForNavigation({ timeout: 8000 }).catch(() => {}),
			page.getByText(zh ? '立即检查告警' : 'Check Alerts Now').click()
		]);
		await page.locator('.fm-device').first().waitFor();
		console.log('PASS manual check action');

		await page.locator('a[href$="/services/flash-monitor/settings"]').first().click();
		await page.locator('#cbi-flash-monitor').waitFor();
		await page.getByText(zh ? '闪存健康告警设置' : 'Flash Health Alert Settings', { exact: true }).waitFor();
		const interval = page.locator('input[id="widget.cbid.flash-monitor.main.interval"], input[name="cbid.flash-monitor.main.interval"]');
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
