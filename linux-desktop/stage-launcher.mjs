// Runs within the reconstructed desktop tree, before its runtime is sealed.
import { sign } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { appRoot } from './lib/target.mjs';
import { canonicalManifest, sha256 } from '../src/bundles.mjs';

export async function stageLinuxLauncher(target, privateKey) {
  const launcher = path.join(target.runtime, 'launcher');
  await mkdir(path.join(launcher, 'src'), { recursive: true });
  const commit = (await readFile(path.join(target.runtime, 'BUILD_COMMIT'), 'utf8')).trim();
  const files = [];
  for (const entry of await readdir(path.join(appRoot, 'src'), { withFileTypes: true })) {
    if (!entry.isFile() || !/^[a-zA-Z0-9._-]+\.(?:mjs|cjs|js|css|html)$/.test(entry.name)) {
      throw new Error(`Unexpected launcher source entry: ${entry.name}`);
    }
    const relative = `src/${entry.name}`;
    const source = path.join(appRoot, relative);
    await copyFile(source, path.join(launcher, relative));
    files.push({ file: relative, bytes: (await stat(source)).size, sha256: await sha256(source) });
  }
  files.sort((a, b) => a.file.localeCompare(b.file));
  const manifest = { formatVersion: 1, coreCommit: commit, buildId: `linux-${commit.slice(0, 12)}`, files };
  manifest.signature = sign(null, Buffer.from(canonicalManifest(manifest)), privateKey).toString('base64');
  await writeFile(path.join(launcher, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}
