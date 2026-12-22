// The npm package's build (ADR 0002): src/cli.ts and everything it imports in
// one file, dist/cli.js. The packages in `dependencies` stay imports, installed
// beside it; @napi-rs/keyring's native binary could not be bundled anyway.
// The #! line is src/cli.ts's own.

import { defineConfig } from 'tsdown';

export default defineConfig({
	entry: 'src/cli.ts',
	format: 'esm',
	platform: 'node',
	// The oldest Node in package.json's `engines`.
	target: 'node22',
	// dist/cli.js, not .mjs.
	fixedExtension: false,
	dts: false,
	// One file: setup's prompts, imported on demand, go in it too.
	outputOptions: { codeSplitting: false },
});
