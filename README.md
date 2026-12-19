# Maskette

**Maskette — 着ぐるみマスクのデザインツール**\
**Maskette · Kigurumi 头壳设计工具**

[日本語](README.ja.md) · [简体中文](README.zh-CN.md)

Maskette is a desktop app for designing kigurumi masks from character art.
Give it reference pictures of a character, and its design assistant helps
you work out a character design, then a head shell front view, a four-view
sheet (front, three-quarter, side and back), an eye close-up, and design
notes that put the shapes and colors into words.
Every image can be adjusted by hand in the built-in editor, and each result
is kept in the project's version history.

![The sample project: the head shell front view in the editor, and the four-view sheet in the assistant panel](.github/readme/workspace-en.webp)

## System requirements

- One of these systems:
  - Windows 10 / 11 (64-bit)
  - macOS on a Mac with Apple silicon
  - Linux on x64: Ubuntu 22.04 or later, Debian 12 or later, or a
    distribution based on them
- One of these for the AI (see “Setting up the AI”):
  - An API key for an AI service (such as OpenRouter)
  - Codex CLI or Claude Code, signed in with a paid ChatGPT or Claude plan

## Installing

### Windows

1. Download `Maskette_<version>_x64-setup.exe` from the
   [latest release](https://github.com/koohq/maskette/releases/latest) and run it.
2. If you see “Windows protected your PC”, choose “More info” → “Run anyway”.
   Maskette is not code-signed yet, so Windows shows this warning.
3. Follow the installer. You do not need administrator rights: Maskette is
   installed for your Windows user only.
   If the PC does not have the WebView2 runtime (the Microsoft component that
   draws the app's screens), the installer adds it, which needs an internet
   connection.

When a new version is out, Maskette says so above the project list when it
starts. Press “Update”: Maskette closes, installs the new version and opens
again when it is done. You can also check from “App updates” in Settings,
where you can turn off the check at startup. Your projects and settings stay
as they are.

If the app cannot update itself, run the new `setup.exe` the same way. When it says “Already
Installed”, press “Next”. The uninstaller then opens: leave “Delete the
application data” unchecked, press “Uninstall”, and press “Close” when it
finishes. You are back in the installer, so carry on installing. Your
projects stay as they are.

### macOS

1. Download `Maskette_<version>_aarch64.dmg` from the
   [latest release](https://github.com/koohq/maskette/releases/latest) and open it.
2. In the window that opens, drag Maskette onto the Applications folder on
   the right.
3. Open Maskette from the Applications folder.
   Maskette is not notarized by Apple yet, so the first time you open it,
   macOS shows a warning and does not open it. Open it like this:
   - On macOS 15 or later: press “Done”, open System Settings → Privacy &
     Security, and press “Open Anyway” near the bottom. Press “Open Anyway”
     again in the dialog that follows, and enter your login password or use
     Touch ID.
   - On macOS 14 or earlier: close the warning, Control-click Maskette and
     choose “Open”, then press “Open” again in the dialog.

When a new version is out, Maskette says so above the project list when it
starts. The macOS version cannot update itself: download the new version
from the releases page, quit Maskette, and drag the new one onto the
Applications folder as when installing, choosing “Replace”. If macOS shows
the warning again, open it as you did the first time. If you have saved API
keys, the first launch after an update asks for your keychain password: enter
your login password and press “Always Allow”. If it asks again, do the same
each time. Your projects and settings stay as they are.

### Linux

Maskette comes as a .deb package for Ubuntu, Debian and the distributions
based on them. Download `Maskette_<version>_amd64.deb` from the
[latest release](https://github.com/koohq/maskette/releases/latest), then
run `sudo apt install ./Maskette_<version>_amd64.deb` in a terminal in the
folder you downloaded it to, with `<version>` as in the file's name.

When a new version is out, Maskette says so above the project list when it
starts. The Linux version cannot update itself: download the new .deb from
the releases page and install it the same way. Your projects and settings
stay as they are.

### The sample project

The first time you start Maskette, the project list has one sample project.
You can open it in the editor or export it without setting up the AI. You
can delete it if you do not need it; a deleted sample does not come back.

## Setting up the AI

First open Settings (the gear icon at the top right), choose the AI service
to use, and enter its API key.

- The simplest way is an [OpenRouter](https://openrouter.ai/) API key. With
  the default settings, enter it as the “OpenRouter API key” under “Chat
  assistant LLM” and save; reference analysis and image generation then use
  the same key. You pay OpenRouter for what you use.
- API keys are stored in your system's credential store (Windows
  Credential Manager, macOS Keychain, or a Secret Service such as GNOME
  Keyring or KWallet on Linux).
- You can also use a CLI signed in with a paid ChatGPT or Claude plan. Codex
  CLI works for the chat, reference analysis and image generation; Claude
  Code works for the chat and reference analysis. To use only a paid ChatGPT
  plan, choose “Codex CLI” in “Chat assistant LLM”, “Reference analysis LLM”
  and “Image backend” (no API key needed). Respect each service's terms of
  use, and use it only on your own PC, for yourself.

## When the eyes do not match the art

The generated head shell front view sometimes gets the eyes wrong: the irises
come out more vivid than in the art, or eyes narrowed in a smile in the art
come out open. You can then redraw only the eyes with “Local gen” in the
editor.

1. In “Images” on the left, open a version of the front view, then choose
   “Local gen” at the far left.
2. With the brush, paint both eyes as one connected area, including the upper
   and lower lashes and the outer corners. Do not paint the brows or the
   nose. Painting both eyes together, a little generously, gives a cleaner
   result than painting each eye small.
3. In “Describe the change”, write what to change and what to keep.
   - To match the iris color to the art: “Change only the iris color to
     match the character art in the reference (no more vivid than the art).
     Keep the pupil shape, eye size, position, expression, lashes and
     highlights.”
   - To make narrowed, smiling eyes: “Make the eyes narrowed, smiling eyes
     like the character art in the reference, with the upper lids covering
     the top of the irises. Curve the upper lids in an arc and lift the lower
     lids slightly. Keep the pupil shape, iris color, eye position and lash
     color.”
     “Narrow the eyes” alone tends to give half-closed eyes with straight
     upper lids, so describe the arc of the upper lids and the lift of the
     lower lids too.
4. Under “Reference image (optional)”, use “Choose an existing reference” to
   pick the character's original art (front), then press “Submit to AI to
   redo only this area”. Do not pick a picture cropped to the eyes alone
   (it gets pasted in as drawn, in the art's style).

The redrawn picture appears as a new version in the assistant panel on the
right. The iris color may not match the art in one go. If that happens, run
Local gen again, or add the color in words, such as “grayish green”. Note
that Local gen may also make the reflections in the eyes smaller.

If you change the “Model” under “Image backend” in Settings, other
differences may show up, such as vertically long pupils or a gray shadow
under the whites of the eyes. Fix them the same way, writing what to change.

To fix one spot, use Local gen in the editor rather than asking the chat to
revise the front view. Nothing outside the painted area changes. A revision
in the chat redraws the whole picture, so besides what you asked for, the
background color or the face's position and size may shift a little.

## Eye close-up

The eyes are small in the head shell front view, so their design can be hard
to read.

After you approve the head shell front view and the four-view sheet is made,
the assistant asks whether to make an eye close-up too. If you ask for it, it
redraws both eyes and brows of the approved front view, large and clear (one
image generation). You can also ask for it in the chat: “Make an eye
close-up.”

![The sample's eye close-up in the editor and in the assistant panel](.github/readme/eye-closeup-en.webp)

- The eye close-up is made from the approved front view. To change the eyes,
  first fix the front view and approve it again, then make the eye close-up
  again.
- The AI fills in details the small front view does not show (the shape of
  the highlights, the lash tips and so on). Compare it with the front view
  before you use it.

## Design notes

Pictures generated by AI can differ a little in the eyes or hairstyle from
one picture to the next. Design notes put into words the shapes and colors
the pictures alone may not get across.

After the eye close-up (or after you say you do not want one), the assistant
asks whether to write design notes too. If you ask for them, the AI used for
reference analysis reads the approved front view, the four-view sheet and
the eye close-up, and puts the shapes and colors of the eyes, brows, mouth,
skin, hair, ears and accessories into words (one analysis). You can also ask
for them in the chat: “Write design notes.”

![The sample's design notes, shown as a card in the assistant panel](.github/readme/design-notes-en.webp)

- The design notes appear as a card in the chat. Use “Copy” to paste them
  into another app, or “Save as text” to save them as a file.
- Left and right are as seen when looking at the front view (the viewer's
  left and right). Fixed sentences are added on which picture comes first
  when the pictures disagree, and on colors looking different on screen and
  in real life.
- Tell the chat what is wrong, or what you would like to add (such as “I
  want the star hair clips to be removable”), and it rewrites the notes.
  Ask for them “in Japanese” or “in Chinese” to get them in that language.
- The design notes are the AI's reading of the pictures. Compare them with
  the pictures before you use them. If you approve the front view again,
  have the design notes rewritten too.

## Where your data is kept

- Projects and images are saved in this folder:
  - Windows: `%APPDATA%\app.maskette`
  - macOS: `~/Library/Application Support/app.maskette`
  - Linux: `~/.local/share/app.maskette`
- In the project list, choose “Export .maskette” from a project's “…” menu
  to write the project to one file, and bring it into another PC with
  “Import project”. You can also import `.vkp` files exported from Visual
  Studio Kigurumi (`.maskette` files cannot be opened in Visual Studio
  Kigurumi).

## What Maskette sends, and where

Maskette sends no usage statistics or crash reports, to the developer or
anyone else. It connects to the internet only for these:

- **The AI services you choose.** When you chat, analyze reference pictures,
  or generate or redraw an image, Maskette sends what that step needs to the
  service chosen for it in Settings: the conversation, the reference
  pictures, the generated pictures the step works from, and Maskette's
  instructions to the AI. OpenRouter passes them on to the company that runs
  the model (such as Google or OpenAI), and Codex CLI and Claude Code send
  them to OpenAI and Anthropic. How each service handles them is set by its
  own terms and privacy policy. Each API key is sent only to the service it
  was entered for. With OpenRouter, Settings also reads OpenRouter's list of
  models and prices.
- **GitHub, for updates.** At startup (unless you turn this off under “App
  updates” in Settings) and when you press “Check now”, Maskette reads a
  small file (`latest.json`) from the latest release on GitHub. When you
  press “Update” in the Windows version, it downloads the installer from
  there. As with any
  website, GitHub receives your IP address and the like.
- **Microsoft, when installing on Windows.** On a PC without the WebView2
  runtime, the installer downloads it from Microsoft.

## Uninstalling

To delete the saved API keys too, press “Reset all to defaults” in
Maskette's Settings before uninstalling (this also resets your other
settings).

### Windows

Uninstall Maskette from Windows Settings → Apps.
To delete your projects too, check “Delete the application data” in the
uninstaller.

### macOS

Move Maskette from the Applications folder to the Trash.
To delete your projects too, delete the folder
`~/Library/Application Support/app.maskette` (open it with Go → Go to
Folder in the Finder).

### Linux

Run `sudo apt remove maskette` in a terminal.
To delete your projects too, delete the folder `~/.local/share/app.maskette`
(`.local` is hidden; Ctrl+H shows hidden folders in most file managers).

## Credits

Maskette is based on
[Visual Studio Kigurumi](https://github.com/ElysiaRealm0019/Visual-Studio-Kigurumi)
(VSK) by [ElysiaRealm0019](https://github.com/ElysiaRealm0019), which is
based on [KigCraft](https://github.com/icyqwq/KigCraft) by SeaRabbit / 海兔
([icyqwq](https://github.com/icyqwq)). Thanks to both projects.

Like them, Maskette is licensed under GPL-3.0-or-later: anyone may use,
change and share it under the GPL's terms. See [LICENSE](LICENSE), which
also records what Maskette changed.

Maskette also includes software and data that others made, under their own
licenses (MIT, Apache-2.0 and others). The app lists them under Settings →
About Maskette → Third-party licenses, and each release attaches the list
for each system as `third-party-notices-windows.txt`,
`third-party-notices-macos.txt` and `third-party-notices-linux.txt`. The few
such files kept in this repository are
listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Development

Requirements:

- Node.js 26 and pnpm. With [mise](https://mise.jdx.dev/), `mise install` sets up both from `mise.toml`; pnpm then switches itself to the version in `packageManager` (`package.json`)
- Rust (stable, 1.90 or later)
- The [Tauri prerequisites](https://tauri.app/start/prerequisites/) for
  your OS. On Windows: Microsoft C++ Build Tools ("Desktop development with
  C++") and WebView2.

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

Other scripts:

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
| `pnpm release:password` | Save the password of the updater's signing key in Windows Credential Manager, for you on this PC only, after checking it against the key, so that `pnpm bundle` signs without asking. Any program that runs as you can read it back, so the key is then as safe as your Windows account. `--delete` removes it |
| `pnpm release:copy` | Copy the latest built installer to `release/` again (Cargo may build outside the repository); `--notes <file>` puts release notes into `latest.json` |
| `pnpm release:notes` | Draft the release notes for the version in `tauri.conf.json` into `release/notes-<version>.txt`: the `feat:` commits since the last release under "New" and the `fix:` commits under "Fixes". `--since <ref>` starts after another tag or commit; `--force` drafts over an existing file |
| `pnpm release:publish` | Publish the signed build, with the macOS and Linux builds of `bundle-other-os.yml`, as a GitHub release, after checking them, then wait until installed copies can find it (below) |
| `pnpm lint` | Biome check |

Releasing an update: installed copies of Maskette read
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
   tag, so its draft only asks you to write them), and run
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
   publishing.
4. After publishing, `pnpm release:publish` waits (up to 15 minutes) until
   `latest.json` at the updater's endpoint names the new version, and says
   how long that took. GitHub can take a while to point the latest release
   at it, and until then installed copies keep finding the previous version,
   so try the update from an installed copy after that.

Layout:

- `frontend/` — the UI and the image editor (Vite, React, pixi.js,
  onnxruntime-web, MediaPipe)
- `src-tauri/` — the desktop shell and the local API, in Rust (Tauri, axum)
- `src-tauri/sample/` — the sample project, an unzipped `.maskette` file
