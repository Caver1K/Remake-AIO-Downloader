import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, SITE, fakeShop, logIn, readDownload, watchErrors } from './lib/helpers.mjs';

const PANEL = `${SITE}/wp-admin/admin.php?page=aio-downloader`;
let browser, context, page, errors;

before(async () => { browser = await chromium.launch(); });
after(() => browser.close());
beforeEach(async () => {
	context = await browser.newContext({ viewport: { width: 1300, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
	await fakeShop(context);
	page = await context.newPage();
	page.setDefaultTimeout(8000);
	errors = [];
	watchErrors(page, errors);
});
afterEach(async () => {
	await context.close();
	assert.deepEqual(errors, []);
});

const button = (name, where = page) => where.getByRole('button', { name, exact: true });
const panel = () => page.getByRole('dialog').first();
/** The box at the top of settings that belong together. */
const enabled = group => panel().getByRole('group', { name: group, exact: true }).getByLabel('Enabled', { exact: true });
const row = name => page.locator('.aio-row').filter({ has: page.getByText(name, { exact: true }) });
const names = () => page.locator('.aio-row .aio-row-name').allInnerTexts();
const saved = () => page.locator('.aio-toast', { hasText: 'Saved' }).waitFor();
const openWii = async () => {
	await page.goto(`${PANEL}#console/wii`);
	await row('System Writer').waitFor();
};

test('an editor lands in the panel and sees nothing else', async () => {
	await logIn(page, 'eddie');
	assert.equal(page.url(), PANEL);
	await page.getByRole('link', { name: 'Wii', exact: true }).waitFor();
	assert.equal(await page.getByText('Two Models').count(), 0);
	for (const name of ['Users', 'Settings']) {
		assert.equal(await page.getByRole('link', { name, exact: true }).count(), 0, name);
	}
	assert.equal(await button('Add console').count(), 0);
	assert.deepEqual(await page.locator('#adminmenu > li:not(#collapse-menu)').allInnerTexts(), ['AIO Downloader']);
	for (const other of ['index.php', 'profile.php', 'upload.php', 'edit.php']) {
		await page.goto(`${SITE}/wp-admin/${other}`);
		assert.equal(page.url(), PANEL, other);
	}
	await page.goto(`${PANEL}#console/two`);
	await page.getByRole('alert').waitFor();
});

test('the WordPress admin keeps the normal admin area', async () => {
	await logIn(page, 'admin', 'test-admin-password');
	assert.match(page.url(), /wp-admin\/$/);
	await page.getByRole('link', { name: 'AIO Downloader' }).first().click();
	await page.locator('.nav-tab', { hasText: 'Users' }).waitFor();
	await page.locator('#adminmenu').getByText('Appearance').first().waitFor();
});

test('add a console, a section, a download and a preset', async () => {
	await logIn(page, 'boss');
	await button('Add console').click();
	await panel().getByLabel('Name', { exact: true }).fill('Wii U');
	assert.equal(await panel().getByLabel('Address name').inputValue(), 'wii-u');
	await button('Add', panel()).click();
	await page.getByRole('heading', { name: 'Wii U' }).waitFor();

	await button('Edit console').click();
	await button('Add section', panel()).click();
	await panel().getByLabel('Section 2', { exact: true }).fill('Homebrew');
	await button('Add model', panel()).click();
	await panel().getByLabel('Model 1', { exact: true }).fill('Wii U');
	await button('Save as draft', panel()).click();
	await saved();

	await button('Add download').click();
	await panel().getByLabel('Name', { exact: true }).fill('My Tool');
	await panel().getByLabel('Section', { exact: true }).selectOption({ label: 'Homebrew' });
	await panel().getByLabel('Where it comes from').selectOption({ label: 'Direct link' });
	await panel().getByLabel('Address', { exact: true }).fill('http://example.com/a.zip');
	await button('Save as draft', panel()).click();
	await panel().getByText('Use a full address that starts with https://').waitFor();
	assert.equal(await panel().getByLabel('Address', { exact: true }).getAttribute('aria-invalid'), 'true');
	await panel().getByLabel('Address', { exact: true }).fill('https://example.com/a.zip');
	await panel().getByLabel('Folder in the zip').fill('/apps/');
	await button('Save as draft', panel()).click();
	await saved();
	await panel().waitFor({ state: 'detached' });

	await button('Add preset').click();
	await panel().getByLabel('Name', { exact: true }).fill('All of it');
	await panel().getByLabel('My Tool').check();
	await button('Save as draft', panel()).click();
	await saved();

	await page.reload();
	await row('My Tool').getByRole('button', { name: 'Edit My Tool' }).click();
	assert.equal(await panel().getByLabel('Address', { exact: true }).inputValue(), 'https://example.com/a.zip');
	assert.equal(await panel().getByLabel('Folder in the zip').inputValue(), 'apps');
	assert.equal(await panel().getByLabel('Section', { exact: true }).inputValue(), 'homebrew');
	await button('Cancel', panel()).click();
	await panel().waitFor({ state: 'detached' });
	await button('Copy link').click();
	await button('Copied').waitFor();
	assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${SITE}/downloads/?aio=wii-u&preset=all-of-it`);
});

test('only the fields of the chosen source are shown', async () => {
	await logIn(page, 'eddie');
	await openWii();
	await button('Add download').click();
	const shows = {
		'Open Shop Channel (Wii, vWii)': 'App', 'GitHub, newest release': 'Repository', 'Google Drive': 'Share link', 'Direct link': 'Address',
	};
	for (const [source, field] of Object.entries(shows)) {
		await panel().getByLabel('Where it comes from').selectOption({ label: source });
		for (const label of Object.values(shows)) {
			assert.equal(await panel().getByLabel(label, { exact: true }).count(), label === field ? 1 : 0, `${source}: ${label}`);
		}
	}
	await panel().getByLabel('Where it comes from').selectOption({ label: 'Google Drive' });
	await panel().getByLabel('Share link').fill('https://drive.google.com/file/d/1AbC_def-234567890123456789/view?usp=sharing');
	await panel().getByLabel('Which file').selectOption({ label: 'Different files for Windows, Linux and Mac' });
	await panel().getByLabel('Available for Linux').check();
	assert.equal(await panel().getByLabel('Where it comes from').count(), 2);
	assert.equal(await panel().getByLabel('Share link').first().inputValue(), 'https://drive.google.com/file/d/1AbC_def-234567890123456789/view');
});

test('change the order with buttons and with the mouse, switch off, delete', async () => {
	await logIn(page, 'eddie');
	await openWii();
	assert.deepEqual(await names(), ['USB Loader (draft)', 'System Writer', 'Gone Tool', 'Windows Tool']);
	await button('Move System Writer up').click();
	await saved();
	assert.deepEqual(await names(), ['System Writer', 'USB Loader (draft)', 'Gone Tool', 'Windows Tool']);
	await row('System Writer').locator('.aio-handle').dragTo(row('Gone Tool'));
	await page.waitForFunction(() => document.querySelector('.aio-row-name').textContent.startsWith('USB'));
	assert.deepEqual(await names(), ['USB Loader (draft)', 'Gone Tool', 'System Writer', 'Windows Tool']);

	await row('Gone Tool').getByRole('checkbox').uncheck();
	await saved();
	await row('Gone Tool').getByRole('button', { name: 'Edit Gone Tool' }).click();
	await button('Delete', panel()).click();
	await page.getByRole('dialog').last().getByRole('button', { name: 'Delete', exact: true }).click();
	await row('Gone Tool').waitFor({ state: 'detached' });

	await page.reload();
	await row('System Writer').waitFor();
	assert.deepEqual(await names(), ['USB Loader (draft)', 'System Writer', 'Windows Tool']);
});

test('sections: order, and none is deleted with downloads in it', async () => {
	await logIn(page, 'eddie');
	await page.goto(`${PANEL}#console/wii`);
	await button('Edit console').click();
	await button('Remove PC tools', panel()).click();
	await panel().getByText('Move or delete its downloads first').waitFor();
	await button('Move PC tools up', panel()).click();
	await button('Save as draft', panel()).click();
	await saved();
	assert.equal((await names())[0], 'Windows Tool');
	await button('Edit console').click();
	await button('Move PC tools down', panel()).click();
	await button('Save as draft', panel()).click();
	await saved();
});

test('sections: move them right in the list, with buttons and with the mouse', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const heads = () => page.locator('.aio-group-head h3').allInnerTexts();
	const group = name => page.locator('.aio-group').filter({ has: page.getByRole('heading', { name, exact: true }) });
	const order = async expected => {
		await page.waitForFunction(first => document.querySelector('.aio-group-head h3').textContent === first, expected[0]);
		assert.deepEqual(await heads(), expected);
	};
	const [first, second] = await heads();
	const inside = await names();
	assert.equal((await heads()).length, 2);
	assert.equal(await button(`Move section ${first} up`).isDisabled() && await button(`Move section ${second} down`).isDisabled(), true);

	await button(`Move section ${second} up`).click();
	await order([second, first]);
	assert.equal((await names())[0], 'Windows Tool', 'its downloads come along');
	await saved();
	await page.waitForFunction(label => document.activeElement.getAttribute('aria-label') === label, `Move section ${second} down`); // "up" is off now.
	await button(`Move section ${second} down`).click();
	await order([first, second]);

	await group(first).locator('.aio-group-head .aio-handle').dragTo(group(second).locator('.aio-row').first());
	await order([second, first]);
	await group(first).locator('.aio-group-head .aio-handle').dragTo(group(second).locator('.aio-group-head h3'));
	await order([first, second]);
	assert.deepEqual(await names(), inside, 'no download was moved');
	await page.reload();
	await row('System Writer').waitFor();
	assert.deepEqual([await heads(), await names()], [[first, second], inside]);
});

test('two downloads on one card, and apart again', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const share = () => panel().getByLabel('Show on one card with');
	const before = await names();
	await button('Edit Windows Tool').click();
	assert.equal(await share().count(), 0, 'nothing else is in its section');
	await button('Cancel', panel()).click();
	await button('Edit System Writer').click();
	assert.deepEqual(await share().locator('option').allInnerTexts(), ['A card of its own', 'USB Loader (draft)']);
	await share().selectOption({ label: 'USB Loader (draft)' });
	await button('Save as draft', panel()).click();
	await page.locator('.aio-toast', { hasText: 'The preset "Standard Wii setup" now also has System Writer, because of their card' }).waitFor();
	await button('Edit USB Loader (draft)').click();
	await panel().getByText('Also on this card: System Writer').waitFor();
	await button('Cancel', panel()).click();
	assert.match(await page.locator('.aio-preset-row', { hasText: 'Only the loader' }).innerText(), /1 download/, 'counted like visitors see it');
	assert.equal(await page.locator('.aio-row.aio-row-part').getAttribute('data-id'), 'writer');
	assert.equal(await button('Move System Writer up').isDisabled(), true, 'the first part stays the first');

	await button('Add preset').click();
	await panel().getByLabel('USB Loader (draft) + System Writer').waitFor();
	await button('Cancel', panel()).click();
	await page.goto(`${SITE}/downloads/?aio_test=wii`);
	await page.locator('.aio-page .aio-part').nth(1).getByText('System Writer').waitFor();
	assert.equal(await page.locator('.aio-page .aio-part').count(), 2);

	await openWii();
	await button('Edit System Writer').click();
	await share().selectOption({ label: 'A card of its own' });
	await panel().getByLabel('Section').selectOption({ label: 'PC tools' });
	await panel().getByLabel('Section').selectOption({ label: 'Essentials' });
	assert.equal(await share().inputValue(), '', 'what was chosen last');
	await button('Save as draft', panel()).click();
	await page.locator('.aio-toast', { hasText: 'The preset "Only the loader" still has System Writer' }).waitFor();
	for (const preset of ['Standard Wii setup', 'Only the loader']) { // As it was, for the other tests.
		await button(`Edit ${preset}`).click();
		await panel().getByLabel('System Writer', { exact: true }).uncheck();
		await button('Save as draft', panel()).click();
		await panel().waitFor({ state: 'detached' });
	}
	assert.equal(await page.locator('.aio-row-part').count(), 0);
	assert.deepEqual(await names(), before);
});

test('a card moves as a whole, and a download can be dragged away from it', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const parts = () => page.locator('.aio-row-part').evaluateAll(list => list.map(node => node.dataset.id));
	const inside = name => page.locator('.aio-group').filter({ has: page.getByRole('heading', { name, exact: true }) }).locator('.aio-row').evaluateAll(list => list.map(node => node.dataset.id));
	const until = async (look, expected) => {
		for (let i = 0; i < 40 && JSON.stringify(await look()) !== JSON.stringify(expected); i++) {
			await page.waitForTimeout(100);
		}
		assert.deepEqual(await look(), expected);
	};
	const before = [await inside('Essentials'), await inside('PC tools')];
	await button('Edit System Writer').click();
	await button('Duplicate', panel()).click();
	await button('Save as draft', panel()).click();
	await row('System Writer (copy)').waitFor();
	for (const name of ['System Writer', 'System Writer (copy)']) {
		await button(`Edit ${name}`).click();
		await panel().getByLabel('Show on one card with').selectOption({ label: 'USB Loader (draft)' });
		await button('Save as draft', panel()).click();
		await panel().waitFor({ state: 'detached' });
	}
	const [one, two] = await parts();
	const copy = [one, two].find(id => id !== 'writer');
	const rest = before[0].filter(id => !['loader', 'writer'].includes(id));
	await page.locator(`[data-id=${one}]`).getByRole('button', { name: /^Move .* down$/ }).click();
	await until(parts, [two, one]);

	/** Where the line is while a download is held over another one. */
	const lineAt = async (from, to) => {
		await page.locator(`[data-id=${from}]`).scrollIntoViewIfNeeded();
		const [start, end] = [await page.locator(`[data-id=${from}] .aio-handle`).boundingBox(), await page.locator(`[data-id=${to}]`).boundingBox()];
		await page.mouse.move(start.x + 4, start.y + 8);
		await page.mouse.down();
		await page.mouse.move(end.x + 200, end.y + 5, { steps: 5 });
		await page.mouse.move(end.x + 203, end.y + 6);
		const lines = await page.locator('.aio-drop-above, .aio-drop-below').evaluateAll(list => list.map(node => `${node.classList.contains('aio-drop-above') ? 'above' : 'below'} ${node.dataset.id}`));
		await page.keyboard.press('Escape');
		await page.mouse.up();
		return lines;
	};
	if (rest.length) {
		assert.deepEqual(await lineAt(rest[0], one), ['above loader'], 'next to the whole card');
	}
	assert.deepEqual(await lineAt(one, 'loader'), ['below loader'], 'the first part stays the first');
	assert.deepEqual(await lineAt('loader', two), [], 'a card on itself');
	await openWii();

	await row('USB Loader (draft)').locator('.aio-handle').dragTo(row('Windows Tool'));
	await until(() => inside('Essentials'), rest);
	assert.deepEqual(await parts(), [two, one], 'the whole card came along');
	await page.locator('[data-id=writer] .aio-handle').dragTo(row('Windows Tool'));
	await until(parts, [copy]);

	await button('Edit USB Loader (draft)').click();
	await panel().getByLabel('Section').selectOption({ label: 'Essentials' });
	await button('Save as draft', panel()).click();
	await until(() => inside('Essentials'), [...rest, 'loader', copy]);
	assert.deepEqual(await parts(), [copy]);

	await button('Edit System Writer (copy)').click();
	await panel().getByLabel('Section').selectOption({ label: 'PC tools' });
	assert.equal(await panel().getByLabel('Show on one card with').inputValue(), '');
	await panel().getByLabel('Section').selectOption({ label: 'Essentials' });
	assert.equal(await panel().getByLabel('Show on one card with').inputValue(), 'loader', 'the old section brings it back');
	await button('Delete', panel()).click();
	await page.locator('.aio-question').getByRole('button', { name: 'Delete' }).click();
	await until(() => inside('Essentials'), [...rest, 'loader']);

	// As it was, for the other tests.
	if (rest.length) {
		await page.locator('[data-id=loader] .aio-handle').dragTo(page.locator(`[data-id=${rest[0]}]`));
		await until(() => inside('Essentials'), ['loader', ...rest]);
	}
	await page.locator('[data-id=writer] .aio-handle').dragTo(page.locator('[data-id=loader]'), { targetPosition: { x: 300, y: 35 } });
	await until(() => inside('Essentials'), before[0]);
	assert.deepEqual(await inside('PC tools'), before[1]);
});

