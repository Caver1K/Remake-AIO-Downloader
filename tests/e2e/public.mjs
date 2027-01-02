import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, SITE, fakeShop, logIn, readDownload, watchErrors, zipOf } from './lib/helpers.mjs';

let browser, context, page, shop, errors;
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

before(async () => { browser = await chromium.launch(); });
after(() => browser.close());
beforeEach(async () => {
	context = await browser.newContext({ acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'], userAgent: WINDOWS });
	await context.addInitScript(() => Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'Windows' } }));
	shop = await fakeShop(context);
	page = await context.newPage();
	page.setDefaultTimeout(8000);
	errors = [];
	watchErrors(page, errors);
});
afterEach(async () => {
	await context.close();
	assert.deepEqual(errors, []);
});

const open = async (path = '/wii-downloads/') => {
	await page.goto(SITE + path);
	await page.waitForSelector('.aio-item');
};
const box = name => page.getByRole('checkbox', { name: new RegExp(`^${name}`) });
const ticked = () => page.locator('.aio-list .aio-item input:checked').evaluateAll(list => list.map(input => input.value));
const button = name => page.getByRole('button', { name });
const count = async () => (await page.locator('.aio-count').innerText()).split(',')[0];

test('starts empty, a preset replaces the ticks and each can be changed', async () => {
	await open();
	assert.deepEqual(await ticked(), []);
	assert.equal(await count(), 'Nothing selected');
	assert.equal(await button('Download ZIP').isDisabled(), true);

	await box('System Writer').check();
	assert.equal(await count(), '1 selected');
	await button('Standard Wii setup').click();
	assert.deepEqual(await ticked(), ['loader', 'tool']);
	await box('Windows Tool').uncheck();
	assert.deepEqual(await ticked(), ['loader']);
	assert.equal(await button('Download ZIP').isEnabled(), true);
	await button('Clear').click();
	assert.deepEqual(await ticked(), []);
});

test('texts, versions and the system memory label', async () => {
	await open();
	await page.getByText('1.0', { exact: true }).waitFor();
	assert.equal(await page.locator('.aio-item', { hasText: 'System Writer' }).getByText('Writes to system memory').count(), 1);
	assert.equal(await page.getByText('Writes to system memory').count(), 1);
	assert.equal(await page.getByText('Bold? <3 & "quotes"').count(), 1);
});

test('works without the shop list', async () => {
	shop.list = route => route.abort();
	await open();
	await box('USB Loader').check();
	assert.equal(await count(), '1 selected');
});

test('preset links', async () => {
	await open('/downloads/?aio=wii&preset=unknown');
	assert.deepEqual(await ticked(), []);
	await box('System Writer').check();
	await open('/downloads/?aio=wii&preset=standard');
	assert.deepEqual(await ticked(), ['loader', 'tool'], 'the link wins');
	await box('Windows Tool').uncheck();
	await page.reload();
	await page.waitForSelector('.aio-item');
	assert.deepEqual(await ticked(), ['loader'], 'but not when the page is reloaded');
});

test('the PC system hides tools without a file for it', async () => {
	await open();
	await button('Standard Wii setup').click();
	const [pc, tools, before] = await Promise.all([page.getByLabel('Your PC'), page.getByRole('group', { name: 'PC tools' }), box('Gone Tool')].map(node => node.boundingBox()));
	assert.ok(before.y < pc.y && pc.y + pc.height <= tools.y && tools.y - pc.y < 80, `right above "PC tools": ${JSON.stringify([before, pc, tools])}`);
	const nothing = page.getByText('There is nothing here for Mac.');
	assert.equal(await nothing.count(), 0);
	await page.getByLabel('Your PC').selectOption('mac');
	assert.equal(await page.getByText('About Windows Tool').isVisible(), false);
	assert.equal(await nothing.isVisible(), true, 'the section stays, so the choice above it makes sense');
	assert.deepEqual(await ticked(), ['loader']);
	assert.equal(await count(), '1 selected');
	await page.getByText('Not included, because there is no version for Mac: Windows Tool').waitFor();
	await page.getByLabel('Your PC').selectOption('windows');
	assert.equal(await box('Windows Tool').isVisible(), true);
	assert.deepEqual(await ticked(), ['loader', 'tool'], 'back again');
	assert.equal(await nothing.count(), 0);
});

test('choosing a console, and a model', async () => {
	await page.goto(`${SITE}/downloads/`);
	await page.getByRole('link', { name: 'Two Models' }).click();
	await page.waitForSelector('.aio-item');
	await page.getByLabel('Your model').selectOption('new');
	assert.equal(await box('Only for new').isVisible(), true);
	await box('Only for new').check();
	await page.getByLabel('Your model').selectOption('old');
	assert.equal(await page.getByText('About Only for new').isVisible(), false);
	assert.deepEqual(await ticked(), []);
	assert.equal(await page.getByLabel('Your PC').count(), 0, 'nothing here depends on the PC');
	await page.getByRole('link', { name: 'Other console' }).click();
	await page.getByRole('link', { name: 'Wii', exact: true }).click();
	await page.waitForSelector('.aio-item');
	assert.equal(await page.getByLabel('Your model').count(), 0);
});

test('makes the zip, directly and through this site', async () => {
	await open('/downloads/?aio=wii&preset=standard');
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	const { name, files, zip } = await readDownload(download);
	assert.match(name, /^Wii-AIO-\d{4}-\d\d-\d\d\.zip$/);
	assert.deepEqual(files, ['PC Tools/Tool/tool.exe', 'apps/loader/boot.dol']);
	assert.equal((await zip.file('PC Tools/Tool/tool.exe').async('uint8array')).length, 102400);
	await page.getByText('Extract the zip.').waitFor();

	const first = shop.requests.find(url => url.includes('.zip'));
	assert.match(first, /\?t=\d+$/);
	await page.locator('summary', { hasText: 'log' }).click();
	const log = await page.locator('.aio-log').innerText();
	assert.match(log, /loader\.zip\?t=\d+ \| status 200/);
	assert.match(log, /testhost\/file\.bin \(through this site\) \| status 200 \| 100 KB/);
	assert.match(log, /PC Tools\/Tool\/tool\.exe {2}\(Windows Tool\)/);
	await button('Copy log').click();
	await button('Copied').waitFor();
	assert.equal((await page.evaluate(() => navigator.clipboard.readText())).trim(), log.trim());
});

test('a failed download: retry', async () => {
	const good = shop.zip;
	shop.zip = route => route.fulfill({ status: 500, body: 'no', headers: { 'Access-Control-Allow-Origin': '*' } });
	await open();
	await box('USB Loader').check();
	await button('Download ZIP').click();
	const failure = page.getByRole('alert');
	await failure.getByText('USB Loader').waitFor();
	assert.match(await failure.innerText(), /error 500/);
	assert.equal(await box('USB Loader').isDisabled(), true);
	shop.zip = good;
	const [download] = await Promise.all([page.waitForEvent('download'), button('Retry').click()]);
	assert.deepEqual((await readDownload(download)).files, ['apps/loader/boot.dol']);
	assert.equal(await box('USB Loader').isEnabled(), true);
});

