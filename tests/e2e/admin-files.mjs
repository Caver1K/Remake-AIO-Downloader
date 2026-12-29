import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, SITE, fakeShop, logIn, readDownload, watchErrors, zipOf } from './lib/helpers.mjs';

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
	await logIn(page, 'eddie');
	await page.goto(`${PANEL}#console/wii`);
	await button('Add download').waitFor();
});
afterEach(async () => {
	await context.close();
	assert.deepEqual(errors, []);
});

const button = (name, where = page) => where.getByRole('button', { name, exact: true });
const top = () => page.getByRole('dialog').last();
const label = name => top().getByLabel(name, { exact: true });
const saved = () => page.locator('.aio-toast', { hasText: 'Saved' }).waitFor();
/** The explorer: a row on the left (download) or right (zip), and what the zip has now. */
const inDownload = path => top().getByRole('group', { name: 'In the download' }).locator(`[data-path="${path}"]`);
const inZip = path => top().getByRole('tree', { name: 'In the zip' }).locator(`[data-path="${path}"]`);
/** Waits until the zip has exactly these files and folders. */
const zipHas = async wanted => {
	const rows = () => top().getByRole('tree', { name: 'In the zip' }).locator('.aio-node:not(.aio-empty)').evaluateAll(list => list.map(node => node.dataset.path));
	const end = Date.now() + 4000;
	while (Date.now() < end && (await rows()).join() !== wanted.join()) {
		await page.waitForTimeout(50);
	}
	assert.deepEqual(await rows(), wanted);
};
const explore = () => button('Choose files and folders', top()).click();
const use = () => button('Use this', top()).click();
const byHand = () => top().locator('summary', { hasText: 'File rules by hand' }).click();
const serve = files => { shop.zip = async route => route.fulfill({ body: await zipOf(files), headers: CORS }); };

test('add an app from the shop', async () => {
	await button('Add from homebrew store').click();
	await top().getByText('Shop loader').waitFor();
	assert.equal(await top().locator('.aio-app').count(), 4);
	assert.equal(await top().locator('.aio-app', { hasText: 'Shop only-new' }).getByText('Not listed for Wii').count(), 1);
	assert.equal(await top().locator('.aio-app', { hasText: 'Shop loader' }).getByText('Already in the list').count(), 1);
	await label('Category').selectOption('utilities');
	assert.equal(await top().locator('.aio-app').count(), 2);
	await label('Category').selectOption('');
	await label('Search').fill('BOTH');
	assert.equal(await top().locator('.aio-app').count(), 1);
	await top().getByRole('button', { name: /Shop both/ }).click();

	assert.equal(await label('Name').inputValue(), 'Shop both');
	assert.equal(await label('Description').inputValue(), 'Short text of both');
	assert.equal(await label('App').inputValue(), 'both');
	await button('Save as draft', top()).click();
	await saved();
	await page.reload();
	await button('Edit Shop both').waitFor();
});

test('the shop cannot be reached', async () => {
	shop.list = route => route.abort();
	await button('Add from homebrew store').click();
	await top().getByRole('alert').waitFor();
});