test('unsaved changes are not lost by accident', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const edit = row('System Writer').getByRole('button', { name: 'Edit System Writer' });
	await edit.click();
	await button('Cancel', panel()).click();
	await panel().waitFor({ state: 'detached' });

	await edit.click();
	await panel().getByLabel('Name', { exact: true }).fill('Changed');
	await page.keyboard.press('Escape');
	await button('Keep editing').click();
	assert.equal(await panel().getByLabel('Name', { exact: true }).inputValue(), 'Changed');
	await button('Cancel', panel()).click();
	await button('Close without saving').click();
	await panel().waitFor({ state: 'detached' });
	assert.equal(await row('Changed').count(), 0);
});

test('a save after someone else changed the console is refused', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const second = await browser.newContext();
	const other = await second.newPage();
	await logIn(other, 'boss');
	await other.goto(`${PANEL}#console/wii`);
	await other.getByRole('button', { name: 'Move Windows Tool up' }).waitFor();
	await other.locator('.aio-row').filter({ hasText: 'Windows Tool' }).getByRole('checkbox').uncheck();
	await other.locator('.aio-toast', { hasText: 'Saved' }).waitFor();
	await second.close();

	await row('System Writer').getByRole('button', { name: 'Edit System Writer' }).click();
	await panel().getByLabel('Description').fill('My long text');
	await button('Save as draft', panel()).click();
	await panel().getByText('boss changed this console in the meantime').waitFor();
	assert.equal(await panel().getByLabel('Description').inputValue(), 'My long text');
});