test('a failed download: leave it out, or stop', async () => {
	await open();
	await box('USB Loader').check();
	await box('Gone Tool').check();
	await button('Download ZIP').click();
	await page.getByRole('alert').getByText('error 404').waitFor();
	await button('Stop').click();
	await page.getByText('Stopped.').waitFor();

	await button('Download ZIP').click();
	const [download] = await Promise.all([page.waitForEvent('download'), button('Leave out and continue').click()]);
	assert.deepEqual((await readDownload(download)).files, ['apps/loader/boot.dol']);
	await page.locator('.aio-status', { hasText: 'Left out: Gone Tool' }).waitFor();
});

test('works with the keyboard', async () => {
	await open();
	await box('USB Loader').focus();
	await page.keyboard.press('Space');
	assert.deepEqual(await ticked(), ['loader']);
	for (let i = 0; i < 10 && !(await button('Download ZIP').evaluate(node => node === document.activeElement)); i++) {
		await page.keyboard.press('Tab');
	}
	await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
});

test('fits on a phone', async () => {
	await page.setViewportSize({ width: 390, height: 844 });
	await open('/downloads/?aio=wii&preset=standard');
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	await page.locator('summary', { hasText: 'log' }).click();
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('the test page is for editors only', async () => {
	await open('/downloads/?aio_test=wii&aio=wii');
	assert.equal(await box('USB Loader').count(), 1);
	assert.equal(await page.getByText('(draft)').count(), 0);
	assert.equal(await page.getByText('Test page').count(), 0);

	await logIn(page, 'eddie');
	const response = await page.goto(`${SITE}/downloads/?aio_test=wii`);
	assert.match(response.headers()['cache-control'], /no-store|no-cache/);
	await page.getByText('Test page').waitFor();
	await box('USB Loader \\(draft\\)').check();
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.deepEqual((await readDownload(download)).files, ['apps/loader/boot.dol']);

	await page.goto(`${SITE}/wii-downloads/?aio_test=wii`); // A page for one console can be a test page too.
	await page.getByText('This is the saved draft.').waitFor();

	await page.goto(`${SITE}/downloads/?aio_test=two&aio=two`);
	await page.waitForSelector('.aio-item');
	assert.equal(await page.getByText('Test page').count(), 0);
});

test('a page that was left open uses the list as it is now', async () => {
	await open();
	await box('USB Loader').check();
	await box('System Writer').check();
	await page.route('**/aio/v1/console/wii*', async route => {
		const reply = await route.fetch();
		const answer = await reply.json();
		answer.data.items = answer.data.items.filter(({ id }) => id !== 'writer').map(item => (item.id === 'loader' ? { ...item, folder: 'new-folder' } : item));
		await route.fulfill({ response: reply, json: answer });
	});
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.ok((await readDownload(download)).files.every(file => file.startsWith('new-folder/')));
	await page.locator('.aio-status', { hasText: 'Left out: System Writer' }).waitFor();
});

test('stop while a host does not answer, and a warning when leaving', async () => {
	shop.zip = () => {}; // Never answers.
	await open();
	await box('USB Loader').check();
	await button('Download ZIP').click();
	await page.getByText('1 of 1: USB Loader').waitFor();
	const asked = new Promise(done => page.once('dialog', dialog => { done(dialog.type()); dialog.dismiss(); }));
	await page.evaluate(() => { location.href = '/'; });
	assert.equal(await asked, 'beforeunload');
	await button('Stop').click();
	await page.getByText('Stopped.').waitFor();
	assert.equal(await button('Stop').count(), 0);
	assert.equal(await box('USB Loader').isEnabled(), true);
	assert.equal(await box('USB Loader').isChecked(), true);
});

test('shows how much has arrived, and that it waits', async () => {
	await open('/downloads/?aio=wii');
	let release;
	const held = new Promise(done => { release = done; });
	let busy = true;
	await page.route('**/aio/v1/file**', async route => {
		if (busy) {
			busy = false;
			return route.fulfill({ status: 503, headers: { 'Retry-After': '1' }, json: { code: 'aio_busy', message: 'busy' } });
		}
		await held;
		return route.continue();
	});
	await box('Windows Tool').check();
	const ready = page.waitForEvent('download');
	await button('Download ZIP').click();
	await page.getByText('waiting for a free place').waitFor();
	release();
	await ready;
	await page.getByText('is ready').waitFor();
	assert.equal(await page.getByText('waiting for a free place').count(), 0);
});

test('"Other console" only if there is another one', async () => {
	await open('/downloads/?aio=wii');
	await page.getByRole('link', { name: 'Other console' }).waitFor();
	await page.route('**/aio/v1/consoles*', async route => {
		const reply = await route.fetch();
		await route.fulfill({ response: reply, json: { consoles: (await reply.json()).consoles.slice(0, 1) } });
	});
	await open('/downloads/?aio=wii');
	assert.equal(await page.getByRole('link', { name: 'Other console' }).count(), 0);
});

test('a page for one console: [aio_downloader console="wii"]', async () => {
	const asked = [];
	page.on('request', request => asked.push(request.url()));
	await open('/wii-downloads/?aio=two&preset=small');
	await page.getByRole('heading', { name: 'Wii downloads' }).waitFor();
	assert.deepEqual(await ticked(), [], 'a preset of another console');
	assert.equal(await page.getByRole('link', { name: 'Other console' }).count(), 0);
	assert.equal(asked.some(url => url.includes('/v1/consoles')), false, 'the other consoles are not even asked for');
	await open('/wii-downloads/?preset=small');
	assert.deepEqual(await ticked(), ['loader']);
	await button("I'm lost").click();
	await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

	await page.goto(`${SITE}/no-downloads/`);
	await page.getByText('These downloads are not available at the moment.').waitFor();
	assert.equal(await page.locator('.aio button').count(), 0);
	errors.length = 0; // The answer "404" was expected.
});

test('says so if the scripts cannot load', async () => {
	await page.clock.install();
	await page.route('**/js/public.js*', route => route.abort());
	await page.goto(`${SITE}/downloads/`);
	await page.clock.fastForward(16000);
	await page.getByText('The downloads could not be loaded').waitFor();
});

test('shows the size, and "at least" if one is not known', async () => {
	await open('/downloads/?aio=wii');
	const text = () => page.locator('.aio-count').innerText();
	await box('USB Loader').check();
	await page.getByText(/^1 selected, \d+ bytes$/).waitFor();
	await box('Gone Tool').check();
	assert.match(await text(), /^2 selected, at least \d+ bytes$/);
	await button('Clear').click();
	assert.equal(await text(), 'Nothing selected');
});

test('a second zip only downloads what is new, and never an old version', async () => {
	const zips = () => shop.requests.filter(url => url.includes('.zip')).length;
	const make = async () => { await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]); await page.getByText('is ready').waitFor(); };
	let files = 0;
	page.on('request', request => { files += request.url().includes('/aio/v1/file') ? 1 : 0; });
	await open('/downloads/?aio=wii&preset=standard');
	await make();
	assert.deepEqual([zips(), files], [1, 1]);
	await page.getByText('are kept in this browser').waitFor();
	await make();
	assert.deepEqual([zips(), files], [1, 1], 'nothing was new');
	assert.match(await page.locator('.aio-log').textContent(), /loader\.zip\S* \(kept in this browser, still the newest\)/);

	shop.version++;
	await page.reload();
	await page.waitForSelector('.aio-item');
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.equal(zips(), 2, 'a new version is downloaded');
	assert.match(await (await readDownload(download)).zip.file('apps/loader/boot.dol').async('string'), /version 2/);
	await button('Delete them').click();
	await page.getByText('are kept in this browser').waitFor({ state: 'hidden' });
	await make();
	assert.equal(zips(), 3);
});

