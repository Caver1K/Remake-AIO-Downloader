import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, PASSWORD, SITE, fakeShop, logIn, watchErrors, zipOf } from './lib/helpers.mjs';

const PANEL = `${SITE}/wp-admin/admin.php?page=aio-downloader`;
const CORS = { 'Access-Control-Allow-Origin': '*' };
let browser, context, page, shop, errors;

before(async () => { browser = await chromium.launch(); });
after(() => browser.close());
beforeEach(async () => {
	context = await browser.newContext({ viewport: { width: 1300, height: 1000 }, acceptDownloads: true });
	shop = await fakeShop(context);
	page = await context.newPage();
	page.setDefaultTimeout(8000);
	errors = [];
	watchErrors(page, errors);
	await logIn(page, 'boss');
});
afterEach(async () => {
	await context.close();
	assert.deepEqual(errors, []);
});

const button = (name, where = page) => where.getByRole('button', { name, exact: true });
const top = () => page.getByRole('dialog').last();
const label = name => top().getByLabel(name, { exact: true });
const tab = name => page.locator('.nav-tab', { hasText: name }).click();
const toast = text => page.locator('.aio-toast', { hasText: text }).waitFor();
const openWii = async () => {
	await page.goto(`${PANEL}#console/wii`);
	await button('Add download').waitFor();
};
const visitorSees = async name => {
	const visitor = await browser.newContext();
	await fakeShop(visitor);
	const view = await visitor.newPage();
	await view.goto(`${SITE}/downloads/?aio=wii`);
	await view.locator('.aio-item').first().waitFor();
	const count = await view.getByRole('checkbox', { name }).count();
	await visitor.close();
	return count;
};
const edit = async (from, to) => {
	await button(`Edit ${from}`).click();
	await label('Name').fill(to);
	await button('Save as draft', top()).click();
	await toast('Saved');
};

test('publish shows the changes first, restore and discard bring them back', async () => {
	await openWii();
	await button('Edit Gone Tool').click();
	await button('Delete', top()).click();
	await button('Delete', top()).click();
	await toast('Saved');
	await button('Add from homebrew store').click();
	await top().getByRole('button', { name: /Shop both/ }).click();
	await button('Save as draft', top()).click();
	await toast('Saved');
	assert.equal(await visitorSees(/^Gone Tool/), 1);

	await button('Publish').click();
	const text = await top().innerText();
	assert.match(text, /Added: Shop both/);
	assert.match(text, /Changed: USB Loader \(draft\)/);
	assert.match(text, /Removed: Gone Tool/);
	assert.equal(await visitorSees(/^Gone Tool/), 1);
	await button('Publish now', top()).click();
	await toast('Published');
	assert.equal(await visitorSees(/^Gone Tool/), 0);
	assert.equal(await visitorSees(/^Shop both/), 1);
	assert.equal(await page.locator('.aio-state').innerText(), 'Published');
	assert.equal(await button('Publish').count(), 0);

	await button('History').click();
	await top().getByText('newest first').waitFor();
	assert.equal(await top().locator('tbody tr').count(), 2);
	assert.match(await top().locator('tbody tr').first().innerText(), /boss[\s\S]*4 downloads/);
	await button('Restore', top().locator('tbody tr').nth(1)).click();
	await button('Restore', top()).click();
	await toast('Restored');
	assert.equal(await visitorSees(/^Gone Tool/), 1);

	await edit('USB Loader', 'USB Loader 2');
	await button('Discard changes').click();
	await button('Discard', top()).click();
	await button('Edit USB Loader').waitFor();
	assert.equal(await page.locator('.aio-state').innerText(), 'Published');
});

test('check all links goes on after a dead one', async () => {
	await context.route('**/aio/v1/admin/try', async route => {
		// The test site cannot reach the real shop.
		const { source } = route.request().postDataJSON();
		return source.type === 'osc' ? route.fulfill({ json: { ok: true, status: 206, size: 1, cors: true, filename: 'x.zip', version: '' } }) : route.continue();
	});
	await openWii();
	await button('Check all links').click();
	await top().getByText('4 of 4 checked. 1 does not work.').waitFor();
	const rows = await top().locator('tbody tr').allInnerTexts();
	assert.match(rows.find(row => row.includes('Gone Tool')), /error 404/);
	assert.match(rows.find(row => row.includes('Windows Tool')), /✓/);
	assert.match(rows.find(row => row.includes('USB Loader')), /✓/);
	await button('Close', top()).click();
	const row = name => page.locator('.aio-row', { hasText: name });
	await row('Gone Tool').getByText(/✗ Dead link.*: The host answered with error 404\./).waitFor();
	assert.equal(await page.locator('.aio-row .aio-dead').count(), 1);
	await page.getByRole('link', { name: '← All consoles' }).click();
	await page.getByRole('row', { name: /^Wii / }).getByText('✗ 1 dead link').waitFor();
});

