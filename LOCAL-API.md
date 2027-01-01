# Controlling Maskette from another app

Maskette is a desktop app for designing kigurumi masks from character art. A
project starts from reference images and goes on in a chat with Maskette's own
assistant: first a character design, then the mask's front view, then a
four-view sheet. The user approves the design and the front view before the
next step starts.

Another app on the same PC, such as Claude Code or a script of your own, can
do the repetitive parts of working with Maskette: create projects, add
reference images, send chat messages, track generation progress, and import
and save images. Looking at the results and approving them stays with you, in
Maskette's window.

This is off until you turn it on. While it is on, Maskette serves this guide
at `http://127.0.0.1:26275/`, so an AI agent can read it there.

## Turning it on

1. In Maskette, open Settings → “Control from other apps” and check “Allow
   other apps to control Maskette”. An access key appears. It is shown only
   this once; Maskette does not keep a copy that can be shown again.
2. For an AI agent such as Claude Code, press “Copy instructions for an AI
   agent” and paste them into the agent's chat. The agent reads this guide
   and helps you save the key.
3. For a script of your own, save the key yourself, as described below.

Give the key only to apps you trust. An app that has it can read every
project's images and latest messages, and can spend money by sending
messages. The key works only on this PC, while Maskette is running and the
setting is on. It stays the same after a restart.

- To stop for a while, clear the checkbox. Maskette stops listening at once;
  checking it again re-enables the same key (it is not shown again).
- If the key may have leaked, press “Create a new key”. The old key stops
  working for good.
- “Reset all to defaults” turns the setting off and deletes the key.

A generation that is already running goes on after you turn the setting off.
Stop it in Maskette's window.

## Saving the access key

Do not keep the key as plain text in a file, and do not paste it into a chat.
If the app has no place of its own for secrets, use the system's: Windows
Credential Manager, Keychain on macOS, or the Secret Service on Linux.

On Windows, save this script as `maskette-key.ps1`. It holds no secret, so an
agent can keep it in the folder of its skill. Run it by its full path from
anywhere else.

```powershell
# save: moves the access key from the clipboard to Windows Credential Manager
# read: prints the saved key, so take it into a variable
param([Parameter(Mandatory)][ValidateSet('save', 'read')][string]$Action)
$ErrorActionPreference = 'Stop'
$target = 'maskette-access-key'
Add-Type -Namespace Maskette -Name AccessKey -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
private struct Credential {
  public int Flags, Type;
  public string TargetName, Comment;
  public long LastWritten;
  public int BlobSize;
  public IntPtr Blob;
  public int Persist, AttributeCount;
  public IntPtr Attributes;
  public string TargetAlias, UserName;
}
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
private static extern bool CredReadW(string target, int type, int flags, out IntPtr credential);
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
private static extern bool CredWriteW(ref Credential credential, int flags);
public static string Read(string target) {
  IntPtr found;
  if (!CredReadW(target, 1, 0, out found)) throw new System.ComponentModel.Win32Exception();
  var credential = (Credential)Marshal.PtrToStructure(found, typeof(Credential));
  return Marshal.PtrToStringUni(credential.Blob, credential.BlobSize / 2);
}
public static void Save(string target, string key) {
  var credential = new Credential {
    Type = 1, TargetName = target, UserName = "maskette", Persist = 2,
    Blob = Marshal.StringToHGlobalUni(key), BlobSize = key.Length * 2
  };
  if (!CredWriteW(ref credential, 0)) throw new System.ComponentModel.Win32Exception();
}
'@
if ($Action -eq 'read') { return [Maskette.AccessKey]::Read($target) }
$key = "$(Get-Clipboard)".Trim()
if ($key -notmatch '^mk_[0-9a-f]+$') { throw 'The clipboard does not hold an access key.' }
[Maskette.AccessKey]::Save($target, $key)
Set-Clipboard -Value ' '
'Saved.'
```

Then, with Maskette's settings still open:

