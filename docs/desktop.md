# TGAM Desktop

## Install

Verify the archive, extract it into a directory you own and keep both executables together. On x86-64 Linux use the generic build (Debian 12 baseline, glibc 2.36, GTK 3, WebKitGTK 4.1, libcurl, OpenSSL, D-Bus and Secret Service). The Nobara build requires the release machine's CPU features and system libraries. Run ./tgam. On Nobara prefer the matching native archive. The generic Debian-linked binary may warn about missing libcurl symbol version metadata on other distributions. Windows 10 or later x64 needs WebView2 Evergreen and Windows Credential Manager. Launch tgam.exe. The Linux and Windows executables are unsigned.

## macOS 13 or later

Verify the macOS universal ZIP and extract it. Move the entire `TG API Manager.app` to Applications. It includes both Apple Silicon and Intel code and a matching MCP companion in `Contents/MacOS`. Open the app and add the installation URL. The app uses the login Keychain for remembered session tokens and local encryption keys and opens OAuth links in the default browser.

The local build has an ad hoc signature. It has no Developer ID or notarization. Gatekeeper may prevent it from opening. Native testing is pending. On a Mac, check the signature with `codesign --verify --deep --strict --verbose=2 "/Applications/TG API Manager.app"`. Check first account setup, sign-in, session restoration after quitting, logout, encrypted history, OAuth, native requests and the MCP companion on both architectures.

### Apple Passwords

The web sign-in and setup forms use browser AutoFill hints. The standard desktop package supports manual sign-in and Remember me. Its ad hoc signature cannot enable the domain-specific Passwords picker.

A separate provisioned build for a single deployment can set `TGAM_MACOS_AUTOFILL_URL` at compile time to the exact canonical HTTPS installation URL, including any prefix and without a trailing slash. The signed app must have exactly one `webcredentials:<hostname>` Associated Domains entry. The site must serve the matching app identifier in `webcredentials.apps` at `https://<hostname>/.well-known/apple-app-site-association`. See [Apple’s associated domains guide](https://developer.apple.com/documentation/xcode/supporting-associated-domains). The self-hosted release build clears the setting. Never distribute signing credentials with an archive.

On an eligible build, click the empty username field or **Passwords…**, select an account, then choose **Sign in**. Only the username goes to the form. The native client holds the password for one login attempt for up to two minutes. Test cancellation, manual entry, account mismatch during reauthentication and separation between profiles. The picker must be absent for every other URL.

## Connect

Enter the installation's public web URL including its prefix. Desktop sends requests from your machine. Browser requests originate on the server. Both require a TGAM connection. A locked or missing credential service limits persistence. The per-user application directory is com.gunarbastos.tg-api-manager under XDG_DATA_HOME (normally ~/.local/share) or Windows Roaming AppData. Clients check protocol compatibility before sign-in. Use matching releases and update both sides when changing protocols. Profiles and record identifiers are local metadata. Encrypted records also require OS keyring material.

## Account security

Generate and store the password recovery code securely. To enable 2FA, confirm the current password, scan the QR code, verify a fresh six-digit code and store the ten single-use backup codes separately. Each new password or provider login then needs a second factor. Password reset leaves 2FA enabled. If you lose your phone, enter a backup code or contact the administrator.

## Backup

Close other windows and save drafts. In Account security & administration → Backup choose a strong unique password and create an encrypted file. Restore only a trusted backup for the same installation URL and signed-in account. Matching records are overwritten. Each encrypted record is limited to 128 MiB. Keep the old data until you verify the restored records. Desktop history, stored authorizations, preferences, remembered bindings and recovery snapshots are included. Transfer original files separately, rebind changed paths and renew expired grants. Sessions, MCP permissions and registrations must be established separately. Native JSON exports cover definitions and cannot recover accounts or local history.

## MCP and updates

MCP is optional. Open **Settings → MCP → Access**, review permissions, check **Enable MCP** and choose **Save settings**. Register each host under **Agents**. Close TGAM and replace the extracted directory as a unit. Review managed companion updates before restarting the host session. Never mix companions from different versions. Remove each host registration and disable MCP before uninstalling. Removing the binary directory leaves local data. Use Remove server to deliberately remove a profile and associated local records before deleting app data. Keep backups independently.

## Languages

Before sign-in, TGAM follows your system or browser language. Use the language button at the top right to switch. After sign-in, changes apply to your account across web and desktop. In **Settings → General → Language**, choose a separate language for the scripting reference, signature help and completion descriptions, or let them follow the application.