test('check file conflicts names both downloads and the path', async () => {
	shop.zip = async route => route.fulfill({ body: await zipOf({ 'apps/same/boot.dol': 'x' }), headers: CORS });
	await openWii();
	await button('Check file conflicts').click();
	assert.match(await top().innerText(), /4 downloads/);
	await button('Start', top()).click();
	await top().getByText('Finished').waitFor();
	const text = await top().innerText();
	assert.match(text, /apps\/same\/boot\.dol/);
	assert.match(text, /USB Loader, System Writer/);
	assert.match(text, /Gone Tool: .*404/);
});

test('check file conflicts also shows rules that match nothing', async () => {
	await openWii();
	await button('Edit USB Loader').click();
	await top().locator('summary', { hasText: 'File rules by hand' }).click();
	await label('Files and folders, one per line').fill('gone/');
	await button('Save as draft', top()).click();
	await toast('Saved');
	await button('Check file conflicts').click();
	await button('Start', top()).click();
	await top().getByText('Finished').waitFor();
	assert.match(await top().innerText(), /USB Loader: the rule "gone\/" matches nothing/);
});

test('saving works again after logging in in a second tab', async () => {
	await openWii();
	await page.context().clearCookies();
	await button('Edit USB Loader').click();
	await label('Description').fill('Written while logged out');
	await button('Save as draft', top()).click();
	await top().getByText('You were logged out').waitFor();
	const second = await page.context().newPage();
	await logIn(second, 'boss');
	await second.close();
	await button('Save as draft', top()).click();
	await toast('Saved');
	await page.reload();
	await button('Edit USB Loader').click();
	assert.equal(await label('Description').inputValue(), 'Written while logged out');
});

test('update the cache by hand', async () => {
	await openWii();
	await button('Update cache').click();
	const row = name => top().locator('tr', { hasText: name });
	await row('Gone Tool').getByText('Not stored yet').waitFor();
	assert.equal(await row('USB Loader').count(), 0, 'comes directly from the shop');
	await button('Update Windows Tool (Windows)', top()).click();
	await row('Windows Tool').getByText('100 KB').waitFor();
	await row('Windows Tool').getByText('less than a minute ago').waitFor();
	await button('Update all', top()).click();
	await row('Gone Tool').getByText('404').waitFor();
	await top().getByText('2 of 2 done. 1 failed.').waitFor();
	assert.match(await row('Windows Tool').innerText(), /100 KB/);
});

test('updating waits while the site is busy, or while its web server gave up', async () => {
	await openWii();
	const answers = [
		{ status: 503, json: { code: 'aio_busy', message: 'This site is busy with other downloads.', data: { status: 503 } } },
		{ status: 504, body: '<html>Gateway Time-out</html>' },
	];
	let sent = 0;
	await page.route('**/admin/console/wii/cache*', async route => {
		if (route.request().method() !== 'POST' || !answers.length) {
			return route.continue();
		}
		sent++;
		const answer = answers.shift();
		if (answer.status === 504) {
			await route.fetch(); // The server goes on with it.
		}
		return route.fulfill(answer);
	});
	await button('Update cache').click();
	await button('Update Windows Tool (Windows)', top()).click();
	const row = top().locator('tr', { hasText: 'Windows Tool' });
	await row.getByText('Waiting, the site is busy').waitFor();
	await row.getByText('100 KB, checked less than a minute ago').waitFor({ timeout: 20000 });
	assert.equal(sent, 2);
});

test('settings: see and empty the stored files', async () => {
	await page.goto(`${PANEL}#settings`);
	await page.getByText(/At the moment: \d+ KB/).waitFor();
	await button('Empty cache').click();
	await button('Empty cache now', top()).click();
	await toast('Emptied');
	await page.getByText('At the moment: 0 bytes').waitFor();
});

const DM_SANS = new URL('../../aio-downloader/assets/fonts/dm-sans/latin-400.woff2', import.meta.url).pathname;
/** The catalogue of fonts, made up. Every preview is DM Sans. */
const fakeFonts = async (fonts = [['roboto', 'Roboto'], ['lobster', 'Lobster', { category: 'display' }], ['ivrit', 'Ivrit', { subsets: ['hebrew'], defSubset: 'hebrew' }], ...Array.from({ length: 200 }, (_, i) => [`font-${i}`, `Font ${String(i).padStart(3, '0')}`])]) => {
	const asked = [];
	const headers = { 'Access-Control-Allow-Origin': '*' };
	await page.route('https://api.fontsource.org/**', route => (fonts ? route.fulfill({ headers, json: fonts.map(([id, family, more]) => ({ id, family, category: 'sans-serif', subsets: ['latin'], defSubset: 'latin', weights: [400], styles: ['normal'], ...more })) }) : route.abort()));
	await page.route('https://cdn.jsdelivr.net/**', route => { asked.push(route.request().url()); return route.fulfill({ headers, path: DM_SANS, contentType: 'font/woff2' }); });
	return asked;
};