test('too fast: says so and when to try again', async () => {
	await open();
	await page.route('**/aio/v1/zip*', route => route.fulfill({ status: 429, json: { code: 'aio_rate_limit', message: 'You are rate limited: one zip every 60 seconds. Please try again in 42 seconds.', data: { status: 429, seconds: 42 } } }));
	await box('USB Loader').check();
	await button('Download ZIP').click();
	await page.locator('.aio-status', { hasText: 'You are rate limited' }).waitFor();
	const left = async () => Number((await page.locator('.aio-amount').innerText()).match(/try again in (\d+) seconds/)[1]);
	const first = await left();
	await page.waitForTimeout(1300);
	assert.ok(first <= 42 && await left() < first, 'it counts down');
	assert.equal(await button('Download ZIP').isEnabled(), true);
	assert.equal(shop.requests.filter(url => url.includes('.zip')).length, 0);
});

test('a preset is only marked while the ticks are exactly its own, but its zip settings stay until "Clear"', async () => {
	await open('/downloads/?aio=wii');
	const small = button('Only the loader');
	await small.click();
	assert.equal(await small.getAttribute('aria-pressed'), 'true');
	await box('System Writer').check();
	assert.equal(await small.getAttribute('aria-pressed'), 'false', 'one more');
	await reload();
	assert.equal(await small.getAttribute('aria-pressed'), 'false');
	await box('System Writer').uncheck();
	assert.equal(await small.getAttribute('aria-pressed'), 'true', 'the same as the preset again');
	await box('USB Loader').uncheck();
	assert.equal(await small.getAttribute('aria-pressed'), 'false', 'something of it is missing');
	await box('System Writer').check();
	assert.equal(await small.getAttribute('aria-pressed'), 'false', 'as many, but another one');
	await box('USB Loader').check();
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	const { name, files } = await readDownload(download);
	assert.match(name, /^Small-\d/);
	assert.deepEqual(files, ['Card/apps/loader/boot.dol', 'Card/apps/writer/boot.dol']);
	await page.getByText('is ready').waitFor();
	const left = async () => await page.getByText('is ready').count() + await page.locator('.aio-next').count();
	await page.reload();
	await page.getByText('is ready').waitFor();
	assert.equal(await left(), 2, 'nothing was changed, so it stays');
	await box('System Writer').uncheck();
	assert.equal(await left(), 0, 'gone with the first change');
	await box('System Writer').check();
	assert.equal(await left(), 0);
	await page.reload();
	await page.waitForSelector('.aio-item');
	assert.equal(await left(), 0);
	await button('Clear').click();
	assert.equal(await small.getAttribute('aria-pressed'), 'false');
	await box('USB Loader').check();
	const [plain] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.match((await readDownload(plain)).name, /^Wii-AIO-/);
});

test('"Clear" can be undone until something changes', async () => {
	await open('/downloads/?aio=wii');
	const undo = button('Undo');
	await button('Clear').click();
	assert.equal(await undo.count(), 0, 'nothing was ticked, so there is nothing to undo');
	await button('Only the loader').click();
	await box('System Writer').check();
	const before = await ticked();
	assert.equal(await undo.count(), 0);

	await button('Clear').click();
	assert.deepEqual(await ticked(), []);
	const [above, below] = [await button('Clear').boundingBox(), await undo.boundingBox()];
	assert.ok(below.y >= above.y + above.height && Math.abs(below.x - above.x) < 1, 'right below "Clear"');
	await button('Clear').click();
	await reload();
	await undo.click();
	assert.deepEqual(await ticked(), before);
	assert.equal(await page.locator('.aio-preset[aria-pressed=true]').count(), 0, 'it was changed before');
	assert.equal(await undo.count(), 0);
	assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Clear', 'the keyboard does not lose its place');
	await box('System Writer').uncheck();
	assert.equal(await page.locator('.aio-preset[aria-pressed=true]').innerText(), 'Only the loader');
	await box('System Writer').check();

	const changes = [
		() => box('USB Loader').check(),
		() => page.getByLabel('Your PC').selectOption('mac'),
		() => button('Standard Wii setup').click(),
	];
	for (const change of changes) {
		await button('Only the loader').click();
		await button('Clear').click();
		await undo.waitFor();
		await change();
		assert.equal(await undo.count(), 0);
	}
	await button('Clear').click();
	await box('USB Loader').check();
	await box('USB Loader').uncheck();
	assert.equal(await undo.count(), 0, 'it does not come back');
});

test('presets are at the side, on a phone above the list', async () => {
	await page.setViewportSize({ width: 1400, height: 900 });
	await open('/downloads/?aio=wii');
	await page.addStyleTag({ content: '.aio { max-width: none !important; width: 1100px; margin-left: 0 !important; }' });
	const places = async () => [await page.locator('.aio-side').boundingBox(), await page.locator('.aio-main').boundingBox()];
	let [side, main] = await places();
	assert.ok(side.x + side.width <= main.x && Math.abs(side.y - main.y) < 5, JSON.stringify([side, main]));
	await page.setViewportSize({ width: 390, height: 844 });
	await page.reload();
	await page.waitForSelector('.aio-item');
	[side, main] = await places();
	assert.ok(side.y + side.height <= main.y);
});

test('presets start at the height of the first section, in the same style', async () => {
	const look = selector => page.locator(selector).filter({ visible: true }).first().evaluate(node => {
		const { fontSize, fontWeight, color } = getComputedStyle(node);
		return { top: node.getBoundingClientRect().top, style: [fontSize, fontWeight, color].join() };
	});
	for (const [shop, models] of [[true, 1], [false, 1], [true, 2]]) {
		await changeList(data => {
			data.shopBrowser = shop;
			data.models = [{ id: 'old', name: 'Old one' }, { id: 'new', name: 'New one' }].slice(0, models);
		});
		await page.setViewportSize({ width: 1400, height: 900 });
		await open('/downloads/?aio=wii');
		await page.addStyleTag({ content: '.aio { max-width: none !important; width: 1100px; margin-left: 0 !important; } h3 { font-weight: 300; margin: 40px; line-height: 3; }' });
		const [presets, section, preset, item] = [await look('.aio-side h3'), await look('.aio-section legend'), await look('.aio-preset'), await look('.aio-section .aio-item')];
		assert.equal(presets.style, section.style);
		assert.ok(Math.abs(presets.top - section.top) <= 1 && Math.abs(preset.top - item.top) <= 1, JSON.stringify([shop, models, presets, section, preset, item]));
		assert.equal(await page.locator('.aio-browse').count(), shop ? 1 : 0);
		if (shop) {
			const button = await page.locator('.aio-browse').boundingBox();
			assert.ok(button.y + button.height <= presets.top && button.x > (await page.locator('.aio-side').boundingBox()).x + 100, 'above the sections');
		}
		await page.unrouteAll();
	}
});