test('choose files, and get exactly those in the test zip', async () => {
	serve({ 'apps/both/boot.dol': 'x', 'apps/both/icon.png': 'x', 'gcmm_1.5.2/src/x.c': 'x', 'gcmm_1.5.2/Makefile': 'x', 'extra/data.bin': 'x', LICENSE: 'x' });
	await button('Edit Shop both').click();
	await explore();
	await label('Keep gcmm_1.5.2/').uncheck();
	await label('Keep LICENSE').uncheck();
	assert.equal(await label('Keep gcmm_1.5.2/src/x.c').isChecked(), false);
	await label('Keep gcmm_1.5.2/src/x.c').check();
	assert.equal(await label('Keep gcmm_1.5.2/').evaluate(node => node.indeterminate), true);
	await label('Keep gcmm_1.5.2/src/x.c').uncheck();
	await inZip('extra/').dragTo(inZip('apps/both/'));
	await inZip('apps/both/extra/data.bin').waitFor();
	await button('Rename', top()).click();
	await label('New name').fill('da/ta');
	await button('Rename', top()).click();
	await label('New name').fill('data');
	await button('Rename', top()).click();
	await zipHas(['apps/', 'apps/both/', 'apps/both/data/', 'apps/both/data/data.bin', 'apps/both/boot.dol', 'apps/both/icon.png']);
	await use();
	await top().getByText('✓ 3 of 6 files, in: apps/').waitFor();
	await button('Save as draft', top()).click();
	await saved();

	await page.reload();
	await button('Edit Shop both').click();
	await byHand();
	assert.equal(await label('Files and folders, one per line').inputValue(), 'gcmm_*/\nLICENSE');
	await explore();
	assert.equal(await label('Keep gcmm_1.5.2/').isChecked(), false);
	await inZip('apps/both/data/data.bin').waitFor();

	await page.goto(`${SITE}/downloads/?aio_test=wii`);
	await page.getByRole('checkbox', { name: /^Shop both/ }).check();
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.deepEqual((await readDownload(download)).files, ['apps/both/boot.dol', 'apps/both/data/data.bin', 'apps/both/icon.png']);
});

test('the next version has another folder name: everything still goes to the same places', async () => {
	serve({ 'Tool-1.0/boot.dol': 'x', 'Tool-1.0/readme.txt': 'x', 'Tool-1.0/themes/a.png': 'x' });
	await button('Edit Shop both').click();
	await byHand();
	await label('Files and folders, one per line').fill('');
	await explore();
	await inZip('Tool-1.0/').click();
	await button('Rename', top()).click();
	await label('New name').fill('tool');
	await button('Rename', top()).click();
	await inZip('tool/boot.dol').waitFor();
	await button('New folder', top()).click();
	await label('Name').fill('sub');
	await button('Create', top()).click();
	await inZip('tool/sub/').waitFor();
	await inZip('tool/themes/').dragTo(inZip('tool/sub/'));
	await label('Keep Tool-1.0/readme.txt').uncheck();
	await use();
	await button('Save as draft', top()).click();
	await saved();

	serve({ 'Tool-2.5/boot.dol': 'new', 'Tool-2.5/readme.txt': 'x', 'Tool-2.5/themes/b.png': 'x' });
	await page.goto(`${SITE}/downloads/?aio_test=wii`);
	await page.getByRole('checkbox', { name: /^Shop both/ }).check();
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.deepEqual((await readDownload(download)).files, ['tool/boot.dol', 'tool/sub/themes/b.png']);
});

test('the explorer without a mouse, undo and start again', async () => {
	serve({ 'a/one.txt': 'x', 'a/two.txt': 'x', 'b.txt': 'x' });
	await button('Edit USB Loader (draft)').click();
	await explore();
	await inZip('b.txt').click();
	await page.keyboard.press('Home');
	await page.keyboard.press('ArrowRight');
	assert.equal(await inZip('a/one.txt').getAttribute('aria-selected'), 'true');
	await page.keyboard.press('Enter');
	await label('Folder').selectOption({ label: 'Main folder' });
	await label('New folder in it').fill('c');
	await button('Move', top()).click();
	await zipHas(['a/', 'a/two.txt', 'c/', 'c/one.txt', 'b.txt']);
	await page.keyboard.press('Delete');
	assert.equal(await label('Keep a/one.txt').isChecked(), false);
	await button('Undo', top()).click();
	assert.equal(await label('Keep a/one.txt').isChecked(), true);
	await inZip('a/').click();
	await button('Remove folder, keep contents', top()).click();
	await zipHas(['c/', 'c/one.txt', 'b.txt', 'two.txt']);
	await inZip('b.txt').click();
	await page.keyboard.press('F2');
	await label('New name').fill('two.txt');
	await page.keyboard.press('Enter');
	await top().getByText('there would be two things called two.txt').waitFor();
	await button('Start again', top()).click();
	await zipHas(['a/', 'a/one.txt', 'a/two.txt', 'b.txt']);
	await inDownload('a/two.txt').dragTo(top().getByRole('tree'), { targetPosition: { x: 200, y: 280 } });
	await zipHas(['a/', 'a/one.txt', 'b.txt', 'two.txt']);
	await page.keyboard.press('Escape');
	await top().getByText('Close without saving?').waitFor();
	await button('Close without saving', top()).click();
	await top().getByRole('heading', { name: 'Edit USB Loader (draft)' }).waitFor();
});