test('settings: search a font, see it before visitors do, and save it', async () => {
	const asked = await fakeFonts();
	await page.goto(`${PANEL}#settings`);
	const part = page.getByRole('group', { name: 'Font', exact: true });
	await part.getByText('DM Sans', { exact: true }).waitFor();
	await button('Choose font').click();
	const fonts = top().locator('.aio-font');
	await top().getByText('205 fonts').waitFor();
	await top().getByRole('heading', { name: 'Chosen now and before' }).waitFor();
	assert.match(await fonts.first().innerText(), /DM Sans[\s\S]*Chosen/);
	assert.match(await fonts.nth(1).innerText(), /Same as the website/);
	assert.equal(await fonts.filter({ hasText: 'DM Sans' }).count(), 1, 'not twice');
	await page.waitForTimeout(500);
	assert.ok(asked.length > 0 && asked.length < 60, `only what can be seen is loaded, not ${asked.length}`);
	await label('Search').fill('lob');
	await top().getByText('1 font', { exact: true }).waitFor();
	await label('Preview text').fill('Hello Wii');
	assert.match(await fonts.first().innerText(), /Hello Wii/);
	await label('Search').fill('no such font');
	await top().getByText('No font fits').waitFor();
	await label('Search').fill('');
	await label('Kind').selectOption('display');
	assert.equal(await fonts.count(), 1);
	await label('Kind').selectOption('');
	await label('Search').fill('ivrit');
	await top().getByText('No Latin letters').waitFor();
	await label('Search').fill('roboto');
	assert.equal(await top().getByRole('heading', { name: 'Chosen now and before' }).count(), 0, 'only what was searched for');
	await fonts.first().click();
	await part.getByText('Roboto', { exact: true }).waitFor();
	await part.getByText('Not saved yet').waitFor();

	let sent;
	await page.route(/v1\/admin\/settings/, async route => {
		if (route.request().method() !== 'POST') {
			return route.continue();
		}
		sent = route.request().postDataJSON();
		return route.fulfill({ status: 400, json: { code: 'aio_invalid', message: 'This font could not be fetched.', data: { status: 400, field: 'font' } } });
	});
	await button('Save settings').click();
	await part.getByText('This font could not be fetched.').waitFor();
	assert.equal(sent.font, 'roboto');
	await page.unroute(/v1\/admin\/settings/);

	await button('Choose font').click();
	await top().getByText('205 fonts').waitFor();
	assert.match((await fonts.allInnerTexts()).slice(0, 2).join(), /Roboto[\s\S]*Chosen[\s\S]*DM Sans/, 'the new one, and the one visitors see');
	await top().locator('.aio-font', { hasText: 'Same as the website' }).click();
	await button('Save settings').click();
	await toast('Saved');
	await part.getByText('Same as the website', { exact: true }).waitFor();
	assert.equal(await part.getByText('Not saved yet').count(), 0);
	const visitor = await browser.newPage();
	await visitor.goto(`${SITE}/downloads/`);
	await visitor.locator('.aio h2').first().waitFor();
	assert.doesNotMatch(await visitor.locator('.aio').evaluate(node => getComputedStyle(node).fontFamily), /AIO Downloader/);
	await visitor.close();
});

test('settings: an own font, without the catalogue', async () => {
	await fakeFonts(null);
	await page.goto(`${PANEL}#settings`);
	await button('Choose font').click();
	await top().getByText(/The catalogue could not be loaded/).waitFor();
	await button('Import a font').click();
	await label('Normal').setInputFiles({ name: 'Broken.woff2', mimeType: 'font/woff2', buffer: Buffer.from('no font') });
	await button('Import', top()).click();
	await top().getByText(/not a font/).waitFor();
	await label('Normal').setInputFiles(DM_SANS);
	assert.equal(await label('Name').inputValue(), 'latin 400', 'not the name of the broken one');
	await label('Name').fill('My own');
	await label('Bold').setInputFiles(DM_SANS);
	await button('Import', top()).click();
	const part = page.getByRole('group', { name: 'Font', exact: true });
	await part.getByText('My own', { exact: true }).waitFor();
	await button('Save settings').click();
	await toast('Saved');
	const visitor = await browser.newPage();
	const loaded = [];
	visitor.on('request', request => /\.woff2/.test(request.url()) && !request.url().includes('/themes/') && loaded.push(request.url()));
	await visitor.goto(`${SITE}/downloads/`);
	await visitor.locator('.aio h2').first().waitFor();
	await visitor.evaluate(() => document.fonts.ready);
	assert.ok(loaded.length > 0 && loaded.every(url => url.startsWith(`${SITE}/wp-content/uploads/aio-downloader-fonts/`)), loaded.join());
	await visitor.close();

	await button('Choose font').click();
	assert.equal(await button('Delete My own', top()).isDisabled(), true, 'visitors see it');
	await top().locator('.aio-font', { hasText: 'DM Sans' }).first().click();
	await button('Save settings').click();
	await toast('Saved');
	await button('Choose font').click();
	await button('Delete My own', top()).click();
	await button('Delete', top()).click();
	await top().locator('.aio-font', { hasText: 'My own' }).waitFor({ state: 'detached' });
});