test('duplicate a download and a preset', async () => {
	await logIn(page, 'eddie');
	await openWii();
	await button('Edit System Writer').click();
	await panel().getByLabel('Description', { exact: true }).fill('Changed first');
	await button('Duplicate', panel()).click();
	assert.equal(await panel().getByLabel('Name', { exact: true }).inputValue(), 'System Writer (copy)');
	assert.equal(await panel().getByLabel('Description', { exact: true }).inputValue(), 'Changed first');
	await button('Save as draft', panel()).click();
	await saved();
	await panel().waitFor({ state: 'detached' });
	assert.equal((await names()).filter(name => name.startsWith('System Writer')).length, 2);
	await button('Edit System Writer').click();
	assert.notEqual(await panel().getByLabel('Description', { exact: true }).inputValue(), 'Changed first', 'the original stays as it was');
	await button('Cancel', panel()).click();

	await button('Edit Only the loader').click();
	await button('Duplicate', panel()).click();
	assert.equal(await panel().getByLabel('Name of the zip').inputValue(), 'Small');
	await button('Save as draft', panel()).click();
	await button('Edit Only the loader (copy)').waitFor();
});

test('the tutorial: every title, text and step can be changed', async () => {
	await logIn(page, 'eddie');
	await openWii();
	await button('Edit tutorial').click();
	const step = name => panel().getByRole('group', { name });
	const text = name => step(name).getByLabel('Text', { exact: true });
	assert.match(await text('Presets').inputValue(), /Not sure what you need/);
	await text('Presets').fill('Click the first one.');
	await step('Presets').getByLabel('Title').fill('One click');
	await step('Your PC').getByLabel('Show this step').uncheck();
	await text('And then').fill('Watch this:');
	const link = panel().getByLabel('Link to the guide');
	await link.fill('http://unsafe.example');
	await panel().getByLabel('Timestamps').fill('0:00 Start\nno time');
	await button('Save as draft', panel()).click();
	await panel().getByText('This one is different: "no time"').waitFor();
	await panel().getByLabel('Timestamps').fill('0:00 Start\n\n1:05 The end');
	await button('Save as draft', panel()).click();
	await panel().getByText('https://').first().waitFor();
	assert.equal(await link.getAttribute('aria-invalid'), 'true');
	await link.fill('https://www.youtube.com/watch?v=abc');
	await button('Save as draft', panel()).click();
	await saved();
	await page.goto(`${SITE}/downloads/?aio_test=wii`);
	await button("I'm lost").click();
	const tour = page.getByRole('dialog');
	const titles = [];
	for (;;) {
		titles.push(await tour.getByRole('heading').innerText());
		if (titles.at(-1) === 'One click') {
			await tour.getByText('Click the first one.').waitFor();
		}
		const next = tour.getByRole('button', { name: /Next|Finish/ });
		if (await next.innerText() === 'Finish') {
			break;
		}
		await next.click();
	}
	assert.deepEqual(titles, ['What is this page?', 'One click', 'Downloads', 'Download ZIP', 'Extract the zip', 'And then?']);
	await tour.getByText('Watch this:').waitFor();
	assert.deepEqual(await tour.getByRole('link').evaluateAll(list => list.map(({ textContent, href }) => [textContent, href])), [
		['My guide', 'https://www.youtube.com/watch?v=abc'],
		['Start', 'https://www.youtube.com/watch?v=abc&t=0s'],
		['The end', 'https://www.youtube.com/watch?v=abc&t=65s'],
	]);
});

