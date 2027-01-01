# Developing Maskette

How to run Maskette from source, build it, and publish a release.
For installing and using the app, see the [README](README.md).

## Requirements

- Node.js 26 and pnpm. With [mise](https://mise.jdx.dev/), `mise install` sets up both from `mise.toml`; pnpm then switches itself to the version in `packageManager` (`package.json`)
- Rust (stable, 1.90 or later)
- The [Tauri prerequisites](https://tauri.app/start/prerequisites/) for
  your OS. On Windows: Microsoft C++ Build Tools ("Desktop development with
  C++") and WebView2.

## Running it

```bash
pnpm install
pnpm dev            # opens the Maskette window (tauri dev)
```

`pnpm dev` keeps its data in the same folder as the installed app
(`%APPDATA%\app.maskette`). Debug builds use the folder in the
`MASKETTE_DATA_DIR` environment variable instead when it is set; a folder
that does not exist yet tries a first launch, the only time the sample
project (`src-tauri/sample/`) is added. The sample comes in the system's
language; debug builds take `MASKETTE_SAMPLE_LOCALE` (`en`, `ja` or `zh-CN`)
instead when it is set.

Starting Maskette again brings the open window to the front instead of
opening a second one (`src-tauri/src/single_instance.rs`): each copy keeps the
projects in memory and saves them whole, so two on one data folder would lose
each other's changes. A debug build counts as an app of its own, and so does
one on another `MASKETTE_DATA_DIR`, so they run beside the installed app and
each other. Without `MASKETTE_DATA_DIR`, `pnpm dev` still shares the installed
app's folder: do not change the same project in both at once.

With “Control from other apps” on, debug builds listen on port 26276 rather
than 26275, so they can run beside the installed app
([LOCAL-API.md](LOCAL-API.md)). API keys are in the same credential store for
both: “Reset all to defaults” in a debug build removes the installed app's
keys too.

## Other scripts

| Script | What it does |
| --- | --- |
| `pnpm typecheck` | Type-check the Node scripts in `scripts/` and every workspace package, tests included |
| `pnpm test` | Run the tests of the Node scripts (`node --test`) and the frontend (Vitest) |
| `pnpm notices` | Write the third-party notices for a build: every Rust crate, npm package, model, font and installer part that ships, with its license text (`frontend/public/third-party-notices.json` and `.txt`, not committed). Stops if a license is not one `scripts/notices/licenses.ts` accepts. `pnpm bundle` runs it first |
| `pnpm vrt` | Screenshot the main screens in every language at the default and the smallest window size, compare them with `frontend/vrt/__screenshots__`, and check that no text or control overflows its box (Playwright; the API is answered by fixtures). The first run needs `pnpm --filter maskette-frontend exec playwright install chromium` |
| `pnpm vrt:update` | Accept the current screenshots as the new baselines; look at the changed images before committing them |
| `pnpm screenshots` | Take the README screenshots (`.github/readme/`) from the real app: for each language (or the ones given, such as `pnpm screenshots ja`), start `pnpm dev` on an empty data folder with the sample in that language, open its versions in the window over the DevTools protocol, and save WebP files. Windows only; run it from PowerShell |
| `pnpm build` | Build the frontend into `frontend/dist` |
| `pnpm cargo:check` | `cargo check` the Tauri crate |
| `pnpm bundle` | Write the third-party notices, build the Windows installer, NSIS `-setup.exe` (`tauri build`), sign it for the updater, and copy it to `release/` with the `latest.json` that installed copies read and the notices as text. Needs the signing key (below) |
| `pnpm bundle:local` | Build the installers for the OS you are on (the NSIS `-setup.exe` on Windows, a `.dmg` on macOS, a `.deb` on Linux) without the updater's files, so no signing key is needed. For trying a build on your own PC. The workflow `bundle-other-os.yml`, started by hand, runs it on macOS and Linux |
| `pnpm install:local` | Build the app from this checkout and install it over the installed copy, to use a fix before it is released. Windows only. It needs no signing key and leaves `release/` alone. If Maskette is open, it waits until you close it; the data stays, and the app opens when it is done. The settings page shows its version as the next patch with the commit, such as `0.1.7-local.g1a2b3c4`, so the app offers the next release as an update, but not the one you already had. Run it from PowerShell |
| `pnpm release:password` | Save the password of the updater's signing key in Windows Credential Manager, for you on this PC only, after checking it against the key, so that `pnpm bundle` signs without asking. Any program that runs as you can read it back, so the key is then as safe as your Windows account. `--delete` removes it |
| `pnpm release:copy` | Copy the latest built installer to `release/` again (Cargo may build outside the repository); `--notes <file>` puts release notes into `latest.json` |
| `pnpm release:notes` | Draft the release notes for the version in `tauri.conf.json` into `release/notes-<version>.txt`: the `feat:` commits since the last release under "New" and the `fix:` commits under "Fixes". With something under "New", it also leaves a line to write in Japanese and in Chinese. `--since <ref>` starts after another tag or commit; `--force` drafts over an existing file |
| `pnpm release:publish` | Publish the signed build, with the macOS and Linux builds of `bundle-other-os.yml`, as a GitHub release, after checking them, then wait until installed copies can find it (below) |
| `pnpm models:watch` | Look at OpenRouter's model lists for new models that could do one of the app's roles, and for a default model that costs more, has an end date or is gone. It calls no model and needs no key. The workflow `model-watch.yml` runs it every Monday and opens an issue for what no earlier issue has said |
| `pnpm lint` | Biome check |

## Releasing an update

Installed copies of Maskette read
`latest.json` from the latest GitHub release
(`plugins.updater.endpoints` in `src-tauri/tauri.conf.json`) and accept only
installers signed with the key whose public half is `plugins.updater.pubkey`.

1. Raise `version` in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`,
   run `cargo update --workspace --offline` in `src-tauri` so that
   `Cargo.lock` agrees (CI builds with `--locked`), commit, and push `main`.
   Then run `bundle-other-os.yml` (Bundle (macOS, Linux)) on it, which
   builds the `.dmg` and the `.deb`; `check-macos.yml` and `check-linux.yml`
   try them as users would.
2. `pnpm bundle`. It signs with the private key at `~/.tauri/maskette.key`,
   or with `TAURI_SIGNING_PRIVATE_KEY` (the path to the key, or its contents)
   when that is set. The key's password is `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
   when that is set, or else the one `pnpm release:password` saved; without
   either, the Tauri CLI asks for it. A `.env` file does not work for these.
3. Draft the release notes with `pnpm release:notes`, read and edit
   `release/notes-<version>.txt` (they are shown as they are in the app's
   update dialog and on the release page; the first release has no earlier
   tag, so its draft only asks you to write them). A release with something
   new also says it in short in Japanese and Chinese; have the wording of all
   three languages reviewed before publishing. Then run
   `pnpm release:publish --notes release/notes-<version>.txt`. It refuses
   notes that still have a line starting with `TODO:`, writes
   `latest.json`, checks that the two versions agree, that `main` is pushed
   and committed, that the installer was built after the last commit to the
   app and that its signature checks out with `plugins.updater.pubkey`, and
   that the newest successful run of `bundle-other-os.yml` on a commit with
   the same app holds this version's `.dmg` and `.deb`. Then
   it shows what it will publish and asks before it creates the GitHub
   release `v<version>` with the installer, its `.sig`, `latest.json`, the
   `.dmg`, the `.deb` and each system's third-party notices
   (`third-party-notices-<system>.txt`) (through `gh`). `--dry-run` stops before
   publishing. Downloading the `.dmg` and the `.deb` takes a minute or more
   each; they are kept in `release/other-os/` and used again the next time, as
   long as they come from the same build.
4. After publishing, `pnpm release:publish` deletes the Windows installers in
   `release/` and in Cargo's build folder (`release/bundle/nsis` under Cargo's
   target directory) that are older than the last three versions (they stay on
   their GitHub releases; the notes stay in `release/` too). Then it waits (up
   to 15 minutes) until `latest.json` at the updater's endpoint names the new
   version, and says how long that took. GitHub can take a while to point the latest release
   at it, and until then installed copies keep finding the previous version,
   so try the update from an installed copy after that.

## Layout

- `frontend/` — the UI and the image editor (Vite, React, pixi.js,
  onnxruntime-web, MediaPipe)
- `src-tauri/` — the desktop shell and the local API, in Rust (Tauri, axum)
- `src-tauri/sample/` — the sample project, an unzipped `.maskette` file
