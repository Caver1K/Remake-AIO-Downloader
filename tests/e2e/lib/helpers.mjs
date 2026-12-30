import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { JSZip } from '../../js/vendor.js';

const playwright = createRequire(import.meta.url)('playwright');
/** TEST_BROWSER is the program of another Chrome, such as an old one. */
export const chromium = { launch: options => playwright.chromium.launch({ ...options, ...(process.env.TEST_BROWSER && { executablePath: process.env.TEST_BROWSER, args: ['--headless=new', ...(options?.args ?? [])] }) }) };
export const SITE = process.env.TEST_SITE ?? 'http://localhost:8081';
export { JSZip };

export const PASSWORD = 'correct horse battery';

export const zipOf = async files => {
	const zip = new JSZip();
	for (const [path, text] of Object.entries(files)) {
		zip.file(path, text);
	}
	return zip.generateAsync({ type: 'nodebuffer' });
};

/** A short, made-up answer in the shape of the Open Shop Channel's list. */
export const SHOP = ['loader', 'writer', 'both', 'only-new'].map((slug, i) => ({
	slug, name: `Shop ${slug}`, author: 'Someone', category: i % 2 ? 'utilities' : 'games', version: `1.${i}`,
	description: { short: `Short text of ${slug}`, long: 'Long' }, flags: slug === 'writer' ? ['WRITES_TO_NAND'] : [],
	supported_platforms: slug === 'both' ? ['wii', 'vwii'] : slug === 'only-new' ? ['wii_mini'] : ['wii'],
	assets: { icon: { url: `https://hbb1.oscwii.org/api/contents/${slug}/icon.png` }, archive: { url: `https://hbb1.oscwii.org/api/contents/${slug}/${slug}.zip`, size: 1000 } },
}));

/** Answers for the Open Shop Channel and the Homebrew App Store. Change `shop.zip`, `shop.list` or `shop.version` in a test. */
export async function fakeShop(context) {
	const bodyOf = slug => zipOf({ [`apps/${slug}/boot.dol`]: `program ${slug} version ${shop.version}`, LICENSE: 'text' });
	const shop = {
		requests: [],
		version: 1, // Change it for a new version of every app.
		list: async route => route.fulfill({
			json: await Promise.all(SHOP.map(async app => ({ ...app, assets: { ...app.assets, archive: { ...app.assets.archive, hash: `hash-${shop.version}`, size: (await bodyOf(app.slug)).length } } }))),
			headers: { 'Access-Control-Allow-Origin': '*' },
		}),
		zip: async (route, slug) => route.fulfill({
			body: await bodyOf(slug),
			headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/zip' },
		}),
	};
	await context.route('https://hbb1.oscwii.org/**', async route => {
		const url = new URL(route.request().url());
		shop.requests.push(url.href);
		if (url.pathname.endsWith('/v4/contents')) {
			return shop.list(route);
		}
		if (url.pathname.endsWith('.zip')) {
			return shop.zip(route, url.pathname.split('/').at(-2));
		}
		return route.fulfill({ status: 404, body: '' });
	});
	const savers = {};
	const saver = store => savers[store] ??= zipOf({ 'info.json': '{}', 'manifest.install': 'x', [`${store}/apps/saver/saver.bin`]: `saver ${store}` });
	await context.route('https://*.cdn.fortheusers.org/**', async route => {
		const url = new URL(route.request().url());
		shop.requests.push(url.href);
		const headers = { 'Access-Control-Allow-Origin': '*' };
		const store = url.hostname.split('.')[0];
		if (url.pathname === '/repo.json') {
			return route.fulfill({ headers, json: { packages: [
				{ md5: createHash('md5').update(await saver(store)).digest('hex'), name: 'saver', title: `Saver for ${store}`, author: 'Someone', category: 'tool', version: '2.1', description: 'Saves things', filesize: 3 },
				{ name: 'huge', title: 'Huge game', author: 'Someone', category: 'game', version: '1.0', description: 'Large', filesize: 700000 },
			] } });
		}
		if (url.search) { // Its main server is often too slow. The copies near the visitor are not.
			return route.fulfill({ status: 504, headers, body: '' });
		}
		if (url.pathname === '/zips/saver.zip') {
			return route.fulfill({ headers: { ...headers, 'Content-Type': 'application/zip' }, body: await saver(store) });
		}
		return route.fulfill({ status: 404, body: '' });
	});
	return shop;
}

/** Collects script errors of the plugin. WordPress has some of its own when a page is left early. */
export function watchErrors(page, list) {
	page.on('pageerror', error => /aio-downloader/.test(error.stack) && list.push(error.stack));
}

export async function logIn(page, user, password = PASSWORD) {
	await page.goto(`${SITE}/wp-login.php`);
	await page.waitForSelector('#user_login:focus'); // WordPress does that a moment late, and would disturb typing.
	await page.fill('#user_login', user);
	await page.fill('#user_pass', password);
	await Promise.all([page.waitForURL(url => !url.pathname.endsWith('wp-login.php')), page.click('#wp-submit')]);
}

export const readDownload = async download => {
	const chunks = [];
	for await (const chunk of await download.createReadStream()) {
		chunks.push(chunk);
	}
	const zip = await JSZip.loadAsync(Buffer.concat(chunks));
	return { name: download.suggestedFilename(), files: Object.keys(zip.files).sort(), zip };
};