test('"What now?": own texts, own steps, order, and back to the built-in ones', async () => {
	await logIn(page, 'eddie');
	await openWii();
	await button('Edit "What now?"').click();
	const step = name => panel().getByRole('group', { name });
	assert.match(await step('1. Extract the zip').getByLabel('Text', { exact: true }).inputValue(), /\{folder\}/);
	await panel().locator('[data-field="help.next.title"]').fill('Nearly done');
	await step(/Follow the guide/).getByLabel('Show this step').uncheck();
	await button('Add a step', panel()).click();
	const own = step(/Your own step/);
	await own.getByLabel('Text', { exact: true }).fill('Open {zip}, see https://help.example/sd.');
	await button('Save as draft', panel()).click();
	await panel().getByText('Write a title for this step.').waitFor();
	await own.getByLabel('Title').fill('Read <3 this');
	for (let i = 0; i < 5; i++) {
		await own.getByRole('button', { name: /up$/ }).click();
	}
	await step('1. Your own step').waitFor();
	await button('Save as draft', panel()).click();
	await saved();

	const next = async () => {
		await page.goto(`${SITE}/downloads/?aio_test=wii`);
		await page.getByRole('button', { name: /^Only the loader/ }).first().click();
		await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
		const card = page.locator('.aio-next');
		await card.waitFor();
		return [await card.getByRole('heading').innerText(), await card.locator('li strong').allInnerTexts(), card];
	};
	const [title, steps, card] = await next();
	assert.deepEqual([title, steps], ['Nearly done', ['Read <3 this.', 'Extract the zip.', 'Eject the SD card.']]);
	assert.match(await card.innerText(), /Open Small-[\d-]+, see https:\/\/help\.example\/sd\./);
	assert.equal(await card.getByRole('link').getAttribute('href'), 'https://help.example/sd');

	await openWii();
	await button('Edit "What now?"').click();
	await panel().locator('[data-field="help.next.title"]').fill('');
	await step('1. Your own step').getByRole('button', { name: /^Remove/ }).click();
	await step(/Follow the guide/).getByLabel('Show this step').check();
	await button('Save as draft', panel()).click();
	await saved();
	const [usual, usualSteps] = await next();
	assert.deepEqual([usual, usualSteps], ['What now?', ['Extract the zip.', 'Eject the SD card.', 'Follow the guide.']]);
});