1. The user presses “Copy” next to the access key. If the key is no longer
   shown, “Create a new key” makes another one.
2. Run the script while the key is on the clipboard. It prints `Saved.`, not
   the key, and clears the clipboard:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File maskette-key.ps1 save
   ```

3. Check that the saved key works. In Git Bash:

   ```bash
   key=$(powershell -NoProfile -ExecutionPolicy Bypass -File maskette-key.ps1 read | tr -d '\r')
   curl -s -H "Authorization: Bearer $key" http://127.0.0.1:26275/v1/status
   ```

4. If the clipboard history (`Win + V`) is on, the user deletes the key from
   it.

After saving the script (if it is not already there), an agent starts with
step 3, as a key saved earlier may still work; if it does not, the agent goes
back to step 1. It does everything here except pressing the buttons and
clearing the history. It never asks for the key in the chat, never runs `read`
by itself, and never prints the key (for example with `echo` or `curl -v`), as
command output appears in the chat.

## Rules for callers

- The address is `http://127.0.0.1:26275`. Every request except `GET /`
  carries the header `Authorization: Bearer <access key>`. Requests from web
  pages are refused.
- **Only `POST /v1/projects/{id}/messages` can cost money.** It starts the
  assistant, which uses the AI services chosen in the settings. One message
  makes one image at most. Everything else is free.
- Requests that add something need a `request_id` you choose (up to 100
  letters, digits, `-`, `_` and `.`, starting with a letter or digit). If an
  answer gets lost, send the same request with the same `request_id` again:
  Maskette returns what the first one did, with `"repeated": true`, and does
  not run it twice. Use a new `request_id` for anything new, including trying
  again after a failure. Maskette never tries again by itself.
- Nothing here approves a design or a front view, changes a setting, reads an
  API key or deletes anything. Once another app has worked on a project, the
  assistant no longer approves on a chat message either, even the user's
  own. Ask the user to press the approve button in the window. Maskette then
  starts generating the next image (the front view or the four-view sheet) by
  itself, so do not send a message asking for it: that would make a
  duplicate, which may cost extra.
- Send text as UTF-8. On Windows, put JSON with non-ASCII text in a file
  (`--data-binary @message.json`), because shells may change the encoding of
  text on the command line.

## Example

In Git Bash, with the key saved by the script above. Keep the key in a
variable and out of logs.

```bash
api=http://127.0.0.1:26275/v1
key=$(powershell -NoProfile -ExecutionPolicy Bypass -File maskette-key.ps1 read | tr -d '\r')
auth="Authorization: Bearer $key"

# Is Maskette running, and is the key right?
curl -s -H "$auth" $api/status

# project.json: {"request_id": "chara-a", "title": "Character A", "locale": "ja"}
curl -s -H "$auth" -H "Content-Type: application/json" \
  --data-binary @project.json $api/projects
id=...   # project.id in the answer

# The reference images. The first one must be the front.
curl -s -H "$auth" -F request_id=ref-front -F kind=front \
  -F "file=@front.png" $api/projects/$id/references

# May cost money. message.json: {"request_id": "design-1", "text": "..."}
curl -s -H "$auth" -H "Content-Type: application/json" \
  --data-binary @message.json $api/projects/$id/messages

# Waits up to 60 seconds; repeat while "state" is "running".
curl -s -H "$auth" "$api/projects/$id/messages/design-1?wait=60"

# Save a version without the label, then import the edited file.
curl -s -H "$auth" -o design-1.png $api/projects/$id/versions/design-1/image
curl -s -H "$auth" -F request_id=fix-1 -F base_version=design-1 \
  -F "note=Fixed the eye color" -F "file=@fixed.png" $api/projects/$id/versions
```

## Requests