test('settings: a bar while the font is fetched, gone 4 seconds after it is done', async () => {
	await fakeFonts();
	let step = 0;
	let finish;
	const finished = new Promise(done => { finish = done; });
	await page.route(/admin\/font-progress/, route => route.fulfill({ json: { done: step, total: 4 } }));
	await page.route(/v1\/admin\/settings/, async route => {
		if (route.request().method() !== 'POST') {
			return route.continue();
		}
		await finished;
		const { font, ...others } = route.request().postDataJSON();
		return route.continue({ postData: JSON.stringify(others) });
	});
	await page.goto(`${PANEL}#settings`);
	await button('Choose font').click();
	await label('Search').fill('lobster');
	await top().locator('.aio-font', { hasText: 'Lobster' }).click();
	await button('Save settings').click();
	const box = page.locator('.aio-toast');
	const bar = box.getByRole('progressbar');
	await bar.waitFor();
	await page.waitForTimeout(4500);
	step = 3;
	await page.waitForFunction(() => document.querySelector('.aio-toast progress')?.value === .75);
	assert.match(await box.innerText(), /Getting the font/);
	finish();
	await toast('Saved');
	assert.equal(await bar.evaluate(node => node.value), 1);
	await page.waitForTimeout(3000);
	assert.equal(await box.count(), 1);
	await page.waitForTimeout(1500);
	assert.equal(await box.count(), 0);
});

test('settings: the font window while the catalogue loads, and when previews fail', async () => {
	await fakeFonts();
	let answer;
	const wait = new Promise(done => { answer = done; });
	await page.route('https://api.fontsource.org/**', async route => { await wait; return route.fallback(); });
	await page.route('https://cdn.jsdelivr.net/**', route => route.abort());
	await page.goto(`${PANEL}#settings`);
	await button('Choose font').click();
	await label('Search').fill('lobster');
	await top().getByText('Loading...', { exact: true }).waitFor();
	assert.equal(await top().getByText('No font fits').count(), 0);
	answer();
	await top().getByText('1 font', { exact: true }).waitFor();
	const sample = top().locator('.aio-font', { hasText: 'Lobster' }).getByText('The preview could not be loaded.');
	await sample.waitFor();
	await label('Preview text').fill('Hello');
	await page.waitForTimeout(200);
	assert.equal(await sample.count(), 1, 'not a text that looks like a preview');
});

test('settings: a warning when a font with this name is there already', async () => {
	await fakeFonts();
	await page.goto(`${PANEL}#settings`);
	await button('Choose font').click();
	await top().getByText(/20\d fonts/).waitFor();
	const add = async name => {
		await button('Import a font').click();
		await label('Normal').setInputFiles(DM_SANS);
		await label('Name').fill(name);
		await button('Import', top()).click();
	};
	await add('Twin');
	await page.getByRole('group', { name: 'Font', exact: true }).getByText('Twin', { exact: true }).waitFor();
	await button('Choose font').click();
	await add('twin ');
	await top().getByText('You already imported a font with the name "Twin".').waitFor();
	await button('Cancel', top()).click();
	await top().getByText('This name is taken.').waitFor();
	await label('Name').fill('Lobster');
	await button('Import', top()).click();
	await top().getByText('The font "Lobster" is in the list already.').waitFor();
	await button('Import anyway', top()).click();
	await page.getByRole('group', { name: 'Font', exact: true }).getByText('Lobster', { exact: true }).waitFor();
});