test('in the Astra theme there is one box, not a box in a box', async () => {
	await open('/downloads/?aio=wii');
	await page.addStyleTag({ content: '.ast-separate-container .ast-article-single { padding: 80px !important; background: rgba(14,12,32,.12) !important; border: 1px solid red !important; backdrop-filter: blur(6px); box-shadow: 0 0 9px red; }' });
	const [box, page_] = await page.evaluate(() => {
		document.body.classList.add('ast-separate-container');
		const article = document.querySelector('.aio').parentElement;
		article.classList.add('ast-article-single');
		const { padding, borderWidth, backgroundColor, backdropFilter, boxShadow } = getComputedStyle(article);
		return [[padding, borderWidth, backgroundColor, backdropFilter, boxShadow], getComputedStyle(document.querySelector('.aio'), '::before').backdropFilter];
	});
	assert.deepEqual(box, ['0px', '0px', 'rgba(0, 0, 0, 0)', 'none', 'none']);
	assert.match(page_, /blur/, 'the downloader keeps its own');
});

test('what to do next is shown when the zip is ready', async () => {
	await open('/downloads/?aio=wii');
	await button('Only the loader').click();
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	const next = page.locator('.aio-next');
	assert.equal(await next.getByText('backup').count(), 0);
	assert.match(await next.innerText(), /you have to see the folder "Card" right away\.\s+Right: E:\\Card\.\s+Wrong: E:\\Small-[\d-]+\\Card\./);
	assert.equal(await next.getByRole('link', { name: 'My guide' }).getAttribute('href'), 'https://guide.example/wii');
	await page.waitForTimeout(800);
	const [card, bar] = [await next.boundingBox(), await page.locator('.aio-bar').boundingBox()];
	assert.ok(card.y >= bar.y + bar.height, 'not hidden behind the bar');
});

/** Goes through the tutorial and checks that nothing explained is covered. */
async function takeTour() {
	const titles = [];
	const tour = page.getByRole('dialog');
	await tour.waitFor();
	for (;;) {
		titles.push(await tour.getByRole('heading').innerText());
		const { width, height } = page.viewportSize();
		const card = await page.locator('.aio-tour-card').boundingBox();
		assert.ok(card.x >= 0 && card.y >= 0 && card.x + card.width <= width && card.y + card.height <= height, `${titles.at(-1)} is on the screen: ${JSON.stringify(card)}`);
		const next = tour.getByRole('button', { name: /Next|Finish/ });
		const last = (await next.innerText()) === 'Finish';
		await next.click();
		if (last) {
			break;
		}
	}
	await tour.waitFor({ state: 'detached' });
	return titles;
}

for (const [device, size] of Object.entries({ pc: { width: 1280, height: 800 }, phone: { width: 390, height: 700 } })) {
	test(`the tutorial, on a ${device}`, async () => {
		await page.setViewportSize(size);
		await page.goto(`${SITE}/downloads/`);
		await button("I'm lost").click();
		assert.deepEqual(await takeTour(), ['Which console do you have?', 'And then?']);

		await open('/downloads/?aio=wii');
		const lost = button("I'm lost");
		const [a, b] = [await lost.boundingBox(), await button('Download ZIP').boundingBox()];
		assert.ok(a.y + a.height <= b.y, 'above "Download ZIP"');
		await lost.click();
		assert.deepEqual(await takeTour(), ['What is this page?', 'Presets', 'Downloads', 'Your PC', 'Download ZIP', 'Extract the zip', 'And then?']);
		assert.equal(await lost.evaluate(node => node === document.activeElement), true);
	});
}

test('the tutorial with the keyboard', async () => {
	await open('/downloads/?aio=wii');
	await button("I'm lost").focus();
	await page.keyboard.press('Enter');
	const title = page.getByRole('dialog').getByRole('heading');
	for (let i = 0; i < 2; i++) {
		await page.keyboard.press('ArrowRight');
	}
	assert.equal(await title.innerText(), 'Downloads');
	const [light, box] = [await page.locator('.aio-tour-light').boundingBox(), await page.locator('.aio-list').boundingBox()];
	assert.ok(light.x <= box.x && light.y <= Math.max(0, box.y) && light.width >= box.width, JSON.stringify([light, box]));
	await page.keyboard.press('ArrowLeft');
	assert.equal(await title.innerText(), 'Presets');
	for (let i = 0; i < 8; i++) {
		await page.keyboard.press('Tab');
		assert.equal(await page.evaluate(() => !document.activeElement.closest('.aio-page, .aio-bar')), true, 'stays in the tutorial');
	}
	await page.keyboard.press('Escape');
	assert.equal(await page.getByRole('dialog').count(), 0);
});

test('"I\'m lost" moves if the theme has something in that corner', async () => {
	await open('/downloads/?aio=wii');
	const { x } = await button("I'm lost").boundingBox();
	await page.evaluate(() => {
		const box = document.querySelector('.aio-lost').getBoundingClientRect();
		const chat = document.createElement('div');
		chat.style.cssText = `position:fixed;z-index:999;left:${box.left - 10}px;top:${box.top - 10}px;width:${box.width + 20}px;height:${box.height + 20}px;background:red`;
		document.body.append(chat);
		dispatchEvent(new Event('resize'));
	});
	await page.waitForTimeout(600);
	assert.ok((await button("I'm lost").boundingBox()).x < x - 50);
	// Something that goes away after scrolling, like "back to top".
	await page.evaluate(() => { document.body.lastElementChild.remove(); scrollBy(0, 40); });
	await page.waitForTimeout(600);
	assert.ok(Math.abs((await button("I'm lost").boundingBox()).x - x) < 5);
});

