// What the core needs from the Site's repo: the port the GitHub adapter
// implements. The core never talks to GitHub any other way, and never reads
// the disk: its input files come read (the CLI's input-files.ts); only get
// writes its output there (output.ts).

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

// One entry of a folder in the repo.
export interface FolderEntry {
	name: string;
	kind: 'file' | 'folder';
	// The object's id, where the source gives it: changes whenever the content
	// under it changes (how a change notices another machine got there first).
	id?: string;
}

export interface DeployRun {
	id: number;
	// The commit it deploys (the whole Site as of that commit).
	headSha: string;
	status: string; // queued, in_progress, completed...
	conclusion: string | null; // success, failure, cancelled... once completed
	url: string;
}

// Everything `list` needs, read from the branch in one request.
export interface Listing {
	site: SiteConfig;
	// The Artifact folder's entries (names.ts says which are Artifacts).
	entries: readonly FolderEntry[];
	// The text of each folder's top-level index.html, by folder name.
	indexHtml: ReadonlyMap<string, string>;
	// When each Artifact last changed (ISO 8601), by slug: from the newest
	// commit `<verb>: <slug>` in the branch's recent history. An Artifact whose
	// last change is older than the history read is absent.
	updated: ReadonlyMap<string, string>;
}

export interface Repo {
	// The target branch's name (for messages).
	readonly branch: string;
	// The target branch's head commit and its tree.
	head(): Promise<Head>;
	// The Site config file, as it is at that commit.
	readSiteConfig(commit: string): Promise<SiteConfig>;
	// The Site, its Artifacts' index.html and their last change, in one request.
	listing(): Promise<Listing>;
	// The entries (files and folders) of a folder in a tree; [] if absent.
	listFolder(tree: string, folder: string): Promise<FolderEntry[]>;
	// Every file under a folder of a tree, recursively, with its exact bytes.
	readFolder(tree: string, folder: string): Promise<InputFile[]>;
	// Creates (without moving any branch) a commit on `base` whose tree is
	// base's with `folder` holding exactly these files: files the folder had
	// that are not among them are removed (none at all removes the folder).
	// Returns its sha.
	createCommit(base: Head, folder: string, files: readonly InputFile[], message: string): Promise<string>;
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
	// The repo's page on the web, for messages pointing at its Actions.
	webUrl(): Promise<string>;
}