test('settings: the panel has the font as well, right after saving', async () => {
	await fakeFonts();
	const pick = async name => {
		await button('Choose font').click();
		await top().getByText(/20\d fonts/).waitFor();
		await label('Search').fill(name);
		await top().locator('.aio-font', { has: page.getByText(name, { exact: true }) }).click();
	};
	const save = async () => { await button('Save settings').click(); await toast('Saved'); };
	const fontOf = node => node.evaluate(one => getComputedStyle(one).fontFamily);
	const loaded = name => page.waitForFunction(part => {
		const links = [...document.querySelectorAll('link[href*="/font.css"]')];
		return part ? links.length === 1 && links[0].href.includes(part) && [...document.fonts].some(({ family, status }) => /AIO Downloader/.test(family) && status === 'loaded')
			: !links.length && ![...document.fonts].some(({ family }) => /AIO Downloader/.test(family));
	}, name);
	await page.goto(`${PANEL}#settings`);
	await pick('DM Sans');
	await save();
	await page.reload();
	await button('Choose font').waitFor();
	await loaded('/dm-sans/');
	await button('Choose font').click();
	await top().getByText(/20\d fonts/).waitFor();
	for (const node of [page.locator('#aio-admin h1'), button('Save settings'), page.getByLabel('Largest file in MB', { exact: true }), top().getByRole('heading', { name: 'Choose font' }), label('Search'), label('Kind')]) {
		assert.match(await fontOf(node), /^"AIO Downloader"/, String(node));
	}
	assert.doesNotMatch(await fontOf(page.locator('#adminmenu .wp-menu-name').first()), /AIO Downloader/, 'WordPress keeps its own');
	await label('Search').fill('lobster');
	await top().locator('.aio-font', { hasText: 'Lobster' }).first().locator('.aio-font-sample').evaluate(async node => {
		while (!/aio-preview/.test(node.style.fontFamily)) { await new Promise(done => { setTimeout(done, 50); }); }
	});
	await button('Import a font').click();
	await label('Normal').setInputFiles(DM_SANS);
	await label('Name').fill('Panel test');
	await button('Import', top()).click();
	await page.getByRole('group', { name: 'Font', exact: true }).getByText('Panel test', { exact: true }).waitFor();
	await loaded('/dm-sans/');
	await save();
	assert.match(await fontOf(page.locator('.aio-toast')), /^"AIO Downloader"/);
	await loaded('/own.');
	await pick('Same as the website');
	await save();
	await loaded('');
	await pick('DM Sans');
	await save();
	await loaded('/dm-sans/');
	// The next one is saved before the last one is there.
	await page.route(/own\.\w+\/font\.css/, async route => { await new Promise(done => { setTimeout(done, 2500); }); await route.continue().catch(() => {}); });
	await pick('Panel test');
	await save();
	await pick('Same as the website');
	await save();
	await page.waitForTimeout(3000);
	await loaded('');
	await pick('DM Sans');
	await save();
	await loaded('/dm-sans/');
});

test('settings: bold of an own font, and the window of the file field', async () => {
	await fakeFonts(null);
	await page.goto(`${PANEL}#settings`);
	const weightOf = async file => {
		await button('Choose font').click();
		await button('Import a font').click();
		await label('Normal').setInputFiles(new URL(`./lib/fonts/${file}`, import.meta.url).pathname);
		const answer = page.waitForResponse(/v1\/admin\/fonts/);
		await button('Import', top()).click();
		const { id, own } = await (await answer).json();
		return (await (await context.request.get(own.find(one => one.id === id).url.replace(/[^/]+$/, 'font.css'))).text()).match(/font-weight: ([\d ]+);/)[1];
	};
	assert.equal(await weightOf('all-weights.woff2'), '100 1000');
	assert.equal(await weightOf('only-size.woff2'), '400', 'so the browser makes the bold');

	await button('Choose font').click();
	await button('Import a font').click();
	await label('Normal').dispatchEvent('cancel', { bubbles: true });
	await page.waitForTimeout(300);
	assert.equal(await label('Normal').count(), 1, 'closing the file dialog leaves the window open');
	await page.keyboard.press('Escape');
	await label('Normal').waitFor({ state: 'detached' });
});

test('settings: the files of the font are gone', async () => {
	let lost = 'own.12345678';
	await page.route(/v1\/admin\/settings/, async route => {
		const response = await route.fetch();
		const json = await response.json();
		return route.fulfill({ response, json: { ...json, font: lost, fonts: { ...json.fonts, lost: true } } });
	});
	await page.goto(`${PANEL}#settings`);
	await page.getByText(/so visitors see DM Sans. Import the font again/).waitFor();
	lost = 'lobster';
	await page.reload();
	await page.getByText(/so visitors see DM Sans. Choose the font once more/).waitFor();
});