test('visitors browse the shop only if the console allows it', async () => {
	await logIn(page, 'eddie');
	await page.goto(`${SITE}/downloads/?aio_test=wii`);
	await button('Browse Open Shop Channel').waitFor();
	await openWii();
	await button('Edit console').click();
	await enabled('Homebrew store API').uncheck();
	assert.equal(await panel().getByLabel('Text on the button').isVisible(), false);
	await button('Save as draft', panel()).click();
	await saved();
	await page.goto(`${SITE}/downloads/?aio_test=wii`);
	await page.locator('.aio-page .aio-item').first().waitFor();
	assert.equal(await button('Browse Open Shop Channel').count(), 0);
});

test('the button for all apps: own text and own list, which is tried first', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const app = { slug: 'mine', name: 'My app', version: '7', description: { short: 'Mine' }, assets: { archive: { url: 'https://list.example/mine.zip', size: 5 } } };
	let answer = { body: '<html>', contentType: 'text/html' };
	await page.route('https://list.example/**', route => route.fulfill({ ...answer, headers: { 'Access-Control-Allow-Origin': '*' } }));
	await button('Edit console').click();
	await enabled('Homebrew store API').check();
	await panel().getByLabel('Text on the button').fill('All my apps');
	await panel().getByLabel('Address of the API').fill('http://list.example/api');
	await button('Save as draft', panel()).click();
	await panel().getByText('Use a full address that starts with https://').waitFor();
	await panel().getByLabel('Address of the API').fill('https://list.example/api');
	await button('Save as draft', panel()).click();
	await page.getByText(/has no app list in the format/).first().waitFor();
	await button('Keep editing').click();
	answer = { json: [app, { slug: 'broken' }] };
	await button('Save as draft', panel()).click();
	await saved();
	await page.goto(`${SITE}/downloads/?aio_test=wii`);
	await button('All my apps').click();
	await page.getByRole('dialog', { name: 'All my apps' }).getByText('1 app').waitFor();
	await page.getByRole('checkbox', { name: /My app/ }).check();
	await button('Done').click();
	await page.getByRole('group', { name: 'Added by you' }).getByText('7', { exact: true }).waitFor();
});

test('a store that refuses other websites goes through this site', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const store = [];
	page.on('request', request => new URL(request.url()).hostname === 'testhost' && !/icon/.test(request.url()) && store.push(request.url()));
	const proxy = () => panel().getByLabel('Send it through this site (CORS proxy)');
	await button('Edit console').click();
	await enabled('Homebrew store API').check();
	await panel().getByLabel('Text on the button').fill('');
	await panel().getByLabel('Address of the API').fill('');
	assert.equal(await proxy().isDisabled(), true, 'the Open Shop Channel does not need it');
	await panel().getByLabel('Address of the API').fill('https://testhost/store');
	await button('Save as draft', panel()).click();
	await page.getByRole('dialog').getByText(/Tick "Send it through this site \(CORS proxy\)"/).waitFor();
	await button('Keep editing').click();
	await proxy().check();
	store.length = 0;
	await button('Save as draft', panel()).click();
	await saved();
	await button('Edit console').click();
	assert.equal(await proxy().isChecked(), true);

	await page.goto(`${SITE}/downloads/?aio_test=wii`);
	await button('Browse all apps').click();
	await page.getByRole('checkbox', { name: /App mine/ }).check();
	await button('Done').click();
	await page.getByRole('group', { name: 'Added by you' }).getByText('7', { exact: true }).waitFor();
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.deepEqual((await readDownload(download)).files, ['apps/mine/boot.dol']);
	assert.match(await page.locator('.aio-log').textContent(), /App mine \| https:\/\/testhost\/store-app\.zip \(through this site\)/);
	assert.deepEqual(store, [], 'the browser never asks the store itself');
});

test('a store whose files refuse other websites, but not its list: the panel says so', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const app = { slug: 'mine', name: 'My app', assets: { archive: { url: 'https://files.example/mine.zip', size: 5 } } };
	await page.route('https://list.example/**', route => route.fulfill({ json: [app], headers: { 'Access-Control-Allow-Origin': '*' } }));
	await page.route('https://files.example/**', route => route.fulfill({ body: 'x', headers: { 'Access-Control-Allow-Origin': 'https://another.example' } }));
	await button('Edit console').click();
	await enabled('Homebrew store API').check();
	await panel().getByLabel('Address of the API').fill('https://list.example/api');
	await panel().getByLabel('Send it through this site (CORS proxy)').uncheck();
	await button('Save as draft', panel()).click();
	await page.getByRole('dialog').getByText(/its files refuse other websites \(CORS\)/).waitFor();
	await button('Keep editing').click();
});