test('writes to the SD card, and asks before it replaces files', async () => {
	await page.addInitScript(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
	await open('/downloads/?aio=wii');
	assert.equal(await button('Write to SD card').count(), 0, 'off for this console');
	await open('/downloads/?aio=two');
	const write = button('Write to SD card');
	const read = () => page.evaluate(async () => {
		const root = await navigator.storage.getDirectory();
		const names = [];
		const walk = async (folder, path) => { for await (const [name, node] of folder) { if (node.kind === 'file') names.push(`${path}${name}: ${await (await node.getFile()).text()}`); else await walk(node, `${path}${name}/`); } };
		await walk(root, '');
		return names;
	});
	await box('For both').check();
	await write.click();
	await page.getByText('1 file was written to your SD card.').waitFor(); // Empty card, so no question.
	assert.deepEqual(await read(), ['apps/both/boot.dol: program both version 1']);
	await page.getByText('Eject the SD card').waitFor();

	shop.version++;
	await page.reload();
	await box('For both').check();
	await write.click();
	await page.getByRole('alert').getByText('My own backup text', { exact: true }).waitFor();
	await button('Continue').click();
	await page.getByRole('alert').getByText('apps/both/boot.dol').waitFor();
	await button('Keep the old ones').click();
	await page.getByText('Nothing was written. Everything was already on your SD card.').waitFor();
	assert.match((await read())[0], /version 1/);
	await write.click();
	await button('Continue').click();
	await button('Replace').click();
	await page.getByText('1 file was written to your SD card.').waitFor();
	assert.match((await read())[0], /version 2/);
	assert.equal(await button('Download ZIP').count(), 1, 'the zip stays available');
});

test('files that the browser does not write to an SD card come as a small zip', async () => {
	await page.addInitScript(() => {
		window.showDirectoryPicker = () => navigator.storage.getDirectory();
		const { getFileHandle } = FileSystemDirectoryHandle.prototype; // Chrome on Windows refuses these, but not in a made-up folder.
		FileSystemDirectoryHandle.prototype.getFileHandle = function (name, options) {
			return /\.(ini|cfg)$/i.test(name) ? Promise.reject(new TypeError("Failed to execute 'getFileHandle' on 'FileSystemDirectoryHandle': Name is not allowed.")) : getFileHandle.call(this, name, options);
		};
	});
	let extra = { 'controllers/1.ini': 'one', 'controllers/2.INI': 'two', 'controllers/3.cfg': 'three' };
	shop.zip = async route => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/zip' }, body: await zipOf({ 'apps/both/boot.dol': 'program', ...extra }) });
	await open('/downloads/?aio=two');
	await box('For both').check();
	const [download] = await Promise.all([page.waitForEvent('download'), button('Write to SD card').click()]);
	const { name, files, zip } = await readDownload(download);
	assert.match(name, /^[\w-]+-rest-\d{4}-\d\d-\d\d\.zip$/);
	assert.deepEqual(files, Object.keys(extra));
	assert.equal(await zip.file('controllers/2.INI').async('string'), 'two');
	const status = page.locator('.aio-status').first();
	await status.getByText('1 file was written to your SD card.').waitFor();
	await status.getByText(`3 files are still missing. Your browser does not let websites write files of this kind (.ini, .cfg). They are in ${name}, which was just saved on your PC. Extract it onto the SD card too.`).waitFor();
	const steps = page.locator('.aio-next li');
	assert.match(await steps.first().innerText(), /^Extract the zip\.[\s\S]*Right: E:\\controllers\.\s+Wrong: E:\\[\w-]+-rest-[\d-]+\\controllers\./);
	assert.match(await steps.nth(1).innerText(), /^Eject the SD card/);
	await page.getByText('Show log').click();
	assert.match(await page.locator('.aio-log').innerText(), /WARNING: The browser did not allow: controllers\/1\.ini, controllers\/2\.INI, controllers\/3\.cfg/);

	extra = {};
	shop.version++;
	await page.reload();
	await button('Write to SD card').click();
	await button('Continue').click();
	await button('Replace').click();
	await page.getByText('1 file was written to your SD card.').waitFor();
	assert.equal(await page.getByText('still missing').count(), 0);
	assert.deepEqual((await page.locator('.aio-next li strong').allInnerTexts()).slice(0, 1), ['Eject the SD card.']);
});

test('a folder on the SD card is asked about before anything is downloaded', async () => {
	await page.addInitScript(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('apps', { create: true }); });
	await open('/downloads/?aio=two');
	await box('For both').check();
	await button('Write to SD card').click();
	await page.getByRole('alert').getByText('You chose "apps". Is that the SD card itself?').waitFor();
	await page.getByRole('alert').getByRole('button', { name: 'Stop' }).click();
	await page.getByText('Stopped.').waitFor();
	assert.equal(shop.requests.filter(url => url.includes('.zip')).length, 0);
	await button('Write to SD card').click();
	await button('Continue').click();
	await page.getByText('1 file was written to your SD card.').waitFor();
});

test('stop works while the shop does not answer', async () => {
	await open('/downloads/?aio=wii');
	shop.list = () => new Promise(() => {});
	await page.reload();
	await page.waitForSelector('.aio-item');
	await box('USB Loader').check();
	await button('Download ZIP').click();
	await page.waitForTimeout(500);
	await button('Stop').click();
	await page.getByText('Stopped.').waitFor({ timeout: 1000 });
	const [download] = await Promise.all([page.waitForEvent('download', { timeout: 12000 }), button('Download ZIP').click()]);
	assert.deepEqual((await readDownload(download)).files, ['apps/loader/boot.dol'], 'the download itself does not need the list');
});

test('a file of the shop never goes through this site', async () => {
	await open('/downloads/?aio=wii');
	const own = [];
	page.on('request', request => { if (/aio\/v1\/(file|resolve)/.test(decodeURIComponent(request.url()))) own.push(request.url()); });
	shop.zip = route => route.abort();
	await box('USB Loader').check();
	await button('Download ZIP').click();
	await page.getByRole('alert').getByText('The host could not be reached, or it refuses downloads').waitFor();
	assert.deepEqual(own, []);
});

test('the tutorial leaves a fixed header free, and works in themes with a scrolling part', async () => {
	for (const css of ['.wp-site-blocks { padding-top: 90px } header.wp-block-template-part { position: fixed; top: 0; left: 0; right: 0; height: 90px; background: #fff; z-index: 99 }', 'html, body { height: 100%; overflow: hidden } .wp-site-blocks { height: 100vh; overflow: auto }']) {
		await page.setViewportSize({ width: 390, height: 700 });
		await open('/downloads/?aio=wii');
		await page.addStyleTag({ content: css });
		await button("I'm lost").click();
		for (let i = 0; i < 2; i++) { // To the step "Downloads".
			await page.getByRole('dialog').getByRole('button', { name: 'Next' }).click();
		}
		const box = await page.locator('.aio-list').boundingBox();
		const card = await page.locator('.aio-tour-card').boundingBox();
		assert.ok(box.y >= (css.includes('90px') ? 90 : 0) && box.y < 200 && card.y > box.y + 60, JSON.stringify([css.slice(0, 20), box, card]));
		await page.keyboard.press('Escape');
	}
});

test('a click too early keeps the instructions and the log of the last zip', async () => {
	await open('/downloads/?aio=wii&preset=small');
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	await page.locator('.aio-next').waitFor();
	await page.route('**/aio/v1/zip*', route => route.fulfill({ status: 429, json: { code: 'aio_rate_limit', message: 'You are rate limited: one zip every 60 seconds. Please try again in 2 seconds.', data: { status: 429, seconds: 2 } } }));
	await button('Download ZIP').click();
	await page.locator('.aio-status', { hasText: 'You are rate limited' }).waitFor();
	assert.equal(await page.locator('.aio-next').count(), 1);
	assert.match(await page.locator('.aio-log').textContent(), /Done: Small-/);
	await page.getByText('You can download again now.').waitFor();
});

test('programs for the PC are not sent to the SD card', async () => {
	await open('/downloads/?aio=wii');
	await page.getByLabel('Your PC').selectOption('windows');
	await box('Windows Tool').check();
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	const next = page.locator('.aio-next');
	await next.getByText('It has only programs for your PC').waitFor();
	assert.equal(await next.getByText('Right: E:').count(), 0);
	await box('USB Loader').check();
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	await next.getByText('Only for your PC, not for the console: "PC Tools". Copy this to your PC').waitFor();
	assert.match(await next.innerText(), /Right: E:\\apps\./);
});

