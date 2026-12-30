# Security policy

## Reporting a vulnerability

Please do not report security problems in public issues. Report them
privately instead, from
[Report a vulnerability](https://github.com/koohq/maskette/security/advisories/new)
(the “Security” tab of this repository). You may write in English, Japanese
or Chinese.

Please include the Maskette version (Settings → App updates), what you did
and what happened. Do not include API keys, Maskette's access key or other
secrets. If an API key may have leaked, first revoke it with the service that
issued it. If the access key may have leaked, create a new one under “Control
from other apps” in Settings.

You will get a reply as soon as possible. After a fix is released, the
report may be published as a security advisory.

## What to report

For example:

- Another program or a website using Maskette's local API, which listens on
  `127.0.0.1` and accepts only the app's own requests
- With “Control from other apps” turned on (it is off by default): using it
  without the access key, from a website or from another PC, or using the key
  to approve a version, change settings, delete something or read an API key
  ([LOCAL-API.md](LOCAL-API.md) describes what the key is meant to allow)
- API keys leaving Windows Credential Manager: in a file, a log, an exported
  project or a request to a service other than the one the key is for
- Maskette installing an update without a valid signature
- A project file (`.maskette` or `.vkp`) that, when imported, writes outside
  Maskette's data folder or runs code

Problems in an AI service, Codex CLI or Claude Code themselves belong with
those services.

## Supported versions

Fixes go into the latest release only. Update from Settings → App updates.

## 日本語

脆弱性を見つけた場合は、公開の Issue ではなく [Report a vulnerability](https://github.com/koohq/maskette/security/advisories/new)（リポジトリの「Security」タブ）から非公開で報告してください。日本語でも報告できます。

報告には Maskette のバージョン（設定の「アプリの更新」で確認できます）と再現手順を記載してください。API キーやアクセスキーなどの機密情報は含めないでください。API キーが漏えいした可能性がある場合は、先に発行元のサービスでキーを無効にしてください。アクセスキーの場合は、設定の「外部アプリからの操作」で作り直してください。

修正は最新版でのみ提供します。

## 中文

安全问题请不要发在公开的 Issue 里，请通过 [Report a vulnerability](https://github.com/koohq/maskette/security/advisories/new)（本仓库的“Security”标签页）私下报告，可以用中文填写。请写明 Maskette 的版本（设置中的“应用更新”）、你的操作步骤以及发生的情况。请不要附上 API Key、访问密钥等机密信息。如果 API Key 可能已经泄露，请先在对应的服务中将其停用。如果访问密钥可能已经泄露，请在设置的“外部应用控制”中重新生成。修复只会加入最新版本。