test('a section has a dropdown: switched on, with a file for each choice, and visitors choose', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const edit = async () => { await button('Edit section Essentials').click(); };
	await edit();
	assert.equal(await panel().getByLabel('Text in front of it').isVisible(), false, 'off at first');
	await enabled('Dropdown').check();
	await panel().getByLabel('Text in front of it').fill('Your region');
	await button('Save as draft', panel()).click();
	await panel().getByText('Add at least two choices').waitFor();
	for (const [i, name] of ['Europe', 'USA'].entries()) {
		await button('Add choice', panel()).click();
		await panel().getByLabel(`Choice ${i + 1}`, { exact: true }).fill(name);
	}
	await button('Save as draft', panel()).click();
	await saved();
	await page.getByText('Dropdown "Your region": Europe, USA').waitFor();

	// One download with a file for each choice, one with a file for one of them.
	const files = async (name, choices) => {
		await button(`Edit ${name}`).click();
		await panel().getByLabel('Which file').selectOption({ label: 'Different files per choice of "Your region"' });
		for (const [choice, path] of Object.entries(choices)) {
			const part = panel().getByRole('group', { name: choice, exact: true });
			await part.getByLabel(`Available for ${choice}`).check();
			await part.getByLabel('Where it comes from').selectOption('url');
			await part.getByLabel('Address').fill(`https://testhost${path}`);
			await part.getByLabel('Send it through this site (CORS proxy)').check();
			await part.getByLabel('Unpack archives').uncheck();
			await part.getByText('It works').waitFor();
		}
		await button('Save as draft', panel()).click();
		await saved();
		await panel().waitFor({ state: 'detached' });
	};
	await files('System Writer', { Europe: '/file.bin', USA: '/named' });
	assert.match(await row('System Writer').innerText(), /Direct link \(Europe, USA\)/);
	await button('Edit USB Loader (draft)').click();
	await panel().getByLabel('Which file').selectOption({ label: 'Different files per choice of "Your region"' });
	const usa = panel().getByRole('group', { name: 'USA', exact: true });
	await usa.getByLabel('Available for USA').check();
	await usa.getByLabel('Where it comes from').selectOption('url');
	await usa.getByLabel('Address').fill('https://testhost/file.bin');
	await usa.getByLabel('Send it through this site (CORS proxy)').check();
	await usa.getByText('It works').waitFor();
	await panel().getByLabel('Available for Europe').uncheck();
	await button('Save as draft', panel()).click();
	await saved();

	await edit();
	await button('Remove Europe', panel()).click();
	await panel().getByText('These downloads have a file for Europe: System Writer. Change those first.').waitFor();
	await button('Cancel', panel()).click();

	// The test page, as visitors see it.
	const visit = async () => { await page.goto(`${SITE}/downloads/?aio_test=wii`); await page.locator('.aio-page .aio-item:not([hidden])').first().waitFor(); };
	const box = name => page.locator(`input[value="${{ 'USB Loader': 'loader', 'System Writer': 'writer' }[name]}"]`);
	await visit();
	const region = page.getByLabel('Your region');
	assert.deepEqual(await region.locator('option').allInnerTexts(), ['Europe', 'USA']);
	const [above, group] = await Promise.all([region, page.getByRole('group', { name: 'Essentials' })].map(node => node.boundingBox()));
	assert.ok(above.y < group.y && group.y - above.y < 80, `right above it: ${JSON.stringify([above, group])}`);
	assert.equal(await box('USB Loader').isVisible(), false, 'no file for Europe');
	assert.equal(await box('System Writer').isVisible(), true);
	await region.selectOption('USA');
	await box('USB Loader').check();
	await region.selectOption('Europe');
	await page.getByText('Not included, because there is no version for Europe: USB Loader (draft)').waitFor();
	await region.selectOption('USA');
	assert.equal(await box('USB Loader').isChecked(), true, 'ticked again');
	await page.reload();
	await box('USB Loader').waitFor();
	assert.equal(await region.locator('option:checked').innerText(), 'USA', 'stays after a reload');
	const wide = page.viewportSize();
	await page.setViewportSize({ width: 375, height: 800 });
	await region.evaluate(node => { node.options[1].text = 'Europe, Australia, New Zealand and everything else that is PAL'; });
	assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.aio *')].filter(node => node.getBoundingClientRect().right > innerWidth).map(node => node.className || node.tagName)), [], 'a long choice fits on a phone');
	await page.setViewportSize(wide);
	const zipped = async () => (await readDownload((await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]))[0])).files;
	await box('USB Loader').uncheck();
	await box('System Writer').check();
	assert.deepEqual(await zipped(), ['named']);
	await region.selectOption('Europe');
	assert.deepEqual(await zipped(), ['file.bin']);

	// Another section does not have these choices. Off hides the downloads, after a question.
	await openWii();
	await button('Edit System Writer').click();
	await panel().getByLabel('Section', { exact: true }).selectOption('PC tools');
	assert.equal(await panel().getByLabel('Which file').locator('option:checked').innerText(), 'The same file for everyone');
	const gone = panel().getByText('This section has no choice for Europe, USA. If you save it like this, everyone gets the file for Europe.');
	await gone.waitFor();
	await panel().getByLabel('Section', { exact: true }).selectOption('Essentials');
	assert.equal(await gone.count(), 0);
	assert.deepEqual([await panel().getByLabel('Available for Europe').isChecked(), await panel().getByLabel('Available for USA').isChecked()], [true, true], 'both files are back');
	assert.match(await panel().getByRole('group', { name: 'USA', exact: true }).getByLabel('Address').inputValue(), /named$/);
	await panel().getByLabel('Section', { exact: true }).selectOption('PC tools');
	await button('Cancel', panel()).click();
	await button('Close without saving').click();
	await edit();
	await enabled('Dropdown').uncheck();
	await button('Save as draft', panel()).click();
	await page.getByText(/visitors do not see them while it is off: USB Loader \(draft\), System Writer/).waitFor();
	await button('Switch off').click();
	await saved();
	await visit();
	assert.equal(await region.count(), 0);
	assert.equal(await box('System Writer').count(), 0, 'like a download that is switched off');

	// Off keeps everything.
	await openWii();
	await edit();
	await enabled('Dropdown').check();
	assert.equal(await panel().getByLabel('Choice 2', { exact: true }).inputValue(), 'USA');
	await button('Cancel', panel()).click();
	await button('Close without saving').click();
});