test('a new editor can log in and sees only the ticked console', async () => {
	await page.goto(`${PANEL}#users`);
	await button('Add user').click();
	await label('Username').fill('newbie');
	await label('Password').fill('short');
	await label('Two Models').check();
	await button('Save', top()).click();
	await top().getByText('at least 10 characters').waitFor();
	await label('Password').fill(PASSWORD);
	await button('Save', top()).click();
	await toast('Saved');
	assert.match(await page.locator('tr', { hasText: 'newbie' }).innerText(), /Editor[\s\S]*Two Models/);
	assert.equal(await page.locator('tr', { hasText: 'admin@' }).count(), 0);

	const other = await browser.newContext();
	const view = await other.newPage();
	await logIn(view, 'newbie');
	await view.getByRole('link', { name: 'Two Models' }).waitFor();
	assert.equal(await view.getByRole('link', { name: 'Wii', exact: true }).count(), 0);
	await other.close();

	await button('Edit newbie').click();
	await label('Username').fill('novice');
	await button('Save', top()).click();
	await toast('Saved');
	await button('Edit novice').click();
	await button('Delete', top()).click();
	await button('Delete', top()).click();
	await page.locator('tr', { hasText: 'novice' }).waitFor({ state: 'detached' });
});

test('settings: lookups that are left, and updates of the plugin', async () => {
	const open = async more => {
		await page.unrouteAll();
		await page.route(/v1\/admin\/settings/, async route => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...await response.json(), ...more } });
		});
		await page.goto('about:blank');
		await page.goto(`${PANEL}#settings`, { waitUntil: 'domcontentloaded' });
		await button('Save settings').waitFor();
	};
	const soon = Math.floor(Date.now() / 1000) + 600;
	const plugin = { version: '1.0.0', newest: '1.0.0', local: false, update: 'https://x.example/update?a=1&b=2', look: 'https://x.example/look' };
	await open({});
	await page.getByText('GitHub was not asked in the last hour.').waitFor();
	await page.getByText('This is the local site.').waitFor();
	assert.equal(await page.getByRole('link', { name: 'Look for updates' }).count(), 0);

	await open({ plugin, github: [{ id: '', end: '', limit: 5000, remaining: 4990, reset: soon, paused: 0, refused: false }] });
	await page.getByText(/^GitHub allows 4,990 more lookups until \d\d:\d\d, of 5,000 an hour\.$/).waitFor();
	await page.getByText('This is the newest version.').waitFor();
	assert.equal(await page.getByRole('link', { name: 'Look for updates' }).getAttribute('href'), plugin.look);
	assert.equal(await page.getByRole('link', { name: /^Update to/ }).count(), 0);

	await open({ plugin: { ...plugin, newest: '1.10.0' }, github: [{ id: '', end: '', limit: 60, remaining: 0, reset: soon, paused: soon, refused: false }] });
	await page.getByText(/^GitHub's limit is reached\. The next lookup is at \d\d:\d\d\./).waitFor();
	assert.equal(await page.getByRole('link', { name: 'Update to 1.10.0' }).getAttribute('href'), plugin.update);

	const one = { limit: 5000, remaining: 0, reset: soon, paused: 0, refused: false };
	const texts = () => page.locator('.aio-token .aio-row-source').allInnerTexts();
	const allUsedUp = page.getByText('No token works at the moment.');
	await open({ github: [{ ...one, id: 'a', end: 'aaaa', paused: soon }, { ...one, id: 'b', end: 'bbbb', refused: true }, { ...one, id: 'c', end: 'cccc', remaining: 4990 }, { ...one, id: 'd', end: 'dddd', limit: 0, reset: 0 }] });
	const shown = await texts();
	assert.match(shown[0], /^Used up until \d\d:\d\d\.$/);
	assert.match(shown[1], /^GitHub refuses it\./);
	assert.match(shown[2], /^4,990 of 5,000 lookups left until \d\d:\d\d\.$/);
	assert.equal(shown[3], 'Not used in the last hour.');
	assert.equal(await allUsedUp.count(), 0);
	await open({ github: [{ ...one, id: 'a', end: 'aaaa', paused: soon }, { ...one, id: 'b', end: 'bbbb', refused: true }] });
	await allUsedUp.waitFor();

	await open({ plugin: { ...plugin, newest: '1.10.0', update: '', look: '' } });
	await page.getByText('Version 1.10.0 is available. A WordPress administrator can update it.').waitFor();
	await open({ plugin: { ...plugin, newest: '' } });
	await page.getByText('Not known yet if there is a newer one.').waitFor();
	await page.unrouteAll();
});

test('settings: nothing that was typed gets lost', async () => {
	await page.goto(`${SITE}/wp-admin/admin.php?page=aio-downloader#settings`);
	const token = page.getByLabel('GitHub token', { exact: true });
	await token.fill('ghp_forthetest');
	await button('Save settings').click();
	await page.locator('.aio-toast', { hasText: 'Saved' }).waitFor();
	const most = page.getByLabel('Files sent at once');
	const before = await most.inputValue();
	await most.fill('17');
	await page.getByLabel('Step 1 of 2: title').fill('Typed');
	await button('Remove token …test').click();
	await page.locator('.aio-toast', { hasText: 'Token removed' }).waitFor();
	assert.deepEqual([await most.inputValue(), await page.getByLabel('Step 1 of 2: title').inputValue()], ['17', 'Typed']);
	await page.getByRole('link', { name: 'Users', exact: true }).click();
	await button('Keep editing').click();
	assert.deepEqual([await most.inputValue(), new URL(page.url()).hash], ['17', '#settings']);
	await page.getByRole('link', { name: 'Users', exact: true }).click();
	await button('Leave without saving').click();
	await most.waitFor({ state: 'detached' });
	assert.equal(new URL(page.url()).hash, '#users');
	await page.getByRole('link', { name: 'Settings', exact: true }).click();
	assert.equal(await most.inputValue(), before);
	await page.getByRole('link', { name: 'Consoles', exact: true }).click();
	await most.waitFor({ state: 'detached' });
});