test('a rule that matches nothing any more', async () => {
	serve({ 'apps/both/boot.dol': 'x', 'renamed/x.c': 'x' });
	await button('Edit Shop both').click();
	await byHand();
	await label('Files and folders, one per line').fill('gone/');
	await explore();
	await top().getByText(/(will be removed|nothing to leave out): .*gone\//).waitFor();
});

test('an archive with one outer folder', async () => {
	serve({ 'Custom IOS/248.wad': 'x', 'Custom IOS/249.wad': 'x' });
	await button('Edit USB Loader (draft)').click();
	await label('Folder in the zip').fill('/wad');
	await explore();
	await inZip('wad/Custom IOS/248.wad').waitFor();
	await inZip('wad/Custom IOS/').click();
	await button('Remove folder, keep contents', top()).click();
	await zipHas(['wad/', 'wad/248.wad', 'wad/249.wad']);
	await use();
	assert.equal(await label('Folder in the zip').inputValue(), 'wad');
	await button('Save as draft', top()).click();
	await saved();
	await button('Edit USB Loader (draft)').click();
	await byHand();
	assert.equal(await label('Skip the outer folder').isChecked(), true);
});

test('nothing kept is refused, a single file can be placed too', async () => {
	serve({ 'a.txt': 'x' });
	await button('Edit System Writer').click();
	await explore();
	await label('Keep a.txt').uncheck();
	await use();
	await top().getByText('Keep at least one file').waitFor();
	await button('Cancel', top()).click();
	await button('Close without saving').click();
	shop.zip = route => route.fulfill({ body: 'just bytes', headers: CORS });
	await explore();
	await top().getByText('not an archive').waitFor();
	await button('Close', top()).click();
	await label('Unpack archives').uncheck();
	await explore();
	await inZip('writer.zip').dragTo(inZip('wad/'));
	await button('Rename', top()).click();
	await label('New name').fill('mine.wad');
	await button('Rename', top()).click();
	await inZip('wad/mine.wad').waitFor();
	await use();
	assert.deepEqual([await label('Folder in the zip').inputValue(), await label('File name').inputValue()], ['wad', 'mine.wad']);
});

test('Google Drive wants the link of a single file', async () => {
	await button('Add download').click();
	await label('Where it comes from').selectOption({ label: 'Google Drive' });
	await label('Share link').fill('https://drive.google.com/drive/folders/1AbC_def-234567890123456789');
	await top().getByText('Use the link of a single file').waitFor();
	await label('Share link').fill('https://drive.google.com/file/d/1AbC_def-234567890123456789/view');
	assert.equal(await top().getByText('Use the link of a single file').isVisible(), false);
});

test('a link is tested by itself, and offers the proxy if it is needed', async () => {
	await button('Add download').click();
	await label('Name').fill('Linked');
	await label('Address').fill('https://testhost/missing');
	await top().getByText('error 404').waitFor();
	await label('Address').fill('https://testhost/file.bin');
	await top().getByText('✗ Visitors cannot get this file yet, because its host refuses other websites.').waitFor();
	await button('Save as draft', top()).click();
	await page.getByText('The test of this download failed: Visitors cannot get').waitFor();
	await button('Keep editing', top()).click();
	await button('Switch the CORS proxy on', top()).click();
	await top().getByText('It works: file.bin, 100 KB').waitFor();
	assert.equal(await label('Send it through this site (CORS proxy)').isChecked(), true);
	await explore();
	await inZip('file.bin').dragTo(inZip('apps/'));
	await inZip('apps/file.bin').waitFor();
	await use();
	assert.equal(await label('Folder in the zip').inputValue(), 'apps');
});

test('a link to one version on GitHub: says so, and changes to the newest release', async () => {
	await button('Add download').click();
	await label('Name').fill('Frozen');
	await label('Address').fill('https://github.com/mq1/Tool/releases/download/v1.5.3/Tool-v1.5.3-x64.exe');
	await top().getByText('This link always stays at version v1.5.3').waitFor();
	await button('Always use the newest release', top()).click();
	assert.deepEqual([await label('Repository').inputValue(), await label('File').inputValue()], ['mq1/Tool', 'Tool-v*-x64.exe']);
});

test('choose a file of a GitHub release', async () => {
	await context.route('**/aio/v1/admin/github**', route => {
		const query = new URL(route.request().url()).searchParams;
		return route.fulfill({ json: { version: 'v6.3.0', assets: [`Tool-v6.3.0-windows.zip`, `Tool-v6.3.0-linux.zip`].map(name => ({ name, size: 2048, url: 'https://x' })), asked: query.get('repo') } });
	});
	await button('Add download').click();
	await label('Where it comes from').selectOption({ label: 'GitHub, newest release' });
	await label('Repository').fill('https://github.com/some/tool/releases');
	await button('Choose file', top()).click();
	await top().getByRole('button', { name: /windows\.zip/ }).click();
	assert.equal(await label('File').inputValue(), 'Tool-v*-windows.zip');
});

test('a download needs at least one model', async () => {
	const second = await browser.newContext();
	const boss = await second.newPage();
	await logIn(boss, 'boss');
	await boss.goto(`${PANEL}#console/two`);
	await boss.getByRole('button', { name: 'Edit Only for new' }).click();
	const form = boss.getByRole('dialog');
	assert.equal(await form.getByLabel('Old one').isChecked(), false);
	await form.getByLabel('New one').uncheck();
	await form.getByRole('button', { name: 'Save as draft', exact: true }).click();
	await form.getByText('Tick at least one model').waitFor();
	await second.close();
});

test('only the newest input is tested, and only when it is complete', async () => {
	const asked = [];
	await page.route('**/admin/try*', async route => {
		const { source } = route.request().postDataJSON();
		asked.push(source.url);
		if (source.url.endsWith('/slow')) {
			await new Promise(done => setTimeout(done, 2500));
		}
		return route.fulfill({ json: { ok: true, filename: source.url.split('/').at(-1), size: 2048, cors: true } }).catch(() => {});
	});
	await button('Add download').click();
	await label('Address').fill('ftp://nothing');
	await top().getByText('Use a full address that starts with https://').waitFor();
	await label('Address').fill('https://drive.google.com/file/d/1/view');
	await top().getByText('This is a Google Drive link').waitFor();
	await label('Address').fill('github.com/a/b/releases');
	await top().getByText('This is a page on GitHub').waitFor();
	assert.deepEqual(asked, []);
	await label('Address').pressSequentially('x');
	await label('Address').fill('https://a.example/slow');
	await top().getByText('Testing...').waitFor();
	await label('Address').fill('https://a.example/fast');
	await top().getByText('It works: fast').waitFor();
	await page.waitForTimeout(2500);
	assert.equal(await top().getByText('It works: slow').count(), 0);
	assert.deepEqual(asked, ['https://a.example/slow', 'https://a.example/fast']);
});

test('add an app from the Homebrew App Store, and it comes straight from there', async () => {
	// The server would ask the real store.
	await page.route('**/admin/try*', route => route.fulfill({ json: { ok: true, filename: `${route.request().postDataJSON().source.slug}.zip`, size: 3072, cors: true } }));
	await context.clearCookies();
	await logIn(page, 'boss');
	await page.goto(`${PANEL}#console/two`);
	await button('Add from homebrew store').click();
	assert.equal(await label('Store').inputValue(), 'osc', 'the one that fits most consoles without a known name');
	await label('Store').selectOption('wiiu');
	await top().getByText('Saver for wiiu').waitFor();
	await top().getByText('Large: 683.6 MB').waitFor();
	await label('Store').selectOption('switch');
	await top().getByRole('button', { name: /Saver for switch/ }).click();
	assert.equal(await label('Name').inputValue(), 'Saver for switch');
	assert.equal(await label('App').inputValue(), 'saver');
	assert.equal(await label('Console of the store').inputValue(), 'switch');
	await top().getByText('It works: saver.zip').waitFor();
	await button('Save as draft', top()).click();
	await saved();

	const own = [];
	page.on('request', request => { if (/aio\/v1\/(file|resolve)/.test(decodeURIComponent(request.url()))) own.push(request.url()); });
	await page.goto(`${SITE}/downloads/?aio_test=two`);
	await page.getByRole('checkbox', { name: /^Saver for switch/ }).check();
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	assert.deepEqual((await readDownload(download)).files, ['switch/apps/saver/saver.bin']);
	assert.deepEqual(own, []);
});

test('a preset has its own zip: name, folder, and files to choose', async () => {
	serve({ 'apps/writer/boot.dol': 'x', 'apps/writer/manual.txt': 'x', LICENSE: 'x' });
	await button('Add preset').click();
	await label('Name').fill('Mine');
	await label('Description').fill('For testing');
	await explore();
	await top().getByText('Tick at least one download first.').waitFor();
	await button('Close', top()).click();
	await label('System Writer').check();
	await label('Name of the zip').fill('Mine-Pack');
	await label('Put everything in this folder').fill('Pack');
	await explore();
	await label('Keep apps/writer/manual.txt').uncheck();
	await label('Keep apps/writer/boot.dol').check();
	await inZip('Pack/apps/writer/').click();
	await button('Rename', top()).click();
	await label('New name').fill('first');
	await button('Rename', top()).click();
	await use();
	await button('Save as draft', top()).click();
	await saved();

	await page.goto(`${SITE}/downloads/?aio_test=wii`);
	const preset = page.getByRole('button', { name: /^Mine/ });
	await preset.getByText('For testing').waitFor();
	await preset.click();
	const [download] = await Promise.all([page.waitForEvent('download'), button('Download ZIP').click()]);
	const { name, files } = await readDownload(download);
	assert.match(name, /^Mine-Pack-/);
	assert.deepEqual(files, ['Pack/apps/first/boot.dol']);
});

test('a link that failed its test is not saved by accident', async () => {
	await button('Add download').click();
	await label('Name').fill('Dead link');
	await label('Address').fill('https://testhost/missing');
	await top().getByText('✗ The host answered with error 404.').waitFor();
	await button('Save as draft', top()).click();
	await top().getByText('The test of this download failed').waitFor();
	await button('Keep editing', top()).click();
	await top().getByText('Not saved. The host answered').waitFor();
	await button('Save as draft', top()).click();
	await button('Save anyway', top()).click();
	await saved();
	await button('Edit Dead link').waitFor();
});

test('all stores for every console, the fitting one first, and sections right there', async () => {
	await button('Add from homebrew store').click();
	assert.deepEqual(await label('Store').locator('option').allInnerTexts(), ['Open Shop Channel (Wii, vWii)', 'Homebrew App Store (Wii U)', 'Homebrew App Store (Switch)']);
	assert.equal(await label('Store').inputValue(), 'osc');
	await button('Close', top()).click();
	await button('Add section').click();
	await label('Name').fill('Games');
	await page.keyboard.press('Enter');
	await saved();
	await page.getByRole('heading', { name: 'Games' }).waitFor();
});

test('several files at once, and "apps" into the main folder', async () => {
	serve({ 'Release/SD/apps/x/boot.dol': 'x', 'Release/SD/wad/a.wad': 'x', 'Release/SD/wad/b.wad': 'x', 'Release/SD/wad/c.wad': 'x', 'Release/readme.txt': 'x' });
	await button('Edit USB Loader (draft)').click();
	await explore();
	await button('Start again', top()).click(); // Other tests left rules here.
	await button('Put apps and wad in the main folder', top()).click();
	await zipHas(['apps/', 'apps/x/', 'apps/x/boot.dol', 'Release/', 'Release/readme.txt', 'wad/', 'wad/a.wad', 'wad/b.wad', 'wad/c.wad']);
	assert.equal(await top().locator('.aio-shortcut').isVisible(), false);

	await inZip('wad/a.wad').click();
	await inZip('wad/c.wad').click({ modifiers: ['Shift'] });
	const chosen = () => top().getByRole('tree', { name: 'In the zip' }).locator('[aria-selected=true]').count();
	assert.equal(await chosen(), 3);
	await inZip('wad/a.wad').click();
	await page.keyboard.press('Shift+ArrowDown');
	assert.equal(await chosen(), 2);
	await inZip('wad/a.wad').dragTo(top().locator('.aio-main'));
	await zipHas(['apps/', 'apps/x/', 'apps/x/boot.dol', 'Release/', 'Release/readme.txt', 'wad/', 'wad/c.wad', 'a.wad', 'b.wad']);
	await button('Cancel', top()).click();
	await button('Use this and close', top()).click();
	await top().getByText(/Not saved yet/).waitFor();
	await label('Folder in the zip').fill('x');
	assert.equal(await top().getByText(/Not saved yet/).count(), 0, 'the result was about other places');
	await button('Cancel', top()).click();
	await button('Close without saving', top()).click();
});

test('a single file keeps the name from its host until it gets another one', async () => {
	shop.zip = route => route.fulfill({ body: 'just bytes', headers: CORS });
	await button('Edit System Writer').click();
	await label('Unpack archives').uncheck();
	await label('File name').fill('mine.wad');
	await explore();
	await inZip('mine.wad').click();
	await button('Rename', top()).click();
	await label('New name').fill('writer.zip');
	await button('Rename', top()).click();
	await use();
	assert.equal(await label('File name').inputValue(), '', 'so later versions keep their own names');
});

test('a page is a file too', async () => {
	await button('Add download').click();
	await label('Name').fill('Manual');
	await label('Address').fill('https://testhost/manual.html');
	await button('Switch the CORS proxy on', top()).click();
	await top().getByText('It works: manual.html').waitFor();
	await label('Unpack archives').check();
	await explore();
	await inZip('manual.html').waitFor();
});

test('the newest version is packed differently: visitors are warned, and the list says so', async () => {
	serve({ 'Tool-1.0/boot.dol': 'x', 'readme.txt': 'x', 'more/x': 'x' });
	await button('Edit USB Loader (draft)').click();
	await explore();
	await button('Start again', top()).click();
	await inZip('Tool-1.0/').click();
	await button('Rename', top()).click();
	await label('New name').fill('tool');
	await button('Rename', top()).click();
	await use();
	await button('Save as draft', top()).click();
	await saved();
	await button('Publish').click();
	await button('Publish now', top()).click();
	await page.locator('.aio-toast', { hasText: 'Published' }).waitFor();

	serve({ 'Other/boot.dol': 'new', 'readme.txt': 'x', 'more/x': 'x' });
	const visitor = await browser.newContext({ acceptDownloads: true });
	const theirs = await fakeShop(visitor);
	theirs.zip = shop.zip;
	const view = await visitor.newPage();
	await view.goto(`${SITE}/downloads/?aio=wii&preset=small`);
	await Promise.all([view.waitForEvent('download'), view.waitForResponse(/\/repacked/), button('Download ZIP', view).click()]);
	await view.getByText(/^.*There (was|were) .*warning/).waitFor();
	assert.match(await view.locator('.aio-log').textContent(), /its newest version is packed differently/);
	await visitor.close();

	await page.reload();
	await page.locator('.aio-row', { hasText: 'USB Loader (draft)' }).getByText('Its newest version is packed differently').waitFor();
	await page.goto(PANEL);
	await page.getByText('1 download packed differently now').waitFor();
});