test('a warning label on a download', async () => {
	await logIn(page, 'boss');
	await page.goto(`${PANEL}#console/two`);
	await page.getByRole('button', { name: /^Edit (?!section|console|tutorial|"What)/ }).first().click();
	const name = await panel().getByLabel('Name', { exact: true }).inputValue();
	await panel().getByLabel('Warning label').fill('Only for normal Wii <3');
	await button('Save as draft', panel()).click();
	await saved();
	await page.goto(`${SITE}/downloads/?aio_test=two`);
	await page.locator('.aio-item', { hasText: name }).locator('.aio-nand').getByText('Only for normal Wii <3', { exact: true }).waitFor();
	assert.equal(await page.locator('.aio-nand:empty').count(), 0);
});

test('the description of a console: under its name, and on its own page', async () => {
	await logIn(page, 'boss');
	await page.goto(`${PANEL}#console/two`);
	await button('Edit console').click();
	await panel().getByLabel('Description').fill('Only for the second one <3');
	await button('Save as draft', panel()).click();
	await saved();
	await button('Publish').click();
	await button('Publish now').click();
	await page.locator('.aio-toast', { hasText: 'Published' }).waitFor();
	await page.goto(`${SITE}/downloads/`);
	await page.getByRole('link', { name: /^Two Models/ }).getByText('Only for the second one <3').waitFor();
	const [text, card] = await Promise.all([page.locator('.aio-console-text .aio-description'), page.locator('.aio-console-text').last()].map(node => node.boundingBox()));
	assert.ok(text.y > card.y + 20, `below the name: ${JSON.stringify([text, card])}`);
	assert.equal(await page.getByRole('link', { name: 'Wii', exact: true }).locator('.aio-description').count(), 0, 'nothing if it is empty');
	await page.getByRole('link', { name: /^Two Models/ }).click();
	await page.getByRole('heading', { name: 'Two Models downloads' }).waitFor();
	await page.getByText('Only for the second one <3').waitFor();
});

test('a hidden console says so in the list', async () => {
	await logIn(page, 'boss');
	const state = () => page.locator('.aio-state').innerText();
	const visible = async on => {
		await page.goto(`${PANEL}#console/two`);
		await button('Edit console').click();
		await panel().getByLabel('Visible for visitors').setChecked(on);
		await button('Save as draft', panel()).click();
		await saved();
		await button('Publish').click();
		await button('Publish now').click();
		await page.locator('.aio-toast', { hasText: 'Published' }).waitFor();
	};
	await visible(false);
	assert.equal(await state(), 'Published, hidden from visitors');
	await page.getByRole('link', { name: '← All consoles' }).click();
	await page.getByRole('row', { name: /Two Models/ }).getByText('Published, hidden from visitors').waitFor();
	await visible(true);
	assert.equal(await state(), 'Published');
});

test('the keyboard stays on the button that was used', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const focused = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'));
	await button('Move USB Loader (draft) down').focus();
	await page.keyboard.press('Enter');
	await saved();
	assert.equal(await focused(), 'Move USB Loader (draft) down');
	await page.locator('.aio-toast').waitFor({ state: 'detached' });
	await button('Move USB Loader (draft) up').focus();
	await page.keyboard.press('Enter');
	await saved();
	assert.equal(await focused(), 'Move USB Loader (draft) down', 'it is the first one, so "up" cannot be used');
	await page.locator('.aio-toast').waitFor({ state: 'detached' });
	await page.getByRole('checkbox', { name: 'USB Loader (draft) is visible for visitors' }).focus();
	await page.keyboard.press('Space');
	await saved();
	assert.equal(await focused(), 'USB Loader (draft) is visible for visitors');
	await page.locator('.aio-toast').waitFor({ state: 'detached' });
	await page.keyboard.press('Space');
	await saved();
	await button('Add download').click();
	assert.equal(await page.evaluate(() => document.activeElement.dataset.field), 'name');
});

test('texts in the list stay readable, also on a phone', async () => {
	await logIn(page, 'eddie');
	for (const width of [390, 1000]) {
		await page.setViewportSize({ width, height: 900 });
		await openWii();
		await page.evaluate(() => { document.querySelector('.aio-row-name').append(' with a very long message that a dead link can have, because hosts say many words'); });
		for (const box of await page.locator('.aio-row-name, .aio-row-source').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width))) {
			assert.ok(box > 90, `${box} pixels at ${width}`);
		}
	}
});

