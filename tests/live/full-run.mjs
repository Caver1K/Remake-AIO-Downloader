/**
 * Makes real zips with the real files from the internet, like a visitor.
 * Set "Seconds between two zips of one visitor" to 0 first, because it makes four zips in a row.
 *   node --test tests/live/full-run.mjs                                      the local site
 *   AIO_SITE=https://example.com/downloads/ node --test tests/live/full-run.mjs   any other site
 * The Wii U and the vWii are skipped if they are not published there.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, readDownload } from '../e2e/lib/helpers.mjs';

const PAGE = new URL(process.env.AIO_SITE ?? 'http://localhost:8080/downloads/');
let browser;

before(async () => {
	const proxy = process.env.HTTPS_PROXY && { server: process.env.HTTPS_PROXY, bypass: 'localhost' };
	browser = await chromium.launch({ proxy: proxy || undefined });
});
after(() => browser.close());

async function download(system, tick, slug = 'wii') {
	const page = await browser.newPage({ acceptDownloads: true });
	page.setDefaultTimeout(600_000);
	PAGE.searchParams.set('aio', slug);
	await page.goto(PAGE.href);
	await page.getByLabel('Your PC').selectOption(system);
	await tick(page);
	const failed = page.getByRole('alert').waitFor().then(async () => {
		throw new Error(`${await page.getByRole('alert').innerText()}\n\n${await page.locator('.aio-log').textContent()}`);
	});
	const ready = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Download ZIP' }).click();
	const result = await readDownload(await Promise.race([ready, failed]));
	failed.catch(() => {});
	await page.getByText('is ready').waitFor();
	const log = await page.locator('.aio-log').textContent();
	await page.close();
	return { ...result, log };
}

test('Standard Wii setup', async () => {
	const { files, log } = await download('windows', page => page.getByRole('button', { name: 'Standard Wii setup' }).click());
	for (const file of ['apps/usbloader_gx/boot.dol', 'apps/yawmME/boot.dol', 'apps/homebrew_browser/boot.dol', 'apps/Nintendont/boot.dol', 'apps/priiloader/boot.dol',
		'apps/LoadPriiloader/boot.dol', 'boot.elf', 'private/wii/title/A000/content.bin', 'uneoboot.dol', 'wad/USBLoaderGX_forwarder[UNEO]_Wii.wad',
		'wad/cIOS248[38]-d2x-v11-beta3.wad', 'wad/cIOS249[56]-d2x-v11-beta3.wad', 'wad/cIOS250[57]-d2x-v11-beta3.wad', 'wad/cIOS251[58]-d2x-v11-beta3.wad']) {
		assert.ok(files.includes(file), `${file} is missing. In the zip: ${files.join(', ')}`);
	}
	assert.deepEqual(files.filter(file => /^(LICENSE|README|Makefile|source\/|uneoboot\.elf|Homebrew Browser Guide|wad\/.*\/)/.test(file)), []);
	assert.doesNotMatch(log, /WARNING/);
});

for (const system of ['windows', 'linux', 'mac']) {
	test(`everything, for ${system}`, async () => {
		const { files, log } = await download(system, async page => {
			for (const box of await page.locator('.aio-item:not([hidden]) input').all()) {
				await box.check();
			}
		});
		assert.ok(files.some(file => file.startsWith('PC Tools/Tiny Wii Backup Manager/')), files.join(', '));
		assert.deepEqual(files.filter(file => /^(gcmm_|README|LICENSE)/.test(file)), []);
		assert.doesNotMatch(log, /WARNING/);
	});
}

const FILES = {
	'wii-u': ['wiiu/payload.elf', 'wiiu/payload.rpx', 'wiiu/payloads/default/payload.elf', 'wiiu/payloads/nanddumper/payload.elf', 'wiiu/apps/PayloadLoaderInstaller.wuhb',
		'wiiu/environments/aroma/root.rpx', 'wiiu/environments/aroma/modules/setup/00_mocha.rpx', 'wiiu/environments/aroma/modules/setup/30_bloopair.rpx', 'wiiu/apps/SaveMiiProcessMod/savemii.wuhb',
		'wiiu/apps/appstore/appstore.wuhb', ...['ftpiiu', 'sdcafiine', 'screenshot'].map(name => `wiiu/environments/aroma/plugins/${name}.wps`)],
	vwii: ['wiiu/apps/compat_installer/compat_installer.wuhb', 'wiiu/environments/aroma/plugins/evwii.wps', 'wiiu/apps/PriiloaderWiiUForwarder/PriiloaderWiiUForwarder.wuhb',
		...['usbloader_gx', 'yawmME', 'Nintendont', 'priiloader', 'LoadPriiloader', 'nanddumper_ios'].map(name => `apps/${name}/boot.dol`), 'uneoboot.dol', 'wad/USBLoaderGX_forwarder[UNEO]_vWii.wad',
		...['248[38]', '249[56]', '250[57]', '251[58]'].map(name => `wad/cIOS${name}-d2x-v11-beta3-vWii.wad`)],
};
for (const [slug, wanted] of Object.entries(FILES)) {
	test(`the preset of ${slug}`, async t => {
		const { consoles } = await (await fetch(new URL(`/wp-json/aio/v1/consoles?t=${Date.now()}`, PAGE))).json();
		if (!consoles.some(console => console.slug === slug)) {
			return t.skip('not published on this site');
		}
		const { files, log } = await download('windows', page => page.getByRole('button', { name: /^Standard / }).click(), slug);
		assert.deepEqual(wanted.filter(file => !files.includes(file)), [], files.join(', '));
		assert.deepEqual(files.filter(file => /^(LICENSE|README|info\.json|manifest\.install)|tiramisu|Wii\.wad$/.test(file) && !/vWii\.wad$/.test(file)), []);
		assert.doesNotMatch(log, /WARNING/);
	});
}