| Request | What it does |
|---|---|
| `GET /` | This guide, for the version that is running. The only request that needs no access key |
| `GET /v1/status` | The Maskette version, the limits, and the image settings: `image_generation.provider`, `.model` (`null` when the provider has no such setting) and `.eye_window_reflections` (“Add window reflections to the mask's eyes”) |
| `GET /v1/projects` | Every project, newest first: `id`, `title`, `created_at`, `running`, number of `versions` |
| `POST /v1/projects` | JSON `request_id`, `title` (up to 80 characters), optional `locale` for the assistant's replies (`ja`, `en`, `zh-CN`; the system's when left out) |
| `GET /v1/projects/{id}` | `references`, `missing_views` (the sides no reference shows, which the AI has to guess), `versions` (each with `current` and `approved`), `running`, `open_in_window` and `last_message` |
| `POST /v1/projects/{id}/references` | Form with `request_id`, `file` (PNG, JPEG or WebP, up to 64 MB) and optional `kind`: `front`, `side`, `back`, `expression`, `accessory` or `supplemental`. Without `kind`, the first image is the front and later ones are supplemental. Up to 8 per project |
| `PATCH /v1/projects/{id}/references/{reference_id}` | JSON `kind`. A new `front` turns the old one into `supplemental` |
| `POST /v1/projects/{id}/messages` | **May cost money.** JSON `request_id`, `text` (up to 4,000 characters; longer text is refused, not cut). Returns at once |
| `GET /v1/projects/{id}/messages/{request_id}` | How that message went. `?wait=SECONDS` (up to 60) answers as soon as it ends |
| `POST /v1/projects/{id}/cancel` | Stops the generation another app started, not one the user started or ran again. An image already being made may still be charged |
| `POST /v1/projects/{id}/versions` | Form with `request_id`, `file` (up to 20 MB), `base_version` (the version it was edited from) and optional `note`. Becomes the current version, like “Import” in the window. Keep the image size as it is |
| `GET /v1/projects/{id}/versions/{version_id}/image` | The image without the “Maskette AI generated” label |

A message's `state` is one of:

- `running`
- `finished`: read `versions` and `reply`. With no version, `reply` is
  usually a question from the assistant.
- `failed`: `error` has a `code` and a `message`. Versions may still have been
  made before the failure.
- `cancelled`: an image that was finished before the cancel is kept and named
  in `versions`.
- `interrupted`: Maskette was closed before it ended.

`steps` lists what the assistant has done so far, each with a `status` and a
`progress`.

Good to know:

- Line breaks and repeated spaces in a message become single spaces. `text`
  in the answer is what the assistant received.
- One project handles one message at a time (`project_running`). References
  cannot be added or retagged, and versions cannot be imported, meanwhile.
- With “Fix uneven eyes automatically” on and the project open in the window
  (`open_in_window`), a corrected copy (`"source": "auto_symmetry"`) may
  appear a few seconds after the message has finished.
- Results show up in Maskette's window right away, with “Sent by another app”
  above the message.

## Errors

Errors are JSON with a `detail`.

| Status | `detail` |
|---|---|
| no answer | Maskette is not running, or the setting is off |
| 400 | `request_id_required`, `request_id_invalid`, `title_required`, `title_too_long`, `locale_invalid`, `file_required`, `image_invalid`, `unsupported_image_type`, `invalid_reference_kind`, `front_reference_required`, `too_many_references`, `empty_message`, `message_too_long`, `wait_invalid`, `base_version_required`, `version_not_found` (as `base_version`), `image_too_large` |
| 401 | `access_key_rejected`: the key is missing, or a newer one has replaced it. Save the current key again, as described above |
| 403 | `web_pages_not_allowed`: the request has an `Origin` header or another host name |
| 404 | `not_found`, `project_not_found`, `reference_not_found`, `message_not_found`, `version_not_found`, `version_file_missing` |
| 405 | `method_not_allowed` |
| 409 | `project_running`; `request_id_reused`: that id belongs to a message with other text; `started_in_window`: only the user can stop what they started |
| 413 | `request_too_large` |
| 422 | The request is not the JSON or form described above |