test('settings: several tokens, with a plus button', async () => {
	await page.goto(`${PANEL}#settings`);
	const token = n => page.getByLabel(n === 1 ? 'GitHub token' : `GitHub token ${n}`, { exact: true });
	await token(1).fill('ghp_firstone');
	await button('Add another token').click();
	assert.equal(await token(2).evaluate(node => node === document.activeElement), true);
	assert.equal(await token(1).inputValue(), 'ghp_firstone');
	await token(2).fill('not a token');
	await button('Save settings').click();
	await page.locator('.aio-field', { has: token(2) }).getByText('This does not look like a GitHub token').waitFor();
	assert.equal(await token(1).inputValue(), 'ghp_firstone');
	await token(2).fill('ghp_secondone2');
	await button('Add another token').click(); // An empty one does no harm.
	await button('Save settings').click();
	await toast('Saved');
	const saved = page.locator('.aio-token');
	assert.deepEqual(await saved.locator('.aio-row-name').allInnerTexts(), ['Token …tone', 'Token …one2']);
	assert.equal(await token(2).count(), 0, 'one empty field again');
	assert.equal(await token(1).inputValue(), '');
	await button('Remove token …tone').click();
	await toast('Token removed');
	assert.deepEqual(await saved.locator('.aio-row-name').allInnerTexts(), ['Token …one2']);
	await button('Remove token …one2').click();
	await page.getByText('No token is saved').waitFor();
	assert.equal(await saved.count(), 0);
});

test('settings: the token is saved but never shown', async () => {
	await page.goto(`${PANEL}#settings`);
	const view = page.locator('#aio-admin');
	await view.getByLabel('GitHub token', { exact: true }).fill('ghp_verysecret');
	await view.getByLabel('Largest file').fill('300');
	await button('Save settings').click();
	await toast('Saved');
	await page.reload();
	await view.getByText('Token …cret').waitFor();
	assert.equal(await view.getByLabel('GitHub token', { exact: true }).inputValue(), '');
	assert.equal(await view.getByLabel('Largest file').inputValue(), '300');
	assert.equal((await page.content()).includes('ghp_verysecret'), false);
	await button('Save settings').click();
	await toast('Saved');
	await view.getByText('Token …cret').waitFor();
	await button('Remove token …cret').click();
	await view.getByText('No token is saved').waitFor();
	assert.equal(await view.getByLabel('Download page').locator('option:checked').innerText(), 'Downloads');
});

test('settings: one zip a minute, and the traffic of this server', async () => {
	await page.goto(`${PANEL}#settings`);
	const view = page.locator('#aio-admin');
	await view.getByLabel('Seconds between two zips of one visitor').fill('60');
	await button('Save settings').click();
	await toast('Saved');

	const visitor = await browser.newContext({ acceptDownloads: true });
	await fakeShop(visitor);
	const seen = await visitor.newPage();
	seen.setDefaultTimeout(8000);
	await seen.goto(`${SITE}/downloads/?aio=wii`);
	await seen.getByRole('button', { name: 'Standard Wii setup' }).click();
	await seen.getByLabel('Your PC').selectOption('windows');
	const go = seen.getByRole('button', { name: 'Download ZIP' });
	await seen.getByRole('button', { name: 'Standard Wii setup' }).click();
	await Promise.all([seen.waitForEvent('download'), go.click()]);
	await seen.getByText('is ready').waitFor();
	await go.click();
	await seen.locator('.aio-status', { hasText: 'You are rate limited' }).waitFor();
	await seen.getByText(/You can try again in \d+ seconds/).waitFor();
	await visitor.close();

	await page.reload();
	const line = view.locator('tr', { hasText: 'Windows Tool' });
	await line.waitFor();
	assert.match(await line.innerText(), /Windows Tool\s+\d+ KB\s/);
	await view.getByLabel('Seconds between two zips of one visitor').fill('0');
	await button('Save settings').click();
	await toast('Saved');
});

