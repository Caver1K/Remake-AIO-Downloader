/** Where downloads come from, as far as the browser knows it without asking this site. */

const OPTION = 'option-';
const PCS = ['windows', 'linux', 'mac'];

/** A download has one file ("any"), one for each kind of PC, or one for each choice of the dropdown of its section. */
export const optionKey = id => OPTION + id;
/** The choice a file is for, or null if it is for something else. */
export const optionOf = key => (key.startsWith(OPTION) ? key.slice(OPTION.length) : null);
/** Whether a text is a complete address. Only browsers without URL.canParse (Chrome before 120, Safari before 17) take the other way. */
export function isUrl(text) {
	if (URL.canParse) {
		return URL.canParse(text);
	}
	try {
		return Boolean(new URL(text));
	} catch {
		return false;
	}
}

export const isForPc = item => PCS.some(key => item.sources[key]);

/**
 * Which file of a download fits. Null if none does, or if its dropdown is switched off.
 * @param {string | {system: string, options: Object<string, string>}} choice the file itself, or the visitor's PC and choices (section -> choice)
 */
export function keyFor(item, choice) {
	const keys = typeof choice === 'string' ? [choice] : [choice.system, optionKey(choice.options[item.section] ?? '')];
	return [...keys, 'any'].find(key => item.sources[key]) ?? null;
}

/** Files that always go through this site: their hosts refuse downloads for a page of another website. */
export function needsSite(source) {
	return ['github', 'drive'].includes(source.type) || Boolean(source.proxy);
}

export const storeAddress = store => `https://${store}.cdn.fortheusers.org`;

/** Servers that keep files for a while do so per address, so this one always gets the file from the host itself. */
export const renewed = address => `${address}${address.includes('?') ? '&' : '?'}t=${Date.now()}`;

/** The address of a file that comes straight from its host, or null if only this site can say it. */
export function directTarget(source) {
	const found = (address, filename) => ({ address, downloadUrl: address, filename, version: '', proxied: false });
	if (needsSite(source)) {
		return null;
	}
	if (source.type === 'osc') {
		// The shop's servers keep files for hours, but only per address.
		return found(renewed(source.file ?? `https://hbb1.oscwii.org/api/contents/${source.slug}/${source.slug}.zip`), `${source.slug}.zip`);
	}
	if (source.type === 'hbas') {
		// Without "?t=": that asks its main server, which is often too slow (error 504). fetchItem() compares the checksum.
		return found(`${storeAddress(source.store)}/zips/${source.slug}.zip`, `${source.slug}.zip`);
	}
	if (source.type !== 'url' || !source.url) {
		return null;
	}
	return found(source.fresh ? renewed(source.url) : source.url, nameFrom(source.url));
}

/** The last part of an address, as a file name every system accepts. */
function nameFrom(address) {
	const parts = new URL(address).pathname.split('/').filter(Boolean);
	let name = parts.at(-1) ?? '';
	try {
		name = decodeURIComponent(name);
	} catch {
		// Not UTF-8. It stays as it is.
	}
	return name.replace(/[\\/:*?"<>|\x00-\x1F]+/g, '_').replace(/^[ .]+|[ .]+$/g, '');
}

/** The same text for the same file, whether it is unpacked or not, and wherever its app list has it now. */
export function sourceKey({ unpack: _, file: __, ...source }) {
	return JSON.stringify(Object.entries(source).sort(([a], [b]) => (a < b ? -1 : 1)));
}
