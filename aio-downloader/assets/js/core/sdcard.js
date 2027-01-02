/** Writes files straight to a folder the visitor chose. Only Chrome, Edge and similar browsers on a PC can do this. */

export const canWrite = () => typeof globalThis.showDirectoryPicker === 'function' && globalThis.isSecureContext;

async function folderOf(root, path, create) {
	let folder = root;
	for (const name of path.split('/').slice(0, -1)) {
		folder = await folder.getDirectoryHandle(name, { create });
	}
	return folder;
}

const nameOf = path => path.split('/').at(-1);

/**
 * Browsers let no website write some kinds of files, in Chrome on Windows for example .ini and .cfg. They say so
 * as soon as the file is asked for, and no list of these kinds stays right for long.
 */
const isRefused = error => error instanceof TypeError;

/** Which of these files are on the card already? */
export async function findExisting(root, paths) {
	const found = [];
	for (const path of paths) {
		try {
			await (await folderOf(root, path, false)).getFileHandle(nameOf(path));
			found.push(path);
		} catch (error) {
			if (error.name !== 'NotFoundError' && !isRefused(error)) {
				throw explain(error, path);
			}
		}
	}
	return found;
}

/**
 * @param {{to: string, bytes: Uint8Array}[]} files
 * @param {{signal?: AbortSignal, onProgress?: (written: number, total: number) => void}} options
 * @returns {Promise<object[]>} the files that the browser refused. All others are on the card.
 */
export async function writeFiles(root, files, { signal, onProgress = () => {} } = {}) {
	const total = files.reduce((sum, { bytes }) => sum + bytes.length, 0);
	const refused = [];
	let written = 0;
	for (const file of files) {
		const { to, bytes } = file;
		signal?.throwIfAborted();
		try {
			const handle = await openFile(root, to);
			if (!handle) {
				refused.push(file);
				written += bytes.length;
				onProgress(written, total);
				continue;
			}
			const stream = await handle.createWritable();
			await stream.write(bytes);
			await stream.close(); // Only now the file on the card is replaced.
		} catch (error) {
			throw explain(error, to);
		}
		written += bytes.length;
		onProgress(written, total);
	}
	return refused;
}

async function openFile(root, path) {
	try {
		return await (await folderOf(root, path, true)).getFileHandle(nameOf(path), { create: true });
	} catch (error) {
		if (isRefused(error)) {
			return null;
		}
		throw error;
	}
}

function explain(error, path) {
	const reasons = {
		QuotaExceededError: 'The card is full',
		NotAllowedError: 'The browser was not allowed to write to the card',
		NoModificationAllowedError: 'The file is open in another program, or the card is write-protected',
		NotFoundError: 'The card was removed',
		NotReadableError: 'The card cannot be read',
		TypeMismatchError: 'There is a folder with the name of a file, or the other way round',
		InvalidStateError: 'The card was changed or removed',
	};
	return new Error(`${reasons[error.name] ?? error.message} (${path})`, { cause: error });
}

/** Names of folders that belong on a card. Someone who chose one of them probably meant the card. */
const FOLDERS = ['apps', 'private', 'switch', 'wad', 'wiiu'];
export const looksLikeFolder = root => FOLDERS.includes(root.name.toLowerCase());

/** Is there anything on the card that could be lost? */
export async function isEmpty(root) {
	for await (const name of root.keys()) {
		if (!name.startsWith('.') && name !== 'System Volume Information') {
			return false;
		}
	}
	return true;
}