test('an old link to a console that is gone', async () => {
	await page.goto(`${SITE}/downloads/?aio=gone`);
	await page.getByText('This console is not here any more.').waitFor();
	await page.getByRole('link', { name: 'Show all consoles' }).click();
	await page.getByText('Which console do you have?').waitFor();
});

const reload = async () => {
	await page.reload();
	await page.waitForSelector('.aio-item');
};

test('reloading loses nothing', async () => {
	await page.emulateMedia({ reducedMotion: 'reduce' }); // Otherwise the page may still be scrolling to "What now?".
	await open('/downloads/?aio=wii');
	await page.getByLabel('Your PC').selectOption('mac');
	await button('Only the loader').click();
	await box('System Writer').check();
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	await page.locator('.aio-next').waitFor();
	await page.getByText('Show log').click();
	const state = async () => ({
		ticked: await ticked(), system: await page.getByLabel('Your PC').inputValue(), count: await count(),
		presets: await page.locator('.aio-preset').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-pressed'))),
		status: await page.locator('.aio-status[role=status]').innerText(), next: await page.locator('.aio-next').innerText(),
		log: await page.locator('.aio-log').innerText(),
	});
	await page.evaluate(() => scrollTo({ top: 200, behavior: 'instant' }));
	const before = await state();
	assert.match(before.log, /Done: Small-/);
	await reload();
	await page.waitForFunction(() => Math.abs(scrollY - 200) < 5);
	assert.deepEqual(await state(), before);
	await button('Clear').click();
	await reload();
	assert.deepEqual(await ticked(), [], 'and what was unticked stays unticked');
});

test('a zip that was interrupted by a reload can go on', async () => {
	const zips = [];
	page.on('request', request => { if (/aio\/v1\/zip/.test(decodeURIComponent(request.url()))) zips.push(request.url()); });
	page.on('dialog', dialog => dialog.accept());
	const answer = shop.zip;
	let asked;
	const isAsked = new Promise(done => { asked = done; });
	shop.zip = () => asked(); // Never sends anything.
	await open('/downloads/?aio=wii');
	await box('USB Loader').check();
	await button('Download ZIP').click();
	await isAsked;
	await reload();
	await page.getByText('The page was reloaded before the zip was finished. Click "Download ZIP" to go on.').waitFor();
	assert.deepEqual(await ticked(), ['loader']);
	shop.zip = answer;
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.equal(zips.length, 1, 'it is still the same zip, so it cannot be refused');
	await page.locator('.aio-next').waitFor();
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.equal(zips.length, 2);
});

test('the time to wait goes on after a reload', async () => {
	await open('/downloads/?aio=wii&preset=small');
	await page.route('**/aio/v1/zip*', route => route.fulfill({ status: 429, json: { code: 'aio_rate_limit', message: 'You are rate limited: one zip every 60 seconds. Please try again in 42 seconds.', data: { status: 429, seconds: 42 } } }));
	await button('Download ZIP').click();
	await page.getByText(/try again in \d+ seconds/).waitFor();
	await reload();
	await page.locator('.aio-status', { hasText: 'You are rate limited' }).waitFor();
	await page.getByText(/try again in \d+ seconds/).waitFor();
});

test('there is only the dark look, also for people who chose light before', async () => {
	await page.addInitScript(() => localStorage.setItem('aio-look', 'light'));
	for (const path of ['/downloads/', '/downloads/?aio=wii']) {
		await page.goto(`${SITE}${path}`);
		await button("I'm lost").waitFor();
		assert.equal(await page.getByRole('button', { name: /mode$/ }).count(), 0);
		const colors = node => node.evaluate(one => [getComputedStyle(one).backgroundColor, getComputedStyle(one).color]);
		assert.equal(await page.locator('.aio').first().evaluate(node => getComputedStyle(node, '::before').backgroundColor), 'rgb(11, 9, 32)');
		await button("I'm lost").click();
		const tour = page.getByRole('dialog');
		assert.deepEqual(await colors(tour.locator('.aio-tour-card')), ['rgb(22, 18, 47)', 'rgb(236, 234, 255)']);
		for (const node of [tour.getByRole('heading'), tour.getByRole('button', { name: 'Close' })]) {
			assert.equal((await colors(node))[1], 'rgb(236, 234, 255)');
		}
		await tour.getByRole('button', { name: 'Close' }).click();
	}
});

test('names stay readable in themes that color labels, like Astra', async () => {
	await open('/downloads/?aio=wii');
	await page.addStyleTag({ content: 'label, legend { color: rgb(1, 2, 3); }' });
	const colors = () => page.locator('.aio :is(label, legend)').evaluateAll(list => [...new Set(list.map(node => getComputedStyle(node).color))]);
	assert.deepEqual(await colors(), ['rgb(236, 234, 255)']);
});

const shopWindow = () => page.getByRole('dialog', { name: 'Open Shop Channel' });

/** Changes the list as the server sends it. */
const changeList = change => page.route('**/aio/v1/console/wii*', async route => {
	const reply = await route.fetch();
	const answer = await reply.json();
	change(answer.data);
	await route.fulfill({ response: reply, json: answer });
});

/** What the page shows, from top to bottom: each heading with the ids below it. */
const layout = () => page.locator('.aio-main, .aio-controls').evaluateAll(parts => parts.flatMap(part => [...part.querySelectorAll('.aio-browse, h3, .aio-section')]).filter(node => node.getClientRects().length)
	.map(node => (node.matches('.aio-section') ? [node.querySelector('legend').textContent, ...[...node.querySelectorAll('input')].map(input => input.value)] : node.textContent)));

test('the page has the sections and the order of the panel, wherever a file comes from', async () => {
	await changeList(data => {
		const [loader, writer, tool, gone] = ['loader', 'writer', 'tool', 'gone'].map(id => data.items.find(item => item.id === id));
		data.sections = [{ id: 'own', name: 'My section' }, { id: 'second', name: 'Second' }];
		data.items = [{ ...tool, section: 'second' }, { ...gone, section: 'own' }, { ...loader, section: 'own' }, { ...writer, section: 'second' }];
	});
	await open('/downloads/?aio=wii');
	assert.deepEqual(await layout(), ['Browse Open Shop Channel', ['My section', 'gone', 'loader'], ['Second', 'tool', 'writer']]);
});

test('at the very bottom it says that this was made by AI, with a link to the code', async () => {
	for (const [path, ready] of [['/downloads/?aio=wii', '.aio-item'], ['/downloads/', '.aio-consoles'], ['/wii-downloads/', '.aio-item']]) {
		await page.goto(SITE + path);
		await page.waitForSelector(ready);
		const last = page.locator('.aio > :last-child');
		assert.equal(await last.innerText(), 'This downloader was made by AI. Source code on GitHub', path);
		assert.equal(await last.getByRole('link').getAttribute('href'), 'https://github.com/Caver1K/Remake-AIO-Downloader');
	}
});

