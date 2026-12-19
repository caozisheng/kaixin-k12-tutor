# Linux desktop (arm64) CI

`.github/workflows/linux-desktop-release.yml` builds an Ubuntu 24.04 ARM64
desktop candidate on GitHub's native `ubuntu-24.04-arm` runner. Pull requests
that change the workflow, Linux adapter or frozen source inputs run validation.
Manual runs use the selected branch and default to validation only.

The job reconstructs the hash-verified source with `bootstrap_source.py
--with-updates`, applies the Linux adapter in that disposable checkout, resolves
an ARM Linux Python dependency lock with hashes, and builds the existing signed
runtime and Electron shell. The runtime also includes the adapted launcher scripts
and a launcher manifest signed by the same candidate key, so installed Electron
startup can verify and stage its launcher through the existing mechanism.
It uses the approved, hash-checked public resource
archive from `build-resources-20261106` in `1281504089-cell/kaixin-k12-tutor`.
That asset must remain readable to the workflow token. The source identity comes
from the reconstruction manifest; it is not inferred from GitHub Latest.

Only the candidate gets a temporary signing identity. No production private key,
API key, student workspace or learning database is required. The candidate
contains Python, Node, frontend assets and offline models. The `.deb` declares
Ubuntu's native OCR, media, Cairo/Pango, TeX, font and Electron dependencies. It
contains no textbook seed. Installing through a package manager resolves those
dependencies and installs Electron's sandbox with root ownership; the application
runs as the logged-in user. No maintainer script removes learning data.

Remote CI runs shell checks/tests, boots the sealed frontend/backend, installs
the actual `.deb`, opens Electron under Xvfb, and checks startup, restart, service
shutdown and retention of a synthetic settings file. The `linux-desktop-arm64`
artifact contains the package, checksums, runtime public key/manifest, source
identity, resolved dependency lock and installed-app receipt. Failure logs are
kept separately. No tests or builds were run locally for this change, as requested.

To publish a successful candidate, run **Linux desktop (arm64) release** manually
with `publish=true`. A separate job downloads the exact validated artifact,
checks its hashes and creates a prerelease named
`linux-desktop-arm64-<run_id>-<run_attempt>` in the current repository. It neither
overwrites an existing release nor changes Latest or the Windows/Mac update
manifests. Stable Linux online updates, textbook delivery and physical student
hardware acceptance remain outside this candidate workflow.
