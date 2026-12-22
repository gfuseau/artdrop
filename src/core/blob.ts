// How a file is told unchanged without downloading it: git names a file's
// content by a SHA-1 of its bytes, so the same id means the same bytes.

import { createHash } from 'node:crypto';
import type { InputFile, RemoteFile } from './repo.ts';

// blobId: the id git gives these bytes (its blob SHA-1).
export function blobId(content: Uint8Array): string {
	return createHash('sha1').update(`blob ${content.byteLength}\0`).update(content).digest('hex');
}

// isRegularFile: not a symlink (120000) or a submodule (160000).
export function isRegularFile(file: RemoteFile): boolean {
	return file.mode.startsWith('100');
}

// isUnchanged: the repo already holds this file, as a regular file with the
// same bytes (`remote`: what it has at that path, if anything).
export function isUnchanged(file: InputFile, remote: RemoteFile | undefined): boolean {
	return remote !== undefined && isRegularFile(remote) && remote.id === blobId(file.content);
}
