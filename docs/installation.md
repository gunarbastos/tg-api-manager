# Install TGAM on Linux

Allow two CPU cores, 2 GiB RAM and 20 GiB free for one person. Start with two to four cores, 4 GiB and 40 GiB for five people. These are estimates. Allow additional space for backups and large transfers.

## Prepare

Install Docker Engine with Compose, Bash, tar, gzip and coreutils on Linux x86-64. Give the operator Docker access. This is a privileged account. Verify the server archive against SHA256SUMS obtained from a trusted release, extract it to a private directory and enter the extracted directory. The archive includes the application and PostgreSQL images. It can be installed offline after those host prerequisites are available.

## First start

Run `./tgam init`. Select local, proxy or direct HTTPS, then the host port and public URL including any deployment path. For example, use local, 8080 and http://127.0.0.1:8080/tgam for a private trial. For a reverse proxy, choose proxy, 8080, https://api.example.org/tgam and 127.0.0.1. Bind to a specific reachable IPv4 address for direct remote access. For direct TLS place the certificate chain and key in tls/cert.pem and tls/key.pem and ensure they are readable by container UID 1000. Run `./tgam start`. Read the one-time setup key using `./tgam setup-key`. Open the public URL and create your administrator account with a password of 15–128 characters. Keep the private configuration directory protected.

## Networking

Local HTTP is for loopback. A remote installation requires HTTPS. For proxy mode forward the original path including prefix and query string to TGAM. Preserve Origin, Authorization, cookies, X-TGAM headers, all HTTP methods including QUERY with bodies, streaming uploads, responses and disconnects. Disable request buffering, response caching and sensitive request logging. Allow the configured upload limit and timeouts including staging and scripting. Forwarded host and protocol headers are ignored. Give installations separate origins. PostgreSQL has no host port.

Run `./tgam configure` to change settings and restart. Web requests use the server network. TGAM_ALLOW_PUBLIC defaults to true. TGAM_PRIVATE_TARGETS permits exact comma-separated host:port pairs on private networks. TGAM_OIDC_PRIVATE_TARGETS separately controls private identity endpoints. All resolved addresses must be permitted. Link-local and known metadata addresses remain blocked. Restrict egress with your firewall. Never grant access to host administration services. Default request and response limits are 2048 MiB each. TGAM_TEMP_MIB defaults to 8192 shared across transfers. Use TGAM_REQUEST_MIB and TGAM_RESPONSE_MIB for overrides.

## Files and checks

See docs/config.example inside the server archive for example network and resource settings. Keep .env private. Initialization creates unique database credentials and a Compose project name. Preserve these values throughout the installation. Add optional network and limit settings there, then run `./tgam start` to recreate changed services. For private certificate authorities put the trusted PEM chain in tls/ca.pem and restart. Use an operator-owned directory, restrict the key to container UID 1000 and renew the certificate externally. Restart after renewal. No automated certificate service is included.

The public URL plus /api/health returns the running version and database state. If startup fails inspect `./tgam logs`. For database connection errors check the project, original .env and volume identity. For TLS errors verify hostname, chain, permissions and clock. A 403 during sign-in can indicate an Origin mismatch. A failed migration requires the matching original SQL and an intact backup. Never edit the migration history to force startup.

## Accounts

Open Account security & administration, then Administration. Create a username, share its activation link privately and let the recipient choose a password. Links expire after 30 minutes. Owners add active usernames from Manage members in workspace overview. Removing a member deletes their private overrides, TLS settings and web grants for that workspace. Verify identity before issuing reset links or clearing a lost authenticator.

## Optional OpenID Connect

Use the Google preset or enter a provider key, name and trusted HTTPS issuer. Register the displayed callback URL verbatim at the provider as a web application and enter the client ID and secret. Enable and save. Each user signs in locally first, chooses Link in Account security and enters the one-time browser code only in the originating TGAM window. The same handoff is used at sign-in. Email never creates or links an account. Keep local access for emergencies. Changing the issuer or client requires a new provider. Removing a provider deletes its links.
