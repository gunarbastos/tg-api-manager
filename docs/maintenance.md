# Maintain a TGAM installation

## Check the service

Run `./tgam status`, `./tgam doctor` and `./tgam logs`. Check disk space, configured URL, proxy path, TLS trust, clock accuracy and port availability. A missing or mismatched encryption key requires the corresponding private backup. Never create a substitute key for an existing database.

## Backup and restore

Run `./tgam backup` to take a consistent backup during a brief interruption. Keep the password separate and copy the archive off the machine. Use `--plain` only on protected storage. Even database dumps can expose shared credentials. Keep external certificates, proxy and DNS configuration separately. Desktop records and source files are outside server backups.

For disaster recovery install the matching release on a clean host, initialize it, then run `./tgam restore FILE`. Confirm replacement only after checking the destination. Restore external TLS files and review the public URL before starting. Check health, sign-in, memberships, encrypted overrides, scripts, images and a known request. Update registered callbacks if the URL changes. Expired or revoked external grants may need authorization again.

The encrypted archive contains a logical PostgreSQL dump, the private 32-byte key, .env and VERSION. Restore checks all files and applies SQL in one transaction. It invalidates sessions and activation and reset links. A restore also rewinds saved recovery codes and identity links. Reissue codes and review accounts after a disaster. The old configuration is saved as restored-config.private while the destination keeps its own settings. Keep the previous backup until you verify both data and access. If the application stays stopped after an error inspect the logs and key before restarting. Check for interrupted operations before removing .operator-lock.

## Transfer one workspace

Use these commands on the installation host with administrator access to the deployment. Both installations must have matching schema versions. The destination needs an existing account for each source member, creator, history actor and owner of personal data. Verify account identities on both installations. To look up IDs, run `docker compose exec postgres psql -U postgres -d tgam -c 'SELECT id, username FROM users'`. The workspace ID is in its TGAM URL.

1. On the source run `./tgam workspace-export WORKSPACE_UUID`. Choose a unique transfer password. Copy the encrypted file from `backups/` and transmit the password separately.
2. On the destination create `accounts.json` with one verified mapping per user, for example `{"source-user-uuid":"destination-user-uuid"}`. Each destination account can appear once. Mapping a user transfers their membership, overrides, personal environments and server OAuth grants to that account.
3. Run `./tgam workspace-import FILE accounts.json`. Check the destination membership and send a test request. The source remains intact. Import preserves workspace and item IDs and rolls back on conflicts or missing mappings.

The transfer package includes shared and private workspace data. Anyone with the package and password can decrypt it. The destination reseals values with its own installation key. The source key, login accounts, sessions, Desktop grants and local history stay behind. The transfer runs in memory and supports up to 512 MiB of serialized data. Use installation backup and restore for full-server recovery.

## Upgrades

Retain the original installation directory and a verified backup. Run `./tgam upgrade ARCHIVE` with the matching SHA256SUMS alongside the archive. It stages the next distribution and takes a backup before migrating. If health fails, inspect logs before `./tgam rollback`. Restoring a backup discards subsequent changes. Never downgrade the application against a migrated database. PostgreSQL major upgrades require a separately tested logical migration.

Upgrades retain an encrypted pre-upgrade backup and the previous distribution under previous/. Archive that directory securely outside the installation before the next upgrade. Rollback needs the same backup password. Allow room for two sets of images and archives plus several copies of the dump during maintenance. A development checkout is not a packaged backup. A pre-package installation needs an operator-assisted move of the database and matching personal key into an isolated installation, with a rehearsal before cutover.

If upgrading an installation without an administrator, run `./tgam recover-admin` on the host and explicitly choose the existing user. Use the same local command to recover administrator access if locked out. Keep the recovery URL private.

## Remove

Stop the project with `./tgam stop`. Docker Compose down without volume deletion retains data. Keep the installation directory and backups for recovery. For deliberate permanent deletion verify the project and backup first, then run `docker compose down --volumes` in that installation only. Separately delete its private configuration and any unwanted backups. Do not prune other projects.
