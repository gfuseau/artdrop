// The credential store: the GitHub tokens kept on this machine, one per Site
// and one shared by every Site. A token lives in the OS keyring, or, where
// there is none (a headless server), in a file only the user can read.

import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Failure } from './core/failures.ts';

// The service name of every entry in the OS keyring.
const SERVICE = 'artdrop';

// Whose token: one Site's, or the shared one.
export type Owner = { site: string } | 'shared';

export interface CredentialOptions {
	// The folder of the token files.
	folder: string;
	// Stands in for the OS keyring (test hook): none at all, or this file.
	testKeyring?: 'unavailable' | { file: string };
}

export interface CredentialStore {
	// The owner's token and where it is, for a person to read; undefined if none is stored.
	read(owner: Owner): Promise<{ token: string; source: string } | undefined>;
	// Stores the owner's token in place of any before; says where, as `source` does.
	write(owner: Owner, token: string): Promise<string>;
	// Removes the owner's token wherever it is stored.
	remove(owner: Owner): Promise<void>;
}

// The prefixes keep a Site called 'shared' apart from the shared token. The
// file names have no colon, which Windows forbids.
function account(owner: Owner): string {
	return owner === 'shared' ? 'shared' : `site:${owner.site}`;
}
function fileName(owner: Owner): string {
	return owner === 'shared' ? 'shared.token' : `site-${owner.site}.token`;
}

export function credentialStore({ folder, testKeyring }: CredentialOptions): CredentialStore {
	const pathOf = (owner: Owner) => join(folder, fileName(owner));
	const inKeyring = (owner: Owner) => `the OS keyring (${SERVICE}, ${account(owner)})`;
	const inFile = (owner: Owner) => `the file ${pathOf(owner)}`;

	// withKeyring: what `use` answers for the owner's entry, or undefined when
	// this machine has no usable OS keyring. Any other problem is a failure (the
	// keyring is locked, the entry is damaged): passing over the entry would use a
	// less specific token unasked, or leave one behind.
	async function withKeyring<T>(owner: Owner, use: (keyring: Keyring) => Promise<T>): Promise<{ answer: T } | undefined> {
		if (testKeyring === 'unavailable') return undefined;
		const keyring = testKeyring ? fileKeyring(testKeyring.file) : await osKeyring();
		if (!keyring) return undefined;
		try {
			return { answer: await use(keyring) };
		} catch (e) {
			const { code = 'unknown error' } = e as { code?: string };
			if (NO_KEYRING.has(code)) return undefined;
			if (code === 'NoStorageAccess') throw new Failure('auth', `${inKeyring(owner)} is locked or refused access: unlock it and try again`);
			// The code alone: the error's own message could quote what is stored.
			throw new Failure('auth', `can't use the entry in ${inKeyring(owner)}: ${code}`);
		}
	}

	return {
		async read(owner) {
			const stored = (await withKeyring(owner, (k) => k.get(account(owner))))?.answer?.trim();
			if (stored) return { token: stored, source: inKeyring(owner) };
			const token = (await readTokenFile(pathOf(owner)))?.trim();
			return token ? { token, source: inFile(owner) } : undefined;
		},
		async write(owner, token) {
			if (await withKeyring(owner, (k) => k.set(account(owner), token))) {
				// No copy stays on disk from when there was no keyring.
				await rm(pathOf(owner), { force: true });
				return inKeyring(owner);
			}
			await writeTokenFile(folder, pathOf(owner), token);
			return inFile(owner);
		},
		async remove(owner) {
			await withKeyring(owner, (k) => k.delete(account(owner)));
			await rm(pathOf(owner), { force: true });
		},
	};
}

// --- Keyrings ----------------------------------------------------------------------

// The error codes of @napi-rs/keyring (its README lists them) that say there is
// no keyring to use, such as no Secret Service on a headless server.
const NO_KEYRING: ReadonlySet<string> = new Set(['PlatformFailure', 'NoDefaultStore', 'NotSupportedByStore']);

interface Keyring {
	get(account: string): Promise<string | null | undefined>;
	set(account: string, token: string): Promise<void>;
	delete(account: string): Promise<void>;
}

// osKeyring: the OS's own; undefined where the package can't be loaded (it has
// no native binary for this machine). Where there is no keyring, using it throws
// one of NO_KEYRING. On Linux only the desktop's Secret Service counts: the
// package's default falls back to the kernel keyring, which is lost at reboot.
async function osKeyring(): Promise<Keyring | undefined> {
	const library = await import('@napi-rs/keyring').catch(() => undefined);
	if (!library) return undefined;
	const { AsyncEntry } = library;
	const entry = (name: string) => new AsyncEntry(SERVICE, name, { linux: { store: 'secret-service' } });
	return {
		get: (name) => entry(name).getPassword(),
		set: (name, token) => entry(name).setPassword(token),
		delete: async (name) => void (await entry(name).deletePassword()),
	};
}

// fileKeyring: the tests' keyring, a JSON object of account names to tokens.
function fileKeyring(file: string): Keyring {
	const load = async (): Promise<Record<string, string>> => {
		try {
			return JSON.parse(await readFile(file, 'utf8'));
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
			throw e;
		}
	};
	const save = (entries: Record<string, string>) => writeFile(file, JSON.stringify(entries), { mode: 0o600 });
	return {
		get: async (name) => (await load())[name],
		set: async (name, token) => save({ ...(await load()), [name]: token }),
		async delete(name) {
			const { [name]: _gone, ...rest } = await load();
			await save(rest);
		},
	};
}

// --- Token files -------------------------------------------------------------------

// readTokenFile: a token file's text, or undefined if there is none. One that
// other users can read is refused (Windows has no such mode to check).
async function readTokenFile(file: string): Promise<string | undefined> {
	try {
		if (process.platform !== 'win32' && (await stat(file)).mode & 0o077) throw new Failure('auth', `${file} can be read by other users: run chmod 600 ${file}`);
		return await readFile(file, 'utf8');
	} catch (e) {
		if (e instanceof Failure) throw e;
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
		throw new Failure('auth', `can't read ${file}: ${(e as Error).message}`);
	}
}

// writeTokenFile: the token in a mode 600 file, in a mode 700 folder. It is
// written beside the file, then renamed over it: the file is never half
// written, and the mode of the one before doesn't stay.
async function writeTokenFile(folder: string, file: string, token: string): Promise<void> {
	const draft = `${file}.${randomUUID()}`;
	try {
		await mkdir(folder, { recursive: true, mode: 0o700 });
		await chmod(folder, 0o700);
		await writeFile(draft, `${token}\n`, { mode: 0o600, flag: 'wx' });
		await rename(draft, file);
	} catch (e) {
		await rm(draft, { force: true });
		throw new Failure('filesystem', `can't write ${file}: ${(e as Error).message}`);
	}
}
