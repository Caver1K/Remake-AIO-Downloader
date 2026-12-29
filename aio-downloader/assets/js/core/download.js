/** Gets one file, always the newest version. */
import { detectType } from '#aio/archive';
import { md5 } from '#aio/md5';
import { markFrom } from '#aio/sizes';
import { directTarget, keyFor, renewed, sourceKey } from '#aio/sources';

/** Seconds. The site may need a few minutes for a large file from a slow host, and its link is valid for 10. */
const LONGEST_WAIT = 480;
const LONGEST_PAUSE = 15;
const RETRY = 5;
const SECOND_TRY = 2;
const IDLE = 60;
/** What web servers and Cloudflare answer when the site takes too long. */
const GATEWAY_TIMEOUTS = [502, 504, 522, 524];
/** Files that are never plain text. The same as in class-aio-fetch.php. */
const PROGRAMS = /\.(exe|msi|dll|dmg|appimage|deb|rpm|jar|apk|wad|dol|elf|rpx|wuhb|cia|3dsx|nds|nro)$/i;

export class DownloadError extends Error {
	constructor(message, cause) {
		super(message, { cause });
		this.name = 'DownloadError';
	}
}

/** The source that fits what the visitor chose, if there is one. */
export function sourceFor(item, choice) {
	return item.sources[keyFor(item, choice)] ?? null;
}

/** @param {number} seconds */
export function formatAge(seconds) {
	const [amount, unit] = seconds < 3600 ? [Math.floor(seconds / 60), 'minute'] : [Math.floor(seconds / 3600), 'hour'];
	return amount ? `${amount} ${unit}${amount === 1 ? '' : 's'} ago` : 'less than a minute ago';
}

