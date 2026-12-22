// Files named like secrets are refused by publish and update, driven as a black
// box against the fake GitHub: what reaches a Site's git history stays there.

import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { SITE, world, type World } from './helpers.ts';

// makeFolderWith: an Artifact folder that also holds these files.
function makeFolderWith(w: World, name: string, extra: string[]): string {
	const folder = w.makeFolder(name);
	for (const f of extra) {
		mkdirSync(dirname(join(folder, f)), { recursive: true });
		writeFileSync(join(folder, f), 'hush-hush\n');
	}
	return folder;
}

const SENSITIVE = [
	'.env', '.env.local', '.env.production.local', '.npmrc', '.pypirc', '.netrc', '.envrc', '.pgpass', '.git-credentials', '.htpasswd',
	'credentials', 'credentials.json', 'credentials-old.txt',
	'secrets.json', 'secret.yaml', 'secrets.yml', 'secrets.toml', 'secrets.env',
	'id_rsa', 'id_ed25519', 'id_dsa', 'id_ecdsa', 'id_ed25519_sk',
	'server.pem', 'server.key', 'cert.p12', 'cert.pfx', 'app.jks', 'app.keystore', 'login.ppk', 'passwords.kdbx', 'work.ovpn',
	'.ENV', 'Credentials.JSON', 'ID_RSA', 'Server.PEM',
];

for (const name of SENSITIVE) {
	test(`publish: a folder holding ${name} is refused, naming the file, before anything is asked of GitHub`, async (t) => {
		const w = await world(t);
		const before = w.fake.head();
		const folder = makeFolderWith(w, 'folder', [`img/${name}`]);
		const r = await w.run(['publish', folder]);
		assert.equal(r.code, 1);
		assert.equal(r.stdout, '');
		assert.ok(r.stderr.startsWith(`artdrop: refusing ${join(folder, 'img', name)}: `), r.stderr);
		assert.doesNotMatch(r.stderr, /hush-hush/);
		assert.deepEqual(w.fake.requests, []);
		assert.equal(w.fake.head(), before);
	});
}

test('update: a folder holding a file named like a secret is refused, naming the file, and the Artifact is untouched', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const before = w.fake.head();
	const folder = makeFolderWith(w, 'folder', ['.env']);
	const r = await w.run(['update', 'car-sale', folder]);
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	assert.ok(r.stderr.startsWith(`artdrop: refusing ${join(folder, '.env')}: `), r.stderr);
	assert.deepEqual(w.fake.requests, []);
	assert.equal(w.fake.head(), before);
});

test('publish and update: a single file named like a secret is refused too, though it would land as index.html', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const before = w.fake.head();
	for (const name of ['.env', 'server.key']) {
		writeFileSync(join(w.cwd, name), 'hush-hush\n');
		for (const args of [['publish', name], ['update', 'car-sale', name]]) {
			const r = await w.run(args);
			assert.equal(r.code, 1);
			assert.equal(r.stdout, '');
			assert.ok(r.stderr.startsWith(`artdrop: refusing ${name}: `), r.stderr);
		}
	}
	assert.deepEqual(w.fake.requests, []);
	assert.equal(w.fake.head(), before);
});

test('publish and update: a symlink to a file named like a secret is refused, naming both, whatever its own name', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const before = w.fake.head();
	writeFileSync(join(w.dir, '.env'), 'hush-hush\n');
	symlinkSync(join(w.dir, '.env'), join(w.cwd, 'page.html'));
	// a symlink to that symlink
	symlinkSync('page.html', join(w.cwd, 'other.html'));
	for (const name of ['page.html', 'other.html']) {
		for (const args of [['publish', name], ['update', 'car-sale', name]]) {
			const r = await w.run(args);
			assert.equal(r.code, 1);
			assert.equal(r.stdout, '');
			assert.match(r.stderr, new RegExp(`^artdrop: refusing ${name}, .*/\\.env: `));
			assert.doesNotMatch(r.stderr, /hush-hush/);
		}
	}
	assert.deepEqual(w.fake.requests, []);
	assert.equal(w.fake.head(), before);
});

test('publish: a symlink to a harmless file is followed', async (t) => {
	const w = await world(t);
	symlinkSync(w.makeHtml('real.html', 'Real page'), join(w.cwd, 'link.html'));
	const r = await w.run(['publish', 'link.html', 'linked']);
	assert.equal(r.code, 0, r.stderr);
	assert.match(w.fake.readFile(`${SITE.artifactFolder}/linked/index.html`)!.toString(), /Real page/);
});

test('publish: names that only resemble a secret are published, and so is a file in a folder named like one', async (t) => {
	const w = await world(t);
	const names = ['.environment', 'my.env', 'my-credentials.txt', 'id_rsa.pub', 'keys.txt', 'key', 'a.pem.txt', 'secret.txt', 'secrets.html', 'secret-santa.json', 'credentials/photo.txt'];
	const r = await w.run(['publish', makeFolderWith(w, 'folder', names), 'lookalikes']);
	assert.equal(r.code, 0, r.stderr);
	for (const n of names) assert.ok(w.fake.readFile(`${SITE.artifactFolder}/lookalikes/${n}`), n);
});