test('several downloads on one card have one tick', async () => {
	await changeList(({ items }) => { items.find(({ id }) => id === 'writer').card = 'loader'; });
	await page.setViewportSize({ width: 1300, height: 900 });
	await open('/downloads/?aio=wii');
	const both = page.locator('.aio-item', { hasText: 'USB Loader' });
	assert.equal(await page.locator('.aio-list input').count(), 3);
	assert.deepEqual(await both.locator('.aio-item-name').allInnerTexts(), ['USB Loader 1.0', 'System Writer 1.1']);
	const [left, right] = await both.locator('.aio-part').evaluateAll(list => list.map(node => node.getBoundingClientRect().toJSON()));
	assert.ok(right.left >= left.right - 2 && right.top === left.top, 'side by side');
	await both.getByText('System Writer').click(); // Everywhere on the card.
	assert.equal(await count(), '1 selected');
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	const { files } = await readDownload(download);
	assert.ok(files.some(file => file.includes('loader')) && files.some(file => file.includes('writer')), files);

	await button('Browse Open Shop Channel').click();
	const inShop = name => shopWindow().locator('.aio-item', { hasText: name }).getByRole('checkbox');
	assert.equal(await inShop('Shop writer').isChecked() && await inShop('Shop loader').isChecked(), true);
	await inShop('Shop writer').uncheck();
	assert.equal(await inShop('Shop loader').isChecked(), false, 'the other part follows right away');
	await inShop('Shop loader').check();
	assert.equal(await inShop('Shop writer').isChecked(), true);
	await inShop('Shop loader').uncheck();
	await button('Done').click();
	assert.deepEqual(await ticked(), [], 'all parts or none');

	await page.setViewportSize({ width: 320, height: 800 });
	const [upper, lower] = await both.locator('.aio-part').evaluateAll(list => list.map(node => node.getBoundingClientRect().toJSON()));
	assert.ok(lower.top >= upper.bottom - 2, 'below each other where there is no room');
});

test('the shop can be browsed if its only app is not the first part of a card', async () => {
	await changeList(data => {
		data.items = data.items.filter(({ id }) => ['gone', 'writer'].includes(id)).reverse();
		data.items.find(({ id }) => id === 'writer').card = 'gone';
	});
	await open('/downloads/?aio=wii');
	await button('Browse Open Shop Channel').click();
	await shopWindow().locator('.aio-item', { hasText: 'Shop writer' }).waitFor();
});

test('"Clear" also takes away what the last zip left on the page', async () => {
	await open('/downloads/?aio=wii');
	await box('USB Loader').check();
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	await page.getByText('is ready').waitFor();
	await page.locator('.aio-next').waitFor();
	const both = async () => await page.getByText('is ready').count() + await page.locator('.aio-next').count();
	await button('Clear').click();
	assert.equal(await both(), 0);
	await button('Undo').click();
	assert.deepEqual(await ticked(), ['loader']);
	assert.equal(await both(), 0);
	await page.reload();
	await page.waitForSelector('.aio-item');
	assert.equal(await both(), 0);
});

test('ticks from before two downloads got one card', async () => {
	await open('/downloads/?aio=wii');
	await box('System Writer').check();
	await changeList(({ items }) => { items.find(({ id }) => id === 'writer').card = 'loader'; });
	await page.reload();
	await page.waitForSelector('.aio-part');
	assert.deepEqual(await ticked(), ['loader']);
	assert.equal(await count(), '1 selected');
	await button('Clear').click();
	assert.deepEqual(await ticked(), []);
	await button('Undo').click();
	assert.deepEqual(await ticked(), ['loader']);
	await page.locator('.aio-item', { hasText: 'USB Loader' }).locator('input').uncheck();
	assert.equal(await count(), 'Nothing selected');
});

test('a part without a version for the choice is hidden, the card stays', async () => {
	await changeList(data => {
		data.models = [{ id: 'old', name: 'Old one' }, { id: 'new', name: 'New one' }];
		Object.assign(data.items.find(({ id }) => id === 'writer'), { card: 'loader', models: ['new'] });
	});
	await open('/downloads/?aio=wii');
	const card = page.locator('.aio-item', { hasText: 'USB Loader' });
	assert.equal(await card.getByText('System Writer').isVisible(), false);
	await box('USB Loader').check();
	await page.getByLabel('Your model').selectOption('new');
	assert.equal(await card.getByText('System Writer').isVisible(), true);
	assert.equal(await box('USB Loader').isChecked(), true);
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.ok((await readDownload(download)).files.some(file => file.includes('writer')));
});

test('the whole shop shows the warning label of the list', async () => {
	await page.route('**/aio/v1/console/wii*', async route => {
		const reply = await route.fetch();
		const answer = await reply.json();
		answer.data.items.find(({ id }) => id === 'loader').warning = 'Only for normal Wii';
		await route.fulfill({ response: reply, json: answer });
	});
	await open('/downloads/?aio=wii');
	await button('Browse Open Shop Channel').click();
	await shopWindow().locator('.aio-item', { hasText: 'Shop loader' }).getByText('Only for normal Wii').waitFor();
	assert.equal(await shopWindow().getByText('Only for normal Wii').count(), 1);
});

test('a download that is gone from the list is not a change by the visitor', async () => {
	await open('/downloads/?aio=wii');
	await box('USB Loader').check();
	await box('System Writer').check();
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	await page.getByText('is ready').waitFor();
	await page.route('**/aio/v1/console/wii*', async route => {
		const reply = await route.fetch();
		const answer = await reply.json();
		answer.data.items = answer.data.items.filter(({ id }) => id !== 'writer');
		await route.fulfill({ response: reply, json: answer });
	});
	await page.reload();
	await page.getByText('is ready').waitFor();
	await box('USB Loader').uncheck();
	assert.equal(await page.getByText('is ready').count(), 0);
});

test('the whole shop: search, add an app, reload, and get it in the zip', async () => {
	await open();
	await button('Browse Open Shop Channel').click();
	const rows = shopWindow().locator('.aio-item');
	await rows.first().waitFor();
	assert.deepEqual(await rows.locator('input').count(), 3, 'without the one that is only for the Wii mini');
	assert.equal(await shopWindow().getByText('Writes to system memory').count(), 1);
	await shopWindow().getByLabel('Search').fill('BOTH');
	assert.equal(await rows.count(), 1);
	await rows.first().click();
	await shopWindow().getByText('1 app, 1 ticked').waitFor();
	await shopWindow().getByLabel('Search').fill('');
	await shopWindow().getByRole('checkbox', { name: /Shop loader/ }).check(); // This one is in the list already.
	await button('Done').click();
	assert.equal(await count(), '2 selected');
	const added = page.getByRole('group', { name: 'Added by you' });
	assert.equal(await added.getByRole('checkbox', { name: /Shop both/ }).isChecked(), true);
	assert.deepEqual((await layout()).map(part => (Array.isArray(part) ? part[0] : part)), ['Browse Open Shop Channel', 'Added by you', 'Essentials', 'PC tools']);
	assert.equal(await box('USB Loader').isChecked(), true);

	await page.reload();
	await page.waitForSelector('.aio-item');
	assert.deepEqual((await ticked()).sort(), ['loader', 'osc:both']);
	await button('Clear').click();
	assert.equal(await added.count(), 0);
	await reload();
	await button('Undo').click();
	assert.deepEqual((await ticked()).sort(), ['loader', 'osc:both'], 'added apps come back too');
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.deepEqual((await readDownload(download)).files, ['apps/both/boot.dol', 'apps/loader/boot.dol'].concat('LICENSE').sort());

	await button('Browse Open Shop Channel').click();
	await shopWindow().getByRole('checkbox', { name: /Shop both/ }).uncheck();
	await page.keyboard.press('Escape');
	assert.equal(await added.count(), 0);
	assert.deepEqual(await ticked(), ['loader']);
	await button('Clear').click();
	assert.deepEqual(await ticked(), []);
});

