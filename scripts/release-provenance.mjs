import { execFileSync } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const cores = ['gtdtxt-core', 'caldav-core'];
const sha = /^[a-f0-9]{40}$/u;
const version = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;
const privateFiles = /(?:^|\/)(?:AGENTS\.md|BACKLOG\.md|\.env(?:\.[^/]*)?)(?:\/|$)|^(?:references|dist|node_modules)\//iu;

function git(root, args, failure) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error(failure);
  }
}

async function checkCheckout(root, expected, label) {
  if (!sha.test(expected ?? '')) throw new Error(`${label} requires a full lowercase Git commit SHA.`);
  const top = git(root, ['rev-parse', '--show-toplevel'], `${label} checkout is unavailable.`).trim();
  if (relative(await realpath(root), await realpath(top))) throw new Error(`${label} must be a repository root.`);
  const actual = git(root, ['rev-parse', '--verify', 'HEAD^{commit}'], `${label} has no committed source.`).trim();
  if (actual !== expected) throw new Error(`${label} HEAD does not match the requested commit.`);
  if (git(root, ['status', '--porcelain=v1', '--untracked-files=all'], `Could not inspect the ${label} worktree.`)) {
    throw new Error(`${label} must have a clean worktree, including untracked files.`);
  }
  return actual;
}

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

export async function collectReleaseProvenance({ mcpRoot, mcpSha, releaseVersion }) {
  const mcp = await checkCheckout(mcpRoot, mcpSha, 'PlainDo-MCP');
  const tracked = git(mcpRoot, ['ls-files', '-z'], 'Could not inspect the MCP release source list.').split('\0');
  if (tracked.some((file) => privateFiles.test(file))) throw new Error('Tracked MCP sources include an internal or generated file.');
  const [pkg, lock, manifest] = await Promise.all([
    readJson(join(mcpRoot, 'package.json')),
    readJson(join(mcpRoot, 'package-lock.json')),
    readJson(join(mcpRoot, 'mcpb', 'manifest.json')),
  ]);
  if (!version.test(releaseVersion ?? '') ||
      [pkg.version, lock.version, lock.packages?.['']?.version, manifest.version].some((value) => value !== releaseVersion)) {
    throw new Error('The requested version must match package.json, package-lock.json and the MCPB manifest.');
  }
  const packages = await Promise.all(cores.map(async (name) => {
    const path = `vendor/plaindo/packages/${name}`;
    const coreLink = `file:${path}`;
    const core = await readJson(join(mcpRoot, path, 'package.json'));
    const lockedCore = lock.packages?.[`node_modules/${name}`];
    if (pkg.dependencies?.[name] !== coreLink || lock.packages?.['']?.dependencies?.[name] !== coreLink ||
        lockedCore?.link !== true || lockedCore.resolved !== path || core.name !== name ||
        lock.packages?.[path]?.version !== core.version) {
      throw new Error(`The ${name} dependency must target the shared package in the reviewed MCP checkout.`);
    }
    const tree = git(mcpRoot, ['rev-parse', `${mcp}:${path}`], `Could not identify the ${name} source tree.`).trim();
    return { name, path, version: core.version, tree };
  }));
  return {
    version: releaseVersion,
    mcp: { repository: 'herenowgr/PlainDo-MCP', commit: mcp },
    core: { upstream: 'herenowgr/PlainDo', snapshot: 'vendor/plaindo', packages },
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const { values } = parseArgs({ options: {
      version: { type: 'string' }, 'mcp-sha': { type: 'string' },
    } });
    const provenance = await collectReleaseProvenance({
      mcpRoot: fileURLToPath(new URL('../', import.meta.url)),
      mcpSha: values['mcp-sha'], releaseVersion: values.version,
    });
    console.log(JSON.stringify(provenance, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
