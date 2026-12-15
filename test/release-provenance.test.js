import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { collectReleaseProvenance } from '../scripts/release-provenance.mjs';

async function fixture(t) {
  const base = await realpath(tmpdir());
  const folder = await mkdtemp(join(base, 'gtdtxt provenance '));
  assert.equal(dirname(folder), base);
  t.after(() => rm(folder, { recursive: true, force: true }));
  const mcpRoot = join(folder, 'PlainDo-MCP');
  const core = 'vendor/plaindo/packages/gtdtxt-core';
  const caldav = 'vendor/plaindo/packages/caldav-core';
  await mkdir(join(mcpRoot, 'mcpb'), { recursive: true });
  await mkdir(join(mcpRoot, core), { recursive: true });
  await mkdir(join(mcpRoot, caldav), { recursive: true });
  const hooks = join(folder, 'empty-hooks');
  await mkdir(hooks);
  const git = (root, ...args) => execFileSync('git', ['-c', `core.hooksPath=${hooks}`, '-c', 'commit.gpgSign=false',
    '-c', 'user.name=Release provenance fixture', '-c', 'user.email=hello@plaindo.eu', ...args],
  { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (root) => {
    git(root, 'add', '--all');
    git(root, 'commit', '--quiet', '-m', 'Fixture source');
    return git(root, 'rev-parse', 'HEAD');
  };
  const releaseVersion = '0.1.0-alpha.1';
  const writeJson = (root, path, value) => writeFile(join(root, path), JSON.stringify(value));
  const dependencies = { 'gtdtxt-core': `file:${core}`, 'caldav-core': `file:${caldav}` };
  await Promise.all([
    writeJson(mcpRoot, 'package.json', { version: releaseVersion, dependencies }),
    writeJson(mcpRoot, 'package-lock.json', { version: releaseVersion, packages: {
      '': { version: releaseVersion, dependencies },
      'node_modules/gtdtxt-core': { link: true, resolved: core },
      'node_modules/caldav-core': { link: true, resolved: caldav },
      [core]: { version: '0.1.0' },
      [caldav]: { version: '0.1.0' },
    } }),
    writeJson(mcpRoot, 'mcpb/manifest.json', { version: releaseVersion }),
    writeJson(mcpRoot, `${core}/package.json`, { name: 'gtdtxt-core', version: '0.1.0' }),
    writeJson(mcpRoot, `${caldav}/package.json`, { name: 'caldav-core', version: '0.1.0' }),
  ]);
  git(mcpRoot, 'init', '--quiet', '--template=');
  const options = { mcpRoot, mcpSha: commit(mcpRoot), releaseVersion };
  return { options, commit, git, writeJson };
}

test('release provenance identifies the MCP commit, shared package trees and version', async (t) => {
  const { options, git } = await fixture(t);
  assert.deepEqual(await collectReleaseProvenance(options), {
    version: options.releaseVersion,
    mcp: { repository: 'herenowgr/PlainDo-MCP', commit: options.mcpSha },
    core: { upstream: 'herenowgr/PlainDo', snapshot: 'vendor/plaindo', packages: ['gtdtxt-core', 'caldav-core'].map((name) => {
      const path = `vendor/plaindo/packages/${name}`;
      return { name, path, version: '0.1.0', tree: git(options.mcpRoot, 'rev-parse', `${options.mcpSha}:${path}`) };
    }) },
  });
  await assert.rejects(collectReleaseProvenance({ ...options, mcpSha: '0'.repeat(40) }), /PlainDo-MCP HEAD does not match/u);
  await writeFile(join(options.mcpRoot, 'vendor', 'plaindo', 'local-change.txt'), '');
  await assert.rejects(collectReleaseProvenance(options), /PlainDo-MCP must have a clean worktree/u);
});

test('release provenance rejects inconsistent versions and tracked internal files', async (t) => {
  const { options, commit, writeJson } = await fixture(t);
  await writeJson(options.mcpRoot, 'mcpb/manifest.json', { version: '0.1.1' });
  options.mcpSha = commit(options.mcpRoot);
  await assert.rejects(collectReleaseProvenance(options), /requested version must match/u);

  await writeFile(join(options.mcpRoot, 'BACKLOG.md'), 'Private fixture');
  options.mcpSha = commit(options.mcpRoot);
  await assert.rejects(collectReleaseProvenance(options), /internal or generated file/u);
});
