# Contributing to TGAM

Start with [AGENTS.md](AGENTS.md) and the [development guide](docs/development.md). Branch from local develop in an isolated task worktree. Keep one development Compose project per task with private ports, volumes, credentials and fixtures. Add tests and update the shared contracts and documentation alongside changes. Follow the existing commit convention and include the tracker number.

Use TypeScript, explicit SQL migrations and exact approved dependency versions. Run `npm ci`, `npm run dev:up`, `npm run check` and `npm run test:stack`. For browser, headless desktop and MCP tests, follow the fixture and private-display instructions in the development guide. The owner handles functional QA and commit approval.

## Integration and dependencies

Use `task/<description>` for one approved unit. Squash approved changes into develop. The owner decides when tested develop reaches main. New dependencies and updates need prior approval with exact versions, purpose, license, install scripts, alternatives, security implications, distribution impact, maintenance and cost. Never run automatic dependency updates or apply npm audit fix without review. Use Prettier and Rustfmt for formatting. ESLint, strict TypeScript and Clippy target correctness without arbitrary length or complexity rules.

## Local releases

The release commands only write local files and run local builds and tests. The release host for the complete set is x86-64 Nobara 44 with Tauri prerequisites, Rust, Node 26, npm, Bash, GNU tar, gzip, curl, sha256sum, OpenSSL, binutils, Docker and Compose. Install the browser validation target with `rustup target add wasm32-unknown-unknown`. Use the existing cargo-xwin 0.25.0 with the x86_64-pc-windows-msvc Rust target, LLVM tools and a licensed SDK cache in XWIN_CACHE_DIR. A separate Windows cross-toolchain can be selected with TGAM_WINDOWS_PATH, TGAM_WINDOWS_RUSTUP_HOME, TGAM_WINDOWS_RUSTUP_TOOLCHAIN and TGAM_WINDOWS_XWIN_CACHE_DIR. These apply only to Windows.

For macOS, supply a local SDK in `SDKROOT`, both Rust targets (`aarch64-apple-darwin` and `x86_64-apple-darwin`), Clang, LLVM ar, lipo and objdump, ld64.lld, rcodesign and zip. Alternatively set `TGAM_MACOS_TOOLS` to a private directory with `MacOSX.sdk`, `rustup` (stable Linux toolchain plus both targets) and `tools/bin` with optional `tools/lib64`. The packaging script uses macOS 13 as its deployment target. It signs the universal companion before embedding its SHA-256 digest into each client slice, then signs the bundle ad hoc and checks that the companion is unchanged. No SDK files or Apple identities are packaged. Check the Mac archive on a real Mac when possible as described in [Desktop](docs/desktop.md).

Use an isolated multi-user development stack with its matching desktop echo process. Set CHROMIUM and XVFB if the programs are outside PATH. Never run against a personal installation. Prepare a baseline and rehearse the next version from the repository root.

```bash
npm run release:build -- --version 0.0.1-dev.2
npm run release -- --version 0.0.1-dev.3 --previous 0.0.1-dev.2
npm run release:verify -- --version 0.0.1-dev.3
```

Use fresh version directories. The build refuses to overwrite an existing one. To repeat verification use `release:test` with both version arguments. Use `release:qa -- --version X.Y.Z` with npm run to prepare another disposable installation. It leaves a private directory with paths and disposable credentials, a local provider and a populated backup. Clean up the disposable project and its named fixture container only after review. Check for a running process before removing stale locks under .tgam-private.

The requested version, defaulting to package.json, is applied to the staged npm and Cargo metadata, Tauri configuration, UI, API and guides. Use X.Y.Z or append -dev.N, -alpha.N, -beta.N or -rc.N. Choose the version before building. The production source directory excludes local configuration. The staging step includes untracked product files during development. Always inspect the worktree before a build. The manifest records the source digest, revision, dirty state, image identities and toolchain. Locked inputs and these records aid repeatability. Timestamps, the native CPU, package mirrors and toolchain updates can affect bytes.

