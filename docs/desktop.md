# TGAM Desktop

## Install

Verify the archive, extract it into a directory you own and keep both executables together. On x86-64 Linux use the generic build (Debian 12 baseline, glibc 2.36, GTK 3, WebKitGTK 4.1, libcurl, OpenSSL, D-Bus and Secret Service). The Nobara build requires the release machine's CPU features and system libraries. Run ./tgam. On Nobara prefer the matching native archive. The generic Debian-linked binary may warn about missing libcurl symbol version metadata on other distributions. Windows 10 or later x64 needs WebView2 Evergreen and Windows Credential Manager. Launch tgam.exe. The executables are unsigned.

## Connect

Enter the installation's public web URL including its prefix. Desktop sends requests from your machine. Browser requests originate on the server. Both require a TGAM connection. A locked or missing credential service limits persistence. The per-user application directory is com.gunarbastos.tg-api-manager under XDG_DATA_HOME (normally ~/.local/share) or Windows Roaming AppData. Clients check protocol compatibility before sign-in. Use matching releases and update both sides when changing protocols. Profiles and record identifiers are local metadata. Encrypted records also require OS keyring material.

## Account security

Generate and store the password recovery code securely. To enable 2FA, confirm the current password, scan the QR code, verify a fresh six-digit code and store the ten single-use backup codes separately. Each new password or provider login then needs a second factor. Password reset leaves 2FA enabled. If you lose your phone, enter a backup code or contact the administrator.

## Backup

Close other windows and save drafts. In Account security & administration → Backup choose a strong unique password and create an encrypted file. Restore only a trusted backup for the same installation URL and signed-in account. Matching records are overwritten. Each encrypted record is limited to 128 MiB. Keep the old data until you verify the restored records. Desktop history, stored authorizations, preferences, remembered bindings and recovery snapshots are included. Transfer original files separately, rebind changed paths and renew expired grants. Sessions, MCP permissions and registrations must be established separately. Native JSON exports cover definitions and cannot recover accounts or local history.

## MCP and updates

MCP is optional. Enable it under MCP → Access, review permissions and register each host under Agents. Close TGAM and replace the extracted directory as a unit. Review managed companion updates before restarting the host session. Never mix companions from different versions. Remove each host registration and disable MCP before uninstalling. Removing the binary directory leaves local data. Use Remove server to deliberately remove a profile and associated local records before deleting app data. Keep backups independently.
