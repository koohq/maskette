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

## Deleting a reference image

You can delete references one at a time if you added them by mistake or want
to replace them. In “Images” on the left, press the trash button at the top
right of the image. This cannot be undone. Images already generated and the
original file on your PC are kept.

- To delete the image tagged “Front”, set another image to “Front” first. If
  it is the only reference, you can delete it directly.
- If the image was already analyzed, the previous analysis results are no
  longer used. The assistant analyzes the remaining references again before it
  generates the next image (the analysis may incur a charge).

## Comparing with the original art

Before you approve a design or a head shell front view, you can check it
against your references. Press “Compare” next to the approve button in the
chat: a reference and the generated image appear side by side, with the faces
at about the same size, measured by the distance between the eyes. “Compare”
above the canvas does the same for the version you have open, also after it
was approved.

- “Eyes” zooms in on both eyes. Small differences, such as the shape of the
  pupils, the eyelids or where the highlights sit, only show up close.
- Drag to move and use the wheel to zoom. Both images move together.
- A tilted face in a reference is rotated so that both eyes are level. Turn
  off “Level the eyes” to see the art as it was drawn.
- If no face is found, or the sizes do not match, turn off “Move together”
  and move one image on its own.

The comparison runs on your PC and costs nothing.

## Approving an earlier version

If you like an earlier image better than the redrawn one, open that version
under “Images” on the left and press “Approve design” or “Approve front view”
in the list. The next image (the head shell front view or the four-view
sheet) is made from the version you approved.

You can still change your mind after approving another version. Maskette asks
you to confirm first, then makes a new front view or four-view sheet from the
newly approved version (generating an image may incur a charge). The images you
already have are kept.

## When the eyes do not match the art

The generated head shell front view sometimes gets the eyes wrong: the irises
come out more vivid than in the art, or eyes narrowed in a smile in the art
come out open. You can then redraw only the eyes with “Local gen” in the
editor.

1. In “Images” on the left, open a version of the front view, then choose
   “Local gen” at the far left.
2. Press “Both eyes”. It paints both eyes as one connected area, including the
   upper and lower lashes and the outer corners, and avoids the brows and the
   nose where it can.
   - Adjust the area with “Extra margin” or the numbers in “Left”, “Top”,
     “Width” and “Height”, and touch it up with the brush and the eraser.
     Painting both eyes together, a little generously, gives a cleaner result
     than painting each eye small.
   - When “Both eyes” is grayed out, or to change another spot such as a hair
     ornament, enter numbers or paint with the brush.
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
   pick the character's original art (front), then press the “Local
   Generate” button at the bottom of the left panel. Do not pick a picture
   cropped to the eyes alone (it gets pasted in as drawn, in the art's
   style).

The redrawn picture appears as a new version in the assistant panel on the
right. The iris color may not match the art in one go. If that happens, run
Local gen again, or add the color in words, such as “grayish green”. Note
that Local gen may also make the reflections in the eyes smaller.

By default, the eyes in the front view have white, window-shaped reflections,
as in photos of real masks. If you do not want them, turn off “Add window
reflections to the mask's eyes” under “Image backend” in Settings, save, and
then generate the front view.

If you change the “Model” under “Image backend” in Settings, other
differences may show up, such as vertically long pupils or a gray shadow
under the whites of the eyes. Fix them the same way, writing what to change.

To fix one spot, use Local gen in the editor rather than asking the chat to
revise the front view. Nothing outside the painted area changes. A revision
in the chat redraws the whole picture, so besides what you asked for, the
background color or the face's position and size may shift a little.

## Matching the hair color to the design

In the generated head shell front view, the hair sometimes comes out redder
or more vivid than in the design. Open a version of the front view and press
“Match hair color” at the top right: Maskette brings the hair color close to
the design and saves the result as a new version. The original version stays,
so you can compare the two. There is no image generation charge.

It adjusts the color that covers most of the hair. Parts in another color,
such as inner color or tips, can be matched as described next.

## Matching the color of the eyes, ornaments and other parts

When the eyes, lashes or ornaments come out in another color than in the
design, open a version of the front view and press “Match part colors” (the
eyedropper) at the top right. The design appears on the left and the front
view on the right. There is no image generation charge.

1. On the design, click the color you want.
2. On the front view, paint the part to change. Only colors similar to the
   one your stroke starts on will change, so paint a little over the edge.
3. Adjust “Color match” and “Brightness match” while watching the result. The
   higher the value, the closer the part gets to the color you picked. If a
   neighboring part changes too, lower “Color range”; if some of the painted
   part does not change, raise it. To change another part, start again from
   step 1.
4. Press “Save as new version”. The original version stays.

One color is matched at a time. If a part has several colors, match them one
after another. Matching the color does not bring back a missing pattern or
shape; use Local gen in the editor for that.

## Using an image edited in another app

You can fix details such as the corners of the eyes or a hair ornament in a
paint app and import the result as a new version. There is no image generation
charge.

1. In “Images” on the left, open the version you want to fix and save it with
   the download button at the top right.
2. Edit the image in your paint app and save it as PNG, JPEG or WebP. Keep the
   image the same size in pixels; otherwise the “Maskette AI generated” label
   at the bottom left may show up twice.
3. Back in Maskette, open the original version, press the import button (the
   upward arrow) to the right of the “Versions” heading in the list on the
   left, and choose the edited image.
4. Check that the dialog shows the name of the original version, such as
   design-1, and press “Import”.

The imported image becomes a new version of the same kind as the one that was
open (a design stays a design), and you can compare and approve it like any
other version. The original version stays. Transparent areas become white.

## Eye close-up

The eyes are small in the head shell front view, so their design can be hard
to read.

After you approve the head shell front view and the four-view sheet is made,
the assistant asks whether to make an eye close-up too. If you ask for it, it
redraws both eyes and brows of the approved front view, large and clear
(generating an image may incur a charge). You can also ask for it in the chat:
“Make an eye close-up.”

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

## Controlling Maskette from another app

Another app on the same PC, such as Claude Code or a script of your own, can
create projects, add reference images, send chat messages, and import and
save images. This is off by default.

1. In Settings, under “Control from other apps”, check “Allow other apps to
   control Maskette”. An access key appears. It is shown only once.
2. For an AI agent such as Claude Code, press “Copy instructions for an AI
   agent” and paste them into the agent's chat. The agent reads the guide on
   how to control Maskette and helps you save the access key.
3. For a script of your own, copy the access key and save it where the
   script can read it.

- An app that has the key can read the images and the latest messages of
  every project, and sending chat messages may cost money. Give the key only
  to apps you trust.
- Each message from another app generates at most one image.
- Approving designs and front views, changing settings, and deleting projects
  or images are done in Maskette's own window. Other apps cannot read your
  API keys.
- Only apps on the same PC can connect. Web pages and other PCs cannot.
- When you do not need it, clear the checkbox. If the key may have leaked,
  press “Create a new key”; the old key will stop working.

[LOCAL-API.md](LOCAL-API.md) explains what other apps can do and how. AI
agents read the same guide from Maskette itself.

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
About Maskette → Third-party licenses. The few such files kept in this
repository are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

To build Maskette from source, see [DEVELOPMENT.md](DEVELOPMENT.md).
