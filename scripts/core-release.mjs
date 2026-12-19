export const corePackageNames = ['dav-core', 'gtdtxt-core', 'gtdtxt-dav'];
export const coreRelease = {
  repository: 'herenowgr/plaindo-core',
  version: '0.1.1',
  commit: '92c1f78a7efe81d1d51d76ff87e5ec4fc1127ceb',
  license: 'MIT',
};

export function coreTarball(name) {
  const { repository, version } = coreRelease;
  return `https://github.com/${repository}/releases/download/v${version}/plaindo-${name}-${version}.tgz`;
}
