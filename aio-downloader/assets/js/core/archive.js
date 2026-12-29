/** Opens zip, 7z, RAR and tar.gz. The type is read from the contents, never from the name. */
import { cleanPath } from '#aio/paths';

export class ArchiveError extends Error {
	constructor(message, cause) {
		super(message, { cause });
		this.name = 'ArchiveError';
	}
}

const PASSWORD = 'The archive needs a password, so it cannot be opened';
const DAMAGED = 'The archive is damaged or incomplete';

const SIGNATURES = [
	['zip', [0x50, 0x4b, 0x03, 0x04]],
	['zip', [0x50, 0x4b, 0x05, 0x06]],
	['7z', [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]],
	['rar', [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]],
	['gzip', [0x1f, 0x8b]],
];

/** The start of a web page, also behind a comment or an XML line. */
const PAGE_START = /^\s*(<\?xml[^>]*>\s*|<!--((?!-->)[\s\S])*-->\s*)*<(!doctype\s+html|html|head|body|title|meta|script)\b/i;

export function detectType(bytes) {
	for (const [type, signature] of SIGNATURES) {
		if (signature.every((value, i) => bytes[i] === value)) {
			return type;
		}
	}
	return PAGE_START.test(new TextDecoder().decode(bytes.subarray(0, 2048))) ? 'html' : 'file';
}

/**
 * @param {Uint8Array} bytes
 * @param {{JSZip: object, load7z: (options: object) => Promise<object>}} tools
 * @returns {Promise<Map<string, () => Promise<Uint8Array>>>} path -> read the file
 */
export async function openArchive(bytes, { JSZip, load7z }) {
	return detectType(bytes) === 'zip' ? openZip(bytes, JSZip) : open7z(bytes, load7z);
}

async function openZip(bytes, JSZip) {
	let zip;
	try {
		zip = await JSZip.loadAsync(bytes);
	} catch (error) {
		throw new ArchiveError(/encrypted/i.test(error.message) ? PASSWORD : DAMAGED, error);
	}
	const files = new Map();
	for (const entry of Object.values(zip.files)) {
		if (entry.dir) {
			continue;
		}
		files.set(cleanPath(entry.unsafeOriginalName ?? entry.name), async () => {
			try {
				return await entry.async('uint8array');
			} catch (error) {
				throw new ArchiveError(DAMAGED, error);
			}
		});
	}
	return files;
}

async function open7z(bytes, load7z) {
	const output = [];
	const collect = line => output.push(line);
	// A new instance per archive, so its memory is freed afterwards.
	const sevenZip = await load7z({ print: collect, printErr: collect, stdin: () => null });
	const { FS } = sevenZip;

	FS.writeFile('/archive', bytes);
	FS.mkdir('/out');
	let code;
	try {
		// The password is never right. It only keeps 7-Zip from asking for one.
		code = sevenZip.callMain(['x', '/archive', '-o/out', '-y', '-p-']);
	} catch {
		code = -1;
	}
	if (code) {
		throw new ArchiveError(/password|encrypted/i.test(output.join('\n')) ? PASSWORD : DAMAGED, output.join('\n'));
	}
	FS.unlink('/archive');

	const files = new Map();
	const walk = folder => {
		for (const name of FS.readdir(folder)) {
			if (name === '.' || name === '..') {
				continue;
			}
			const full = `${folder}/${name}`;
			const { mode } = FS.lstat(full);
			if (FS.isDir(mode)) {
				walk(full);
			} else if (FS.isFile(mode)) {
				files.set(cleanPath(full.slice('/out/'.length)), async () => FS.readFile(full));
			}
		}
	};
	walk('/out');

	// A tar.gz unpacks to one .tar first.
	if (files.size === 1) {
		const inner = await files.values().next().value();
		if (new TextDecoder().decode(inner.subarray(257, 262)) === 'ustar') {
			return open7z(inner, load7z);
		}
	}
	return files;
}
