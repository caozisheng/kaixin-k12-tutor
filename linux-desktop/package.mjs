// Run from CI's student-source/apps/desktop after the signed runtime smoke check.
import { createRequire } from 'node:module';
import { cp, chmod, mkdir, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.platform !== 'linux' || process.arch !== 'arm64') throw new Error('Linux ARM host required');
const desktop = process.cwd();
const require = createRequire(path.join(desktop, 'package.json'));
const { packager } = await import(pathToFileURL(require.resolve('@electron/packager')));
const { stageApp } = await import(pathToFileURL(path.join(desktop, 'scripts/lib/stage.mjs')));
const { loadTarget } = await import(pathToFileURL(path.join(desktop, 'scripts/lib/target.mjs')));
const target = await loadTarget(['node', 'package.mjs', '--target', 'linux-arm64']);
const { stage, version, pkg, out } = await stageApp(target);
if (!/^\d+(\.\d+){2}([+-][0-9A-Za-z.-]+)?$/.test(version)) throw new Error('Invalid core version');
const candidate = `${process.env.GITHUB_RUN_ID}.${process.env.GITHUB_RUN_ATTEMPT}`;
if (!/^\d+\.\d+$/.test(candidate)) throw new Error('Run only in GitHub Actions');
const [built] = await packager({
  dir: stage, out: path.join(target.local, 'electron'), name: '开心动力超级学霸',
  executableName: 'kaixin-super-scholar', platform: 'linux', arch: 'arm64',
  electronVersion: pkg.devDependencies.electron, appVersion: version,
  extraResource: [target.seed], overwrite: true, asar: false, prune: false,
});
// Use Electron's standard setuid sandbox, installed with root ownership by dpkg.
await chmod(path.join(built, 'chrome-sandbox'), 0o4755);
const depends = [
  'libc6 (>= 2.39)', 'libgtk-3-0t64', 'libnss3', 'libasound2t64', 'libgbm1',
  'libx11-xcb1', 'libxss1', 'libxtst6', 'xdg-utils', 'libcairo2', 'libpango-1.0-0',
  'libpangocairo-1.0-0', 'ffmpeg', 'tesseract-ocr', 'tesseract-ocr-chi-sim',
  'tesseract-ocr-eng', 'texlive-latex-base', 'texlive-latex-extra',
  'texlive-fonts-recommended', 'dvisvgm', 'fonts-noto-cjk',
];
const packageRoot = path.join(target.local, 'deb');
const installedApp = path.join(packageRoot, 'opt/kaixin-super-scholar');
await mkdir(path.dirname(installedApp), { recursive: true });
await cp(built, installedApp, { recursive: true, verbatimSymlinks: true });
for (const folder of ['DEBIAN', 'usr/bin', 'usr/share/applications', 'usr/share/icons/hicolor/256x256/apps']) {
  await mkdir(path.join(packageRoot, folder), { recursive: true });
}
await symlink('/opt/kaixin-super-scholar/kaixin-super-scholar', path.join(packageRoot, 'usr/bin/kaixin-super-scholar'));
await cp(path.join(desktop, 'assets/mark.png'), path.join(packageRoot, 'usr/share/icons/hicolor/256x256/apps/kaixin-super-scholar.png'));
await writeFile(path.join(packageRoot, 'usr/share/applications/kaixin-super-scholar.desktop'), `[Desktop Entry]
Type=Application
Name=开心动力超级学霸
Exec=/opt/kaixin-super-scholar/kaixin-super-scholar %U
Icon=kaixin-super-scholar
Terminal=false
Categories=Education;
`);
await writeFile(path.join(packageRoot, 'DEBIAN/control'), `Package: kaixin-super-scholar
Version: ${version.replaceAll('-', '~')}~linux${candidate}
Architecture: arm64
Maintainer: Kaixin Desktop Maintainers
Section: education
Priority: optional
Depends: ${depends.join(', ')}
Description: Kaixin Super Scholar Linux ARM64 desktop candidate
 Bundled Python, Node and learning frontend. Ubuntu supplies native tools.
 No textbooks, user records, API keys or production signing keys included.
`);
await mkdir(out, { recursive: true });
const stem = `Kaixin-Super-Scholar-Linux-ARM64-v${version}`;
const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' });
const download = path.join(out, `${stem}.deb`);
// Packager creates private temporary directories. After dpkg changes ownership
// to root, a preserved 0700 directory blocks the student's entire application.
// Normalize only our package tree; do not follow its native-tool symlinks.
async function normalizePermissions(folder) {
  await chmod(folder, 0o755);
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) await normalizePermissions(file);
    else if (entry.isFile()) {
      const executable = (await stat(file)).mode & 0o111;
      await chmod(file, executable ? 0o755 : 0o644);
    }
  }
}
await normalizePermissions(packageRoot);
await chmod(path.join(installedApp, 'chrome-sandbox'), 0o4755);
run('dpkg-deb', ['--build', '--root-owner-group', packageRoot, download]);
if ((await stat(download)).size >= 2 * 1024 ** 3) throw new Error('Candidate exceeds GitHub Release asset limit');
await cp(path.join(target.seed, 'runtime.json'), path.join(out, 'runtime.json'));
await cp(path.join(desktop, 'assets/runtime-public.pem'), path.join(out, 'runtime-public.pem'));
await writeFile(path.join(out, 'INSTALL.txt'), `Ubuntu 24.04 ARM64 candidate. Install the .deb with your system package manager; it resolves the declared native dependencies and installs Electron's sandbox with the required ownership.\nThe runtime uses an isolated CI signing identity and contains no textbooks. Stable online updates and physical student devices have not been accepted for Linux.\n`);