Initial assembly needs npm, Cargo, GitHub build inputs, Docker image downloads and Debian and PostgreSQL source repositories. The existing QuickJS, WASI SDK and Swagger downloads use pinned checksums. The two package locks, Debian and PostgreSQL source checksum lists and pinned runtime image digests guard other inputs. Keep the licensed SDK private. A missing source or checksum mismatch blocks assembly. Rehearsal installation uses the embedded images with pulling disabled.

## Windows release candidate verification

Only `npm run release` and `npm run release:test` for a version ending in `-rc.N` run the Windows guest automatically. A missing or failed Windows result blocks RC review. `release:verify` checks saved evidence without starting the VM. Ordinary tasks, `npm run check`, build-only commands and stable releases never start it.

For a separate RC rehearsal before stamping a release, use `npm run release:rc:windows -- /path/to/candidate`. Supply the directory containing the built `tgam.exe` and its bound `tgam-mcp.exe` at the current checkout version. This checks that pair and the current source. It does not write a release report.

The Linux cross-build uses Perl, Make, Clang and LLVM tools to build static MSVC libraries from the checksummed `openssl-src` crate in the desktop lockfile. Its cache is under `windows-openssl` in the Cargo target directory or `.tgam-private`. Both executable import tables must be free of OpenSSL DLLs.

Set these variables on the release host outside the checkout. Use a dedicated, powered-off Windows 10 guest under `qemu:///system` with automatic sign-in, WebView2, DHCP and an authenticated private SMB share. The launcher uses `virsh`, ImageMagick 7 and the guest's Run dialog on a dark desktop with a US keyboard layout. It never opens a host display. The guest needs permission to run a Windows Node 26 executable from the share.

| Variable        | Value                                                    |
| --------------- | -------------------------------------------------------- |
| `TGAM_RC_VM`    | libvirt domain name                                      |
| `TGAM_RC_SHARE` | Absolute host path to the private share                  |
| `TGAM_RC_UNC`   | Matching guest path such as `\\host\share`               |
| `TGAM_RC_NODE`  | Absolute host path to the Windows x64 Node 26 executable |

The test starts a separate loopback-only Compose project and relays only its web port through the share. It checks candidate startup, XML and MCP, runs the native tests and exercises a debug WebView2 build with a disposable profile, local OAuth consent and all five MCP modes. Cleanup removes the test profiles, credentials, temporary files and Compose project and shuts down the guest. The harness refuses a running VM.

On Windows, WebView2 exposes `__TAURI_INTERNALS__` inside sandboxed visualization frames. Its presence alone does not establish whether native calls are authorized. The Windows check still requires the rendered value, an opaque origin and blocked access to the top document. Browser and Linux checks also require the Tauri global to be absent.

## Owner release checklist

Inspect release/VERSION, including the four desktop archives, offline server archive, companion source tar for third-party components, SBOM, notices, release notes, build manifest, SHA256SUMS and verification report. Check the reports against the exact source and artifacts again immediately before release. An integrity checksum requires an independently trusted copy. A local report is editable and provides no signature or remote attestation.

CI remains read-only validation on develop and main pushes and pull requests. It has no release job or tag trigger. The owner decides integration into main and creates and pushes tags separately. For manual publication require a clean tagged source, successful complete verification, owner QA, redistribution review and a checked asset inventory. Never distribute development builds. Missing, skipped, cancelled, failed, inconclusive or stale checks block release. With no tests prepare only a draft for owner review. An interrupted rehearsal requires rerunning verification. No result grants automatic publication.

For a future manual upload keep the release in draft until every asset has been downloaded and rechecked. Retry only missing matching assets. A conflicting asset or published release requires stopping for owner review. Keep the matching source archive accessible alongside the binaries. No registry or GitHub account is needed to install from a local copy.
