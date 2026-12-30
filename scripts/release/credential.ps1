# Read, write or delete a generic credential in Windows Credential Manager, for the release scripts
# (scripts/release/signing.ts) and for the access key of other apps (LOCAL-API.md). The secret crosses the
# pipe as base64 of its UTF-8 bytes, so the console's code page never mangles it, and it never appears on a
# command line.
#
#   read    prints the secret, or exits with 2 when there is no such credential
#   write   reads the secret from stdin and saves it for this user on this PC only (it does not roam)
#   delete  removes the credential, or exits with 2 when there is none
param(
  [Parameter(Mandatory)][ValidateSet('read', 'write', 'delete')][string]$Action,
  [Parameter(Mandatory)][string]$Target
)
$ErrorActionPreference = 'Stop'

# The calls and their error codes stay in C#: PowerShell's own calls can overwrite the last Win32 error before
# a script gets to read it.
Add-Type -Namespace MasketteRelease -Name Credentials -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
private struct CREDENTIAL {
  public int Flags;
  public int Type;
  public string TargetName;
  public string Comment;
  public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
  public int CredentialBlobSize;
  public IntPtr CredentialBlob;
  public int Persist;
  public int AttributeCount;
  public IntPtr Attributes;
  public string TargetAlias;
  public string UserName;
}
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
private static extern bool CredReadW(string target, int type, int flags, out IntPtr credential);
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
private static extern bool CredWriteW(ref CREDENTIAL credential, int flags);
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
private static extern bool CredDeleteW(string target, int type, int flags);
[DllImport("advapi32.dll")]
private static extern void CredFree(IntPtr buffer);

private const int CRED_TYPE_GENERIC = 1;
private const int CRED_PERSIST_LOCAL_MACHINE = 2;

// Credentials added in Control Panel or with cmdkey hold UTF-16 text, and so do the ones written here.
public static int Read(string target, out string secret) {
  secret = null;
  IntPtr pointer;
  if (!CredReadW(target, CRED_TYPE_GENERIC, 0, out pointer)) return Marshal.GetLastWin32Error();
  try {
    var credential = (CREDENTIAL)Marshal.PtrToStructure(pointer, typeof(CREDENTIAL));
    secret = Marshal.PtrToStringUni(credential.CredentialBlob, credential.CredentialBlobSize / 2);
  } finally {
    CredFree(pointer);
  }
  return 0;
}

public static int Write(string target, string userName, string secret) {
  byte[] bytes = System.Text.Encoding.Unicode.GetBytes(secret);
  IntPtr blob = Marshal.AllocHGlobal(bytes.Length);
  try {
    Marshal.Copy(bytes, 0, blob, bytes.Length);
    var credential = new CREDENTIAL {
      Type = CRED_TYPE_GENERIC,
      TargetName = target,
      UserName = userName,
      CredentialBlobSize = bytes.Length,
      CredentialBlob = blob,
      Persist = CRED_PERSIST_LOCAL_MACHINE,
    };
    return CredWriteW(ref credential, 0) ? 0 : Marshal.GetLastWin32Error();
  } finally {
    Marshal.Copy(new byte[bytes.Length], 0, blob, bytes.Length);
    Marshal.FreeHGlobal(blob);
    Array.Clear(bytes, 0, bytes.Length);
  }
}

public static int Delete(string target) {
  return CredDeleteW(target, CRED_TYPE_GENERIC, 0) ? 0 : Marshal.GetLastWin32Error();
}
'@

$ERROR_NOT_FOUND = 1168
$api = [MasketteRelease.Credentials]

switch ($Action) {
  'read' {
    $secret = $null
    $code = $api::Read($Target, [ref]$secret)
    if ($code -eq $ERROR_NOT_FOUND) { exit 2 }
    if ($code -ne 0) { throw "CredRead failed with error $code" }
    [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($secret)))
  }
  'write' {
    $secret = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()))
    $code = $api::Write($Target, 'maskette', $secret)
    if ($code -ne 0) { throw "CredWrite failed with error $code" }
  }
  'delete' {
    $code = $api::Delete($Target)
    if ($code -eq $ERROR_NOT_FOUND) { exit 2 }
    if ($code -ne 0) { throw "CredDelete failed with error $code" }
  }
}