test('the panel is always dark, with no switch', async () => {
	await page.evaluate(() => localStorage.setItem('aio-look', 'light')); // From an earlier version.
	await page.reload();
	await page.locator('.nav-tab').first().waitFor();
	assert.match(await page.locator('#wpwrap').evaluate(node => getComputedStyle(node).backgroundColor), /^rgb\(11, 9, 32\)$/);
	assert.equal(await page.getByRole('button', { name: /mode$/ }).count(), 0);
});

test('publish right from the side panel', async () => {
	await openWii();
	await button('Edit System Writer').click();
	await label('Name').fill('System Writer, new');
	await button('Publish', top()).click();
	await top().getByText(/^Changed: .*System Writer, new/).waitFor();
	await button('Keep as draft', top()).click();
	await page.locator('.aio-unpublished').getByText('Visitors do not see the changes yet').waitFor();
	assert.equal(await visitorSees(/^System Writer, new/), 0);

	await button('Edit System Writer, new').click();
	await label('Name').fill('');
	await button('Publish', top()).click();
	await top().locator('[data-field=name][aria-invalid=true]').waitFor(); // Nothing is published if it cannot be saved.
	await label('Name').fill('System Writer, newest');
	await button('Publish', top()).click();
	await button('Publish now', top()).click();
	await toast('Published');
	assert.equal(await visitorSees(/^System Writer, newest/), 1);
	assert.equal(await page.locator('.aio-unpublished').count(), 0);

	await button('Edit System Writer, newest').click();
	await button('Publish', top()).click();
	await top().getByText('Visitors already see everything as it is here.').waitFor();
	await button('Close', top()).click();
	assert.equal(await page.locator('.aio-unpublished').count(), 0);
});

test('texts of the page can be changed, and go back to the built-in ones', async () => {
	const visitor = async check => {
		const context = await browser.newContext();
		await fakeShop(context);
		const view = await context.newPage();
		await view.goto(`${SITE}/downloads/?aio=wii`);
		await view.locator('.aio-item').first().waitFor();
		await check(view);
		await context.close();
	};
	await tab('Settings');
	const group = page.locator('.aio-texts', { hasText: 'Bar with the buttons' });
	await group.locator('summary').click();
	const field = name => group.locator(`[data-field="texts.${name}"]`);
	assert.equal(await field('zip').inputValue(), 'Download ZIP');
	await field('zip').fill('Get my <zip>');
	await field('selected').fill('You took {count}');
	await field('nothing').fill('Nothing yet');
	await button('Save settings').click();
	await toast('Saved');
	await visitor(async view => {
		await view.getByRole('button', { name: 'Get my' }).waitFor();
		await view.getByText('Nothing yet').waitFor();
	});
	await page.reload();
	await group.locator('summary').click();
	await field('zip').fill('');
	await field('nothing').fill('');
	await button('Save settings').click();
	await toast('Saved');
	assert.equal(await field('zip').inputValue(), 'Download ZIP');
	await visitor(async view => { await view.getByRole('button', { name: 'Download ZIP' }).waitFor(); });
});

test('publish says what is hidden, shown again, or gone for visitors', async () => {
	await openWii();
	const visible = page.getByRole('checkbox', { name: 'Gone Tool is visible for visitors' });
	const wasVisible = await visible.isChecked();
	await visible.click();
	await toast('Saved');
	await button('Publish').click();
	await top().getByText(`${wasVisible ? 'Hidden' : 'Shown again'}: Gone Tool`).waitFor();
	await button('Keep as draft', top()).click();
	await visible.click();
	await toast('Visitors already see it like this');
	assert.equal(await page.locator('.aio-unpublished').count(), 0);

	await button('Edit console').click();
	await label('Visible for visitors').uncheck();
	await button('Publish', top()).click();
	await top().getByText('disappears for visitors right away').waitFor();
	await button('Keep as draft', top()).click();
	await button('Discard changes').click();
	await button('Discard', top()).click();
	await page.locator('.aio-unpublished').waitFor({ state: 'detached' });
});

test('a text that is too long: its group opens, and it is marked', async () => {
	await page.goto(`${PANEL}#settings`);
	const group = page.locator('.aio-texts', { hasText: 'Bar with the buttons' });
	await group.locator('summary').click();
	const field = group.locator('[data-field="texts.zip"]');
	await field.fill('x'.repeat(501));
	await group.locator('summary').click();
	await button('Save settings').click();
	await group.getByText('Use at most 500 characters.').waitFor();
	assert.equal(await field.evaluate(node => node === document.activeElement), true);
	await field.fill('Get &quot;it&quot;');
	await button('Save settings').click();
	await toast('Saved');
	await page.goto(`${SITE}/downloads/?aio=wii`);
	await button('Get &quot;it&quot;').waitFor();
	await page.goto(`${PANEL}#settings`);
	await group.locator('summary').click();
	await field.fill('');
	await button('Save settings').click();
	await toast('Saved');
});
