// What the core needs from the Site's repo: the port the GitHub adapter
// implements. The core never talks to GitHub any other way, and never reads
// the disk: its input files come read (the CLI's input-files.ts); only get
// writes its output there (output.ts).

import type { Manifest } from './manifest.ts';
import type { SiteConfig } from './site.ts';

export interface Head {
	commit: string;
	tree: string;
}

// One file of an Artifact: its path inside the Artifact's folder ('index.html',
// 'img/photo.png') and its exact bytes.
export interface InputFile {
	path: string;
	content: Uint8Array;
	// Where it was read from, to name it in messages (set by whoever read it).
	origin?: string;
}

// One file of an Artifact as the repo holds it, without its bytes.
export interface RemoteFile {
	path: string; // inside the Artifact's folder, like InputFile's
	id: string; // git's id of its content (blob.ts)
	mode: string; // git's file mode: '100644' for a regular file
}

// One entry of a folder in the repo.
export interface FolderEntry {
	name: string;
	kind: 'file' | 'folder';
	// The object's id: changes whenever the content under it changes (how a
	// change notices another machine got there first).
	id: string;
}

// What a new commit changes: one Artifact's folder, and files at the repo's root.
export interface FolderChange {
	folder: string;
	// The files the folder will hold, exactly.
	files: readonly InputFile[];
	// Added or replaced too, their paths from the repo's root.
	rootFiles?: readonly InputFile[];
	// What listFiles says the folder holds at the commit built on, for a caller
	// that already asked.
	remote?: readonly RemoteFile[];
}

export interface DeployRun {
	id: number;
	// The commit it deploys (the whole Site as of that commit).
	headSha: string;
	status: string; // queued, in_progress, completed...
	conclusion: string | null; // success, failure, cancelled... once completed
	url: string;
}

export interface Repo {
	// The target branch's name (for messages).
	readonly branch: string;
	// The target branch's head commit and its tree.
	head(): Promise<Head>;
	// The Site config file at that commit, or on the target branch as it is now.
	readSiteConfig(commit?: string): Promise<SiteConfig>;
	// The Site's manifest at that commit, or on the target branch as it is now.
	// A Site without one yet has no Artifacts: an empty manifest.
	readManifest(commit?: string): Promise<Manifest>;
	// The entries (files and folders) of a folder in a tree; [] if absent.
	listFolder(tree: string, folder: string): Promise<FolderEntry[]>;
	// Every file under a folder of a tree, recursively, without downloading any;
	// [] if absent.
	listFiles(tree: string, folder: string): Promise<RemoteFile[]>;
	// The same files with their exact bytes, each downloaded.
	readFolder(tree: string, folder: string): Promise<InputFile[]>;
	// Creates (without moving any branch) a commit on `base` whose tree is
	// base's with that change: files the folder had that are not among its new
	// ones are removed (none at all removes the folder), and files unchanged
	// since `base` are kept, not uploaded again. Returns its sha.
	createCommit(base: Head, change: FolderChange, message: string): Promise<string>;
	// Moves the target branch to `commit` without forcing: GitHub refuses unless
	// it is a fast forward, so the branch only moves if nobody moved it since.
	moveBranch(commit: string): Promise<void>;
	// Whether `ancestor` is `commit` or one of its ancestors.
	contains(ancestor: string, commit: string): Promise<boolean>;
	// The newest run of the deploy workflow for that commit on the branch, if any.
	findDeployRun(workflow: string, commit: string): Promise<DeployRun | undefined>;
	// The deploy workflow's newest runs on the branch, newest first.
	listDeployRuns(workflow: string): Promise<DeployRun[]>;
	getRun(id: number): Promise<DeployRun>;
	// The repo itself: its page on the web, for messages pointing at its
	// Actions, and whether only people given access can see it.
	repository(): Promise<{ webUrl: string; private: boolean }>;
	// Proves the token can write, harmlessly: nothing is published, no branch moves.
	probeWrite(): Promise<void>;
}