export function formatSize(bytes) {
	if (bytes < 1024) {
		return `${bytes} bytes`;
	}
	return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * @param {object} deps resolve and fetch, wait(seconds), idleSeconds, current for apps of another list,
 *   markOf for the newest checksum or date, and stored for keeping files in this browser
 * @param {object} options
 * @param {AbortSignal} options.signal
 * @param {(step: {received?: number, size?: number, waiting?: boolean}) => void} options.onProgress
 * @param {(task: () => Promise) => Promise} options.viaSite runs one after the other what goes through this site
 * @returns {Promise<{bytes: Uint8Array, info: object}>}
 */
export async function fetchItem(deps, slug, item, choice, onLog, { signal, onProgress = () => {}, viaSite = task => task() } = {}) {
	let source = sourceFor(item, choice);
	if (source && deps.current) {
		source = await stoppable(deps.current(source), signal);
	}
	const started = performance.now();
	let waited = 0;
	let tries = 0;

	const waitForSite = async (reason, seconds = RETRY) => {
		if (waited >= LONGEST_WAIT) {
			throw new DownloadError('This site is busy with other downloads. Please try again in a few minutes');
		}
		onLog({ level: 'info', text: `${item.name}: ${reason}, trying again in ${seconds} seconds` });
		onProgress({ waiting: true });
		waited += seconds;
		await stoppable(deps.wait(seconds), signal);
	};
	/** @param {?number} age seconds since this site knew that the file is the newest, if its host does not answer now */
	const warn = age => {
		if (Number.isFinite(age)) {
			onLog({ level: 'warning', text: `${item.name}: its host could not say whether there is a newer version. This one was still the newest ${formatAge(age)}` });
		}
	};
	const done = (bytes, info, how) => {
		const seconds = ((performance.now() - started) / 1000).toFixed(1);
		onLog({ level: 'info', text: [item.name, info.version, how, formatSize(bytes.length), `${seconds} s`].filter(Boolean).join(' | ') });
		return { bytes, info };
	};

	// What this browser has from an earlier zip, and whether that is still the newest file.
	const place = source && sourceKey(source);
	const own = await deps.stored?.get(place) ?? null;
	const useOwn = async target => done(await own.bytes(),
		{ ...target, version: own.info.version, filename: item.filename || own.info.filename }, `${target.address} (kept in this browser, still the newest)`);

	const target = (source && directTarget(source)) ?? await stoppable(deps.resolve({ console: slug, item: item.id, system: keyFor(item, choice) ?? 'any' }), signal);
	if (target.unsure) {
		warn(target.cachedAge);
	}
	let mark = '';
	const isStore = source?.type === 'hbas';
	if (!target.proxied && deps.markOf && (deps.stored || isStore)) {
		mark = await stoppable(deps.markOf(source), signal);
		if (mark && own?.info.mark === mark) {
			return useOwn(target);
		}
	}

	for (;;) {
		if (target.proxied && target.hash && own?.info.mark === target.hash) {
			return useOwn(target);
		}
		let response, bytes, checked;
		try {
			const address = target.proxied && own ? `${target.downloadUrl}&have=${encodeURIComponent(own.info.mark)}` : target.downloadUrl;
			// With "no-cache", the browser asks the host first whether its copy is still the newest.
			// If the mark says that it is another one, that is not needed. Some hosts say "not changed" for an older file too.
			const cache = !target.proxied && source?.url && !mark ? 'no-cache' : 'no-store';
			const get = (from = address) => load(deps, from, cache, signal, onProgress);
			({ response, bytes, checked } = await (target.proxied ? viaSite(() => get()) : isStore ? fromStore(get, address, mark, signal) : get()));
		} catch (error) {
			signal?.throwIfAborted();
			if (error instanceof SilenceError) {
				if (!target.proxied) {
					throw new DownloadError(`The host has sent nothing for ${error.seconds} seconds`, error);
				}
				// The site gets the whole file first, and goes on with that.
				waited += Math.round(error.seconds);
				await waitForSite('this site is still getting the file');
				continue;
			}
			if (target.proxied) {
				throw new DownloadError('The connection was lost', error);
			}
			if (++tries === 1) { // It may have been a short problem of the connection.
				await stoppable(deps.wait(SECOND_TRY), signal);
				continue;
			}
			// Browsers do not say why.
			throw new DownloadError('The host could not be reached, or it refuses downloads for other websites. An ad blocker can be the reason too', error);
		}

		if (target.proxied && response.headers.has('X-AIO-Unsure')) {
			warn(Number(response.headers.get('X-AIO-Unsure')));
		}
		if (target.proxied && own && response.status === 204) {
			return useOwn(target);
		}
		const why = response.ok ? null : reason(bytes);
		if (target.proxied && response.status === 503) {
			await waitForSite('this site is busy', Math.min(Number(response.headers.get('Retry-After')) || RETRY, LONGEST_PAUSE));
			continue;
		}
		if (target.proxied && !why && GATEWAY_TIMEOUTS.includes(response.status)) {
			await waitForSite('this site is still getting the file');
			continue;
		}
		if (!response.ok) {
			if (!why && !target.proxied && response.status >= 500) {
				throw new DownloadError(`The website this file comes from is not working right now (error ${response.status}). Try again in a few minutes, or leave it out`);
			}
			throw new DownloadError(why ?? `The ${target.proxied ? 'site' : 'host'} answered with error ${response.status}`);
		}

		const hostName = target.filename || announcedName(response);
		const filename = item.filename || hostName || item.name;
		checkContent(bytes, response, filename, source?.unpack);

		// The shop's list also says the size. If that does not fit, its server sent another version.
		const isOther = !target.proxied && source.type === 'osc' && mark && !mark.endsWith(` ${bytes.length}`);
		if (isOther) {
			onLog({ level: 'warning', text: `${item.name}: the app list and its file server have different versions right now, so this may not be the newest. Try again later` });
		}
		if (checked === null) {
			onLog({ level: 'warning', text: `${item.name}: the main server of the Homebrew App Store does not answer right now, so this may not be the newest version. Try again later` });
		}
		if (deps.stored) {
			const now = target.proxied ? response.headers.get('X-AIO-Hash') : isStore ? checked && mark : source.type === 'osc' ? mark : markFrom(response);
			if (now && !isOther) {
				await deps.stored.put(place, bytes, { mark: now, filename: hostName || item.name, version: target.version });
			}
		}
		return done(bytes, { ...target, filename }, `${target.address}${fromWhere(target)} | status ${response.status}`);
	}
}

/**
 * Servers near the visitor have copies of the Homebrew App Store, but do not say whether those are the newest. Its app list
 * has the checksum of the newest file. Only if a copy does not fit, the main server is asked, because it is often too slow.
 * @param {string} hash from the list, "" without one
 * @returns {Promise<{response: Response, bytes: Uint8Array, checked: ?boolean}>} checked: does it fit the list? null: nobody knows whether it is the newest
 */
async function fromStore(get, address, hash, signal) {
	const fits = ({ bytes }) => md5(bytes) === hash;
	const copy = hash ? await get(address) : null;
	if (copy && (!copy.response.ok || fits(copy))) {
		return { ...copy, checked: true };
	}
	const main = await get(renewed(address)).catch(() => null);
	signal?.throwIfAborted();
	if (main?.response.ok) {
		return { ...main, checked: fits(main) };
	}
	return { ...(copy ?? await get(address)), checked: null };
}

class SilenceError extends Error {
	constructor(seconds) {
		super('no data');
		this.seconds = seconds;
	}
}

/** Fails as soon as the visitor stops. */
function aborted(signal) {
	return new Promise((_, fail) => {
		signal?.addEventListener('abort', () => fail(signal.reason), { once: true });
	});
}

/** Waits for something that cannot be stopped itself. */
export function stoppable(promise, signal) {
	return signal?.aborted ? Promise.reject(signal.reason) : Promise.race([promise, aborted(signal)]);
}

/** Gets one address, says how much has arrived, and gives up if nothing comes any more. */
async function load(deps, url, cache, signal, onProgress) {
	signal?.throwIfAborted();
	const stopper = new AbortController();
	const stop = () => stopper.abort(signal.reason);
	signal?.addEventListener('abort', stop, { once: true });
	const seconds = deps.idleSeconds ?? IDLE;
	let timer;
	const alive = () => {
		clearTimeout(timer);
		timer = setTimeout(() => stopper.abort(new SilenceError(seconds)), seconds * 1000);
	};
	const stopped = aborted(stopper.signal);
	stopped.catch(() => {}); // Nobody listens any more once everything has arrived.

	try {
		alive();
		const response = await Promise.race([deps.fetch(url, { cache, signal: stopper.signal }), stopped]);
		const size = Number(response.headers.get('Content-Length')) || 0;
		const parts = [];
		let received = 0;
		const reader = response.body?.getReader();
		while (reader) {
			alive();
			const { done, value } = await Promise.race([reader.read(), stopped]);
			if (done) {
				break;
			}
			parts.push(value);
			received += value.length;
			onProgress({ received, size: size >= received ? size : 0 });
		}
		const bytes = new Uint8Array(received);
		let at = 0;
		for (const part of parts) {
			bytes.set(part, at);
			at += part.length;
		}
		return { response, bytes };
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener('abort', stop);
	}
}

/** Hosts often send an explanation instead of the file, with status 200. */
function checkContent(bytes, response, filename, unpack) {
	if (!bytes.length) {
		throw new DownloadError('The host sent an empty file');
	}
	const type = detectType(bytes);
	const start = bytes.subarray(0, 2048);
	// Some hosts call programs text/html as well. Those have zero bytes, texts do not.
	const saysPage = /^text\/html/i.test(response.headers.get('Content-Type') ?? '') && !start.includes(0);
	if ((type === 'html' || saysPage) && !/\.html?$/i.test(filename)) {
		throw new DownloadError('The host sent a web page instead of the file. The link may be wrong, or the file was downloaded too often');
	}
	if (type === 'file' && unpack && /\.(zip|7z|rar|tar\.gz|tgz)$/i.test(filename)) {
		throw new DownloadError('The host sent something that is not an archive. The link may be wrong, or the file was downloaded too often');
	}
	if (PROGRAMS.test(filename) && !start.some(byte => byte < 9 || (byte > 13 && byte < 32))) {
		throw new DownloadError('The host sent a text instead of the file. The link may be wrong, or the file was downloaded too often');
	}
}

function fromWhere({ proxied, cachedAge }) {
	if (!proxied) {
		return '';
	}
	return Number.isFinite(cachedAge) ? ` (stored on this site, checked ${formatAge(cachedAge)})` : ' (through this site)';
}

/** The host's own name for the file, which our proxy passes on. */
function announcedName(response) {
	const [, name] = response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i) ?? [];
	return name ? decodeURIComponent(name) : '';
}

/** The reason our own proxy gives, as readable text. */
function reason(bytes) {
	try {
		return JSON.parse(new TextDecoder().decode(bytes)).message || null;
	} catch {
		return null;
	}
}