test('an own app list: its apps come from its own addresses', async () => {
	const asked = [];
	await page.route('https://list.example/**', async route => {
		const url = new URL(route.request().url());
		asked.push(url.pathname);
		const headers = { 'Access-Control-Allow-Origin': '*' };
		return url.pathname === '/api'
			? route.fulfill({ headers, json: [{ slug: 'mine', name: 'My app', version: '7', assets: { archive: { url: 'https://list.example/files/mine.zip', size: 5 } } }] })
			: route.fulfill({ headers, contentType: 'application/zip', body: await zipOf({ 'apps/mine/boot.dol': 'mine' }) });
	});
	await page.route(/v1\/console\/wii/, async route => {
		const response = await route.fetch();
		const answer = await response.json();
		return route.fulfill({ response, json: { ...answer, data: { ...answer.data, shopUrl: 'https://list.example/api' } } });
	});
	await open();
	await button('Browse all apps').click();
	await page.getByRole('dialog', { name: 'All apps' }).getByRole('checkbox', { name: /My app/ }).check();
	await button('Done').click();
	await page.reload();
	await page.waitForSelector('.aio-item');
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.deepEqual((await readDownload(download)).files, ['apps/mine/boot.dol']);
	assert.ok(asked.includes('/files/mine.zip'), asked.join());
});

test('the shop does not answer: say so, and try again', async () => {
	const good = shop.list;
	shop.list = route => route.abort();
	await page.clock.install();
	await open();
	await button('Browse Open Shop Channel').click();
	await shopWindow().getByText('The list could not be loaded').waitFor();
	shop.list = good;
	await page.clock.fastForward(61_000);
	await button('Try again').click();
	await shopWindow().locator('.aio-item').first().waitFor();
});

test('the size of files that go through this site', async () => {
	await open();
	await box('Gone Tool').check();
	await page.getByText('1 selected, size not known yet').waitFor();
	await box('Gone Tool').uncheck();
	await box('Windows Tool').check();
	await page.getByText('1 selected, 100 KB').waitFor();
});

test('the shop closes with a click next to it, but not on its edge or after selecting text', async () => {
	await open();
	await button('Browse Open Shop Channel').click();
	await shopWindow().locator('.aio-item').first().waitFor();
	const { x, y } = await shopWindow().boundingBox();
	await page.mouse.click(x + 5, y + 5);
	const search = await shopWindow().getByLabel('Search').boundingBox();
	await page.mouse.move(search.x + 20, search.y + 10);
	await page.mouse.down();
	await page.mouse.move(x - 8, y + 200);
	await page.mouse.up();
	assert.equal(await shopWindow().isVisible(), true);
	await page.mouse.click(x - 8, y + 200);
	await shopWindow().waitFor({ state: 'detached' });
});

test('without internet, what is there from the last zip stays', async () => {
	await open('/downloads/?aio=wii&preset=small');
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	await page.locator('.aio-next').waitFor();
	await context.setOffline(true);
	await button('Download ZIP').click();
	await page.locator('.aio-status', { hasText: 'There is no internet connection.' }).waitFor();
	assert.equal(await page.locator('.aio-next').count(), 1);
	assert.match(await page.locator('.aio-log').textContent(), /Done: Small-/);
	await context.setOffline(false);
});

test('with the keyboard: "Stop" has the focus during a download, then the button again', async () => {
	await open('/downloads/?aio=wii');
	await box('USB Loader').check();
	let go;
	shop.zip = async route => { await new Promise(done => { go = done; }); await route.abort(); };
	const focused = () => page.evaluate(() => document.activeElement.textContent);
	await button('Download ZIP').press('Enter');
	await page.waitForFunction(() => document.activeElement.textContent === 'Stop');
	await page.waitForTimeout(300);
	await page.keyboard.press('Enter');
	await page.getByText('Stopped.').waitFor();
	assert.equal(await focused(), 'Download ZIP');
	go?.();
});

test('programs for the PC come before the card is ejected', async () => {
	await open('/downloads/?aio=wii');
	await page.getByLabel('Your PC').selectOption('windows');
	await box('Windows Tool').check();
	await box('USB Loader').check();
	await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.deepEqual(await page.locator('.aio-next li strong').allInnerTexts(), ['Extract the zip.', 'Programs for your PC.', 'Eject the SD card.', 'Follow the guide.']);
});

test('the font: DM Sans from this site for everything except the log, and nobody else is asked', async () => {
	const hosts = new Set();
	const fonts = [];
	page.on('request', request => { hosts.add(new URL(request.url()).host); /\.woff2/.test(request.url()) && fonts.push(request.url()); });
	await open();
	await page.evaluate(() => document.fonts.ready);
	const fontOf = selector => page.locator(selector).first().evaluate(node => getComputedStyle(node).fontFamily);
	for (const selector of ['.aio', '.aio h2', '.aio .aio-item-name', '.aio button', '.aio .aio-made-by']) {
		assert.match(await fontOf(selector), /^"AIO Downloader", sans-serif$/, selector);
	}
	assert.doesNotMatch(await fontOf('.aio-log'), /AIO Downloader/);
	assert.ok(await page.evaluate(() => [...document.fonts].some(({ family, status }) => /AIO Downloader/.test(family) && status === 'loaded')));
	assert.ok(fonts.some(url => /dm-sans\/latin-400\.woff2/.test(url)) && fonts.every(url => url.startsWith(SITE)), fonts.join());
	assert.ok(![...hosts].some(host => /fontsource|jsdelivr|googleapis|gstatic/.test(host)), [...hosts].join());
	await button('Browse Open Shop Channel').click();
	assert.match(await fontOf('.aio-shop h3'), /AIO Downloader/);
	assert.match(await fontOf('.aio-shop input'), /AIO Downloader/);
});

test('a browser from before URL.canParse, with the chapters of a video', async () => {
	await context.addInitScript(() => { delete URL.canParse; });
	await changeList(data => { data.help = { ...data.help, guideUrl: 'https://www.youtube.com/watch?v=x', guideName: 'A video', chapters: [{ time: '2:05', name: 'What you need' }] }; });
	await open('/downloads/?aio=wii');
	assert.equal(await page.evaluate(() => typeof URL.canParse), 'undefined');
	await button('Only the loader').click();
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.ok((await readDownload(download)).files.length > 0);
	await button("I'm lost").click();
	const chapter = page.locator('a', { hasText: 'What you need' });
	for (let step = 0; step < 10 && !await chapter.count(); step++) {
		await button('Next').click();
	}
	assert.equal(await chapter.getAttribute('href'), 'https://www.youtube.com/watch?v=x&t=125s');
});