test('the settings lead to all steps of each tutorial', async () => {
	await logIn(page, 'boss');
	await page.goto(`${SITE}/wp-admin/admin.php?page=aio-downloader#settings`);
	await page.getByRole('link', { name: 'Edit tutorial of Wii', exact: true }).click();
	await panel().getByRole('heading', { name: 'Tutorial of Wii' }).waitFor();
	assert.deepEqual(await panel().locator('legend').allInnerTexts(), ['1. What is this page?', '2. Presets', '3. Downloads', '4. Your PC', '5. Download ZIP', '6. Extract the zip', '7. And then?']);
	assert.match(page.url(), /#console\/wii$/);
});

test('the tutorial for choosing a console is in the settings', async () => {
	await logIn(page, 'boss');
	await page.goto(`${SITE}/wp-admin/admin.php?page=aio-downloader#settings`);
	await page.getByLabel('Step 1 of 2: title').fill('Pick one');
	assert.match(await page.getByLabel('Step 2 of 2: text').inputValue(), /Click your console/);
	await button('Save settings').click();
	await saved();
	await page.goto(`${SITE}/downloads/`);
	await button("I'm lost").click();
	assert.equal(await page.getByRole('dialog').getByRole('heading').innerText(), 'Pick one');
	await page.getByText('First choose your console.').waitFor();
	assert.equal(await page.getByRole('dialog').getByText('1 of 2').count(), 1);
});

test('writing to the SD card is switched on per console', async () => {
	await page.addInitScript(() => { window.showDirectoryPicker ??= () => {}; });
	await logIn(page, 'eddie');
	await openWii();
	await button('Edit console').click();
	const field = enabled('Write straight to the SD card');
	assert.equal(await field.isChecked(), false);
	await field.check();
	await button('Save as draft', panel()).click();
	await saved();
	await page.goto(`${SITE}/downloads/?aio_test=wii`);
	await button('Write to SD card').waitFor();
});

test('the question before files are written to an SD card: one text per console', async () => {
	await page.addInitScript(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
	await logIn(page, 'eddie');
	const help = async () => (await page.evaluate(async url => (await fetch(url, { headers: { 'X-WP-Nonce': JSON.parse(document.querySelector('#aio-admin').dataset.config).nonce } })).json(), `${SITE}/?rest_route=/aio/v1/admin/console/wii`)).data.help;
	const ask = async () => {
		await page.goto(`${SITE}/downloads/?aio_test=wii`);
		await page.evaluate(async () => { await (await navigator.storage.getDirectory()).getFileHandle('old.txt', { create: true }); });
		await page.getByRole('checkbox', { name: /^System Writer/ }).check();
		await button('Write to SD card').click();
		const text = await page.getByRole('alert').locator('p').first().innerText();
		await page.getByRole('alert').getByRole('button', { name: 'Stop' }).click();
		return text;
	};
	const edit = async task => {
		await openWii();
		await button('Edit console').click();
		await task(panel().getByLabel('Question when the card is not empty'));
		await button('Save as draft', panel()).click();
		await saved();
	};
	await edit(async field => {
		await enabled('Write straight to the SD card').uncheck();
		assert.equal(await field.isVisible(), false, 'only when it is switched on');
		await enabled('Write straight to the SD card').check();
		assert.equal(await field.inputValue(), 'My own backup text');
		await field.fill('Is this your Wii card? Then go on.');
	});
	const { backup, ...others } = await help();
	assert.equal(backup, 'Is this your Wii card? Then go on.');
	assert.equal(others.guideName, 'My guide', 'the other texts stay');
	assert.equal(await ask(), 'Is this your Wii card? Then go on.', 'nothing else before or after it');

	await edit(field => field.fill(''));
	const usual = await ask();
	assert.match(usual, /^Make a backup before you go on\. Copy everything[\s\S]*The guide shows how\.$/);
	await edit(async field => assert.equal(await field.inputValue(), usual));
	assert.equal((await help()).backup, '', 'the built-in text is not saved as an own one');
	await openWii();
	await button('Edit tutorial').click();
	assert.equal(await panel().getByRole('group', { name: /SD card that is not empty/ }).count(), 0, 'it is no step of the tutorial');
});

/** Next to the side panel, which is at the right. */
const clickBeside = () => page.mouse.click(200, 400);

test('"Close and save" while it is being saved already does not save twice', async () => {
	await logIn(page, 'eddie');
	await openWii();
	let saves = 0;
	await page.route('**/aio/v1/admin/console/wii*', async route => {
		if (route.request().method() !== 'GET') {
			saves++;
			await new Promise(done => setTimeout(done, 1500));
		}
		await route.fallback();
	});
	await button('Edit System Writer').click();
	await panel().getByLabel('Description').fill('Installs WAD files');
	await button('Save as draft').click();
	await clickBeside();
	await button('Close and save').waitFor();
	await page.locator('.aio-panel').waitFor({ state: 'detached' });
	await button('Close and save').click();
	await page.waitForTimeout(300);
	assert.equal(saves, 1);
});

test('the focus: after a side panel back on its button, after dragging nowhere', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const focus = () => page.evaluate(() => document.activeElement.getAttribute('aria-label') ?? document.activeElement.tagName);
	await button('Edit System Writer').click();
	await panel().getByLabel('Description').fill('Changed for the focus');
	await button('Save as draft', panel()).click();
	await saved();
	await panel().waitFor({ state: 'detached' });
	// The browser tells the page a moment after the panel is gone.
	await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'Edit System Writer');
	await button('Edit USB Loader (draft)').click();
	await button('Cancel', panel()).click();
	await panel().waitFor({ state: 'detached' });
	await page.waitForTimeout(100);
	const names = page.locator('.aio-row-name');
	const order = await names.allInnerTexts();
	await row('System Writer').locator('.aio-handle').dragTo(page.locator('.aio-row').filter({ hasNotText: 'System Writer' }).first());
	await page.waitForFunction(old => [...document.querySelectorAll('.aio-row-name')].map(node => node.innerText).join() !== old, order.join());
	await saved();
	assert.equal(await focus(), 'BODY', 'the page does not jump to a button that was used before');
});

test('a click next to the side panel is the same as "Cancel"', async () => {
	await logIn(page, 'eddie');
	await openWii();
	const name = () => panel().getByLabel('Name', { exact: true });
	await button('Edit System Writer').click();
	await clickBeside();
	await name().waitFor({ state: 'detached' });

	await button('Edit System Writer').click();
	const old = await name().inputValue();
	const { x, y, width, height } = await name().boundingBox();
	await page.mouse.move(x + width / 2, y + height / 2); // Selecting text, and letting go next to the panel.
	await page.mouse.down();
	await page.mouse.move(200, 400);
	await page.mouse.up();
	assert.equal(await name().isVisible(), true);

	await name().fill('');
	await clickBeside();
	assert.deepEqual(await page.locator('.aio-question').getByRole('button').allInnerTexts(), ['Close without saving', 'Close and save', 'Keep editing']);
	await button('Keep editing').click();
	assert.equal(await name().inputValue(), '');

	await clickBeside();
	await button('Close and save').click();
	await panel().getByText('Fill in this field.').waitFor(); // It cannot be saved like this, so the panel stays.
	await name().fill(`${old} 2`);
	await clickBeside();
	await button('Close and save').click();
	await saved();
	await button(`Edit ${old} 2`).click();
	await name().fill('Something else');
	await clickBeside();
	await button('Close without saving').click();
	await page.locator('.aio-panel').waitFor({ state: 'detached' });
	await button(`Edit ${old} 2`).waitFor();
});
