"""Adapt the verified source on a disposable Ubuntu ARM runner; never run locally."""

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.request
from pathlib import Path

CHECKOUT = Path(__file__).resolve().parents[1]
SOURCE = CHECKOUT / "student-source"
DESKTOP = SOURCE / "apps/desktop"


def run(*args, cwd=SOURCE):
    return subprocess.check_output([str(arg) for arg in args], cwd=cwd, text=True)


def replace(relative, before, after):
    file = DESKTOP / relative
    text = file.read_text(encoding="utf-8")
    if text.count(before) != 1:
        raise ValueError(f"Linux adaptation needs review: {relative}")
    file.write_text(text.replace(before, after), encoding="utf-8")


def main():
    if sys.platform != "linux" or platform.machine().lower() not in {"aarch64", "arm64"}:
        raise RuntimeError("Build only on a native Linux arm64 CI runner")

    # Keep the archived source intact in the repository. Adapt only CI's reconstructed tree.
    replace("src/platform.mjs", "platform === 'win32' ? 'windows' : 'macos'",
            "platform === 'win32' ? 'windows' : platform === 'linux' ? 'linux' : 'macos'")
    replace("src/platform.mjs", "const EDITIONS = {", "const EDITIONS = {\n  'linux-arm64': { full: '开心动力超级学霸（Linux · ARM64）', short: 'Linux (ARM64)' },")
    replace("src/platform.mjs", "platform === 'win32' ? 'Windows' : 'macOS'",
            "platform === 'win32' ? 'Windows' : platform === 'linux' ? 'Linux' : 'macOS'")
    replace("src/student-runtime.mjs", "'universal-darwin'",
            "(process.platform === 'linux' ? 'aarch64-linux' : 'universal-darwin')")
    # The Ubuntu package manager provides Cairo/Pango. Delocated wheels are Mac-only.
    replace("scripts/build-runtime.mjs", "if (!WINDOWS) {\n    const wheelFolder",
            "if (target.platform === 'darwin') {\n    const wheelFolder")
    binaries = "cryptography,numpy,scipy,faiss-cpu,pymupdf,av,manimpango,llvmlite,numba,matplotlib,onnxruntime,opencv-python"
    replace("scripts/build-runtime.mjs", f"'--only-binary', '{binaries}'",
            f"'--only-binary', target.platform === 'linux' ? '{binaries.replace(',manimpango', '')}' : '{binaries}'")
    replace("test/platform.test.mjs", "['macos-arm64', 'macos-x64', 'windows-x64']",
            "['linux-arm64', 'macos-arm64', 'macos-x64', 'windows-x64']")
    replace("src/shell-update.mjs", "['darwin', 'win32'].includes(platform)",
            "['darwin', 'win32', 'linux'].includes(platform)")
    # Real Electron startup invokes the core's signed launcher staging, unlike
    # the standalone Node runtime smoke. Include the exact adapted shell bytes.
    shutil.copy2(CHECKOUT / "linux-desktop/stage-launcher.mjs", DESKTOP / "scripts/stage-linux-launcher.mjs")
    replace("scripts/seal-runtime.mjs", "const coreVersion =",
            "if (target.platform === 'linux') {\n"
            "  const { stageLinuxLauncher } = await import('./stage-linux-launcher.mjs');\n"
            "  await stageLinuxLauncher(target, privateKey);\n}\nconst coreVersion =")

    node_version = run("node", "-p", "process.versions.node").strip()
    node_file = f"node-v{node_version}-linux-arm64.tar.gz"
    with urllib.request.urlopen(f"https://nodejs.org/dist/v{node_version}/SHASUMS256.txt", timeout=60) as response:
        sums = response.read().decode().splitlines()
    matches = [line.split()[0] for line in sums if line.split()[-1] == node_file]
    if len(matches) != 1 or not re.fullmatch(r"[a-f0-9]{64}", matches[0]):
        raise ValueError("Missing Linux Node archive checksum")
    target = DESKTOP / "platforms/linux-arm64"
    target.mkdir()
    definition = {
        "id": "linux-arm64", "platform": "linux", "arch": "arm64",
        "python": {"version": "3.12.13", "build": "cpython-3.12.13-linux-aarch64-gnu"},
        "node": {"version": node_version, "file": node_file, "sha256": matches[0]},
        "artifact": "Kaixin-Super-Scholar-Linux-ARM64",
    }
    (target / "target.mjs").write_text("export default " + json.dumps(definition, indent=2) + ";\n")
    (DESKTOP / "test/linux-platform.test.mjs").write_text("""import test from 'node:test';
import assert from 'node:assert/strict';
import { targetId, edition, agentMarker, runtimeLayout } from '../src/platform.mjs';
test('Linux uses its own target, edition, marker and Unix layout', () => {
  assert.equal(targetId('linux', 'arm64'), 'linux-arm64');
  assert.equal(edition('linux', 'arm64').short, 'Linux (ARM64)');
  assert.match(agentMarker('1.7.1', 'linux', 'arm64'), /\\(Linux; arm64\\)/);
  assert.equal(runtimeLayout('linux').python, 'python/bin/python3');
});
""", encoding="utf-8")

    assets = DESKTOP / ".local/student-assets"
    assets.mkdir(parents=True)
    common = json.loads((CHECKOUT / "common-manifest.json").read_text())
    archive = CHECKOUT / "linux-inputs" / common["file"]
    with archive.open("rb") as stream:
        if archive.stat().st_size != common["bytes"] or hashlib.file_digest(stream, "sha256").hexdigest() != common["sha256"]:
            raise ValueError("Common public resource checksum mismatch")
    with tarfile.open(archive) as package:
        package.extractall(assets, filter="data")
    # macOS binaries must never leak into a Linux candidate. Ubuntu owns these tools.
    shutil.rmtree(assets / "support/tex")
    for relative in ("support/bin", "support/tex/bin/aarch64-linux", "support/tessdata", "student-seed", "python-wheels"):
        (assets / relative).mkdir(parents=True, exist_ok=True)
    for name in ("ffmpeg", "ffprobe", "tesseract"):
        (assets / "support/bin" / name).symlink_to("/usr/bin/" + name)
    for name in ("latex", "dvisvgm"):
        (assets / "support/tex/bin/aarch64-linux" / name).symlink_to("/usr/bin/" + name)
    for name in ("eng", "chi_sim", "osd"):
        shutil.copy2(Path("/usr/share/tesseract-ocr/5/tessdata") / (name + ".traineddata"), assets / "support/tessdata")
    print(run(sys.executable, DESKTOP / "scripts/prepare-student-models.py", "--output", assets / "support/local-ai", "--arch", "arm64"), flush=True)
    receipt = []
    for file in sorted(assets.rglob("*")):
        if file.is_file() and not file.is_symlink() and file.name not in {"RESOURCE_INFO.json", "RESOURCE_FILES.json"}:
            with file.open("rb") as stream:
                receipt.append({"file": file.relative_to(assets).as_posix(), "bytes": file.stat().st_size,
                                "sha256": hashlib.file_digest(stream, "sha256").hexdigest()})
    (assets / "RESOURCE_FILES.json").write_text(json.dumps(receipt, indent=2) + "\n")
    (assets / "RESOURCE_INFO.json").write_text(json.dumps({"target": "linux-arm64", "format": 1, "files": len(receipt)}) + "\n")

    # Resolve on ARM Linux rather than reusing a Mac/Windows wheel lock. Retain the
    # resulting hash lock in the runtime, source archive and downloadable evidence.
    print(run("uv", "pip", "compile", "requirements/student-runtime.in", "--python-version", "3.12",
              "--generate-hashes", "--output-file", "requirements/student-runtime-linux-arm64.lock"), flush=True)
    freeze_file = SOURCE / "SOURCE_FREEZE.json"
    freeze = json.loads(freeze_file.read_text())
    freeze.update(linuxCandidate=True, frozenSourceCommit=run("git", "rev-parse", "HEAD").strip(),
                  workflowCommit=os.environ["GITHUB_SHA"])
    freeze_file.write_text(json.dumps(freeze, indent=2) + "\n")
    run("git", "add", "apps/desktop", "requirements/student-runtime-linux-arm64.lock", "SOURCE_FREEZE.json")
    run("git", "commit", "-m", "Prepare isolated Linux arm64 desktop candidate")
    freeze["linuxBuildCommit"] = run("git", "rev-parse", "HEAD").strip()
    freeze_file.write_text(json.dumps(freeze, indent=2) + "\n")


if __name__ == "__main__":
    main()
