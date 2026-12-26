# OAuth Playground

Use the credentials and installation URLs in the local handoff. Everything
runs locally. The provider accounts and TGAM accounts are independent.
You can use the same instructions in a browser or in the Linux executable.

## Try a protected QUERY

1. Connect to the **web** URL, sign in to TGAM as Alice, and open
   **Shared Workspace → OAuth Playground → User consent → QUERY · User consent**.
   Start with **No environment**. Open **Authorization** and scroll within
   the pane if needed. Keep **Inherit**.
2. Open **Personal credentials**. For these local fixtures only, enable
   **Allow HTTP for development**. Leave certificate verification on and
   the secret blank. Choose **Save privately**. Repeat for each new example
   and execution location. The browser smoke test may already have enabled
   HTTP for Alice in the first three examples.
3. Choose **Get token**. Sign in as **olivia** on the separate provider page
   and choose **Allow**. Return to TGAM. Expect **Authorized**, an expiry
   countdown and the **products.read** scope. The draft stays open.
4. Choose **Send** and approve the loopback HTTP warning. Expect HTTP 200,
   method QUERY, the original books filter, JSON Content-Type and X-Region
   south. Both `executionHost` and `issuedBy` should be `desktop` in Tauri
   and `server` in the browser. The echoed authorization is redacted.
   The inherited OAuth selection still applies after the pre-request script.
   Check `x-script-host` against `executionHost` and **Results** for the
   passing post-response test.
5. Choose **Refresh** and send again. Expect the generation to increase by
   one. **Details** requires an explicit reveal. It hides the token again
   after 30 seconds. Copy only disposable tokens to a trusted clipboard.
6. Open **Reject once (401)** in the same folder. Each confirmed POST
   returns HTTP 401. Two deliberate sends increase the counter by one
   between them. TGAM never automatically resends.

## More checks

| Action                                                              | Expected result                                                                                                                                          |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replace the token and choose Deny, or cancel in TGAM before consent | A distinct failure or cancellation. The previous grant remains usable.                                                                                   |
| Replace and approve as daniel                                       | The next response identifies daniel.                                                                                                                     |
| Revoke                                                              | The fixture invalidates the token family. Get a new token to send.                                                                                       |
| Remove                                                              | TGAM forgets the grant without contacting the provider.                                                                                                  |
| Inventory service                                                   | Enter the supplied service secret privately. Get token works without a login page. Expect identity inventory. A wrong secret gives invalid_client.       |
| Device code                                                         | Copy the displayed code to the verification page, log in and approve. TGAM polls until approval, denial, cancellation or expiry.                         |
| Short lifetime                                                      | Wait over six seconds. Manual Send warns and returns 401. Enable automatic refresh and send again. Expect 200 and the next generation.                   |
| Insufficient scope and Invalid scope                                | The first grants a token but the API returns 403. The second fails at acquisition with invalid_scope.                                                    |
| Switch environment, account, installation or execution location     | No token follows you. Switching back restores the matching persisted grant.                                                                              |
| Change the request to No Auth without saving                        | Sending to the protected endpoint returns 401. Reverting to Inherit restores the folder setting.                                                         |
| Set an unrelated origin under collection Settings and save          | Send warns about an unfamiliar destination. An explicit empty folder list disables this warning. The HTTP warning remains. Revert the shared test edits. |

## Boundaries

This fixture uses disposable HTTP services on loopback. It cannot establish
compatibility with every provider, browser policy, VPN or corporate CA.
The database and desktop vault can retain grants across restarts. The test
provider keeps its tokens in memory, so use **Replace token** after a
provider restart. A crashed client may leave an attempt until expiry.
Revocation targets the refresh token when available, otherwise the access
token. External providers determine which related tokens remain valid.
See [development](development.md#oauth-configuration-and-development-tests)
for repeatable test setup.

## Migrating collections and environments

Import the collection and its environments together. Review which collection
or folder owns each environment and choose **Web**, **Desktop** or **Both**
for the incoming client ID. Select the environment before opening an inherited
request. Check the client ID and resolved endpoints in **Personal credentials**.
Supply any required client secret privately on each execution host. Register
the TGAM callback before using authorization code or implicit. Choose **Get token** and
then **Send**.

| Source                          | What TGAM can use                                                                                                                                                                                 | What needs attention                                                                                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native 1.0–1.3                  | Shared configurations, references and both registrations. Older files default to Bearer access tokens and refresh at the token endpoint.                                                          | Private grants and client secrets stay on the execution host.                                                                                                                         |
| Postman 2.0 and 2.1             | Authorization code with or without PKCE, password, implicit, client credentials, manual tokens, access or ID token, prefix, header or query placement, refresh URL and phase-specific parameters. | Verify custom parameter placement and client authentication. Export selects one registration and its authorization URL.                                                               |
| Requestly 1.0.0 and 1.1.0       | Legacy stores and typed configurations. Authorization code with or without PKCE, implicit, password, client credentials, manual tokens, prefix, token selection and additional parameters.        | Export targets 1.0.0 or 1.1.0. Review client authentication. Separate refresh URLs, custom verifier, token placement in URLs and advanced query/header rows cannot be represented.    |
| Swagger 2.0 and OpenAPI 3.0–3.2 | A single OAuth scheme and flow maps the required scopes for code, password, implicit or client credentials. Device authorization requires 3.2.                                                    | Supply the client registration. Code defaults to S256. Alternatives, multiple flows and combined requirements remain documentation with a warning. TGAM publishes OpenAPI 3.1 or 3.2. |

The comparison uses the [Postman guide](https://learning.postman.com/docs/use/send-requests/authorization/oauth-20),
[collection schema](https://schema.postman.com/collection/json/v2.1.0/draft-07/collection.json),
[Requestly guide](https://docs.requestly.com/api-client/send-api-request/authorization/oauth2),
[Requestly CLI 1.1.0](https://www.npmjs.com/package/@requestly/cli) and
[OpenAPI 3.2](https://spec.openapis.org/oas/v3.2.0.html#oauth-flows-object).
The tests use synthetic examples. Neither vendor's desktop file writer or
reader has been independently verified. Treat device flow in vendor files as
metadata until the receiving application demonstrates polling.

- **Manual token** stores the pasted token privately. There is no automatic refresh.
- **Authorization prefix** defaults to Bearer. Clear it to send the token alone.
- **ID token** sends the provider's ID token only if returned. Use it only where the target expects that token. Missing ID tokens fail acquisition or refresh.
- **Advanced settings** accepts a separate refresh URL and additional query, form and header rows. Common headers apply to both exchange and refresh. Keep private values out of all shared fields, including custom parameters.
- In **Security schemes**, preview **Use request OAuth settings**. Check each public endpoint and scope before adding the scheme. Edit the publication separately if the API supports additional scopes or uses different public URLs.
- **Credential variables** accepts single references such as `{{service_secret}}`, `{{login}}` and `{{verifier}}`. The client uses workspace, collection, folder and selected environment values in that order, with later definitions taking precedence. A personal OAuth credential overrides the corresponding variable. Shared environment values remain visible and exportable according to their existing settings. Review those values and scripts separately.
- Literal client secrets, passwords, usernames, verifiers and cached tokens are excluded from shared OAuth definitions. Supply literals in **Personal credentials** or **Paste token**. A provider may require a different registration for each host. TGAM opens browser consent externally and uses its own callback even if the file names a vendor callback or embedded browser.
- **Authorization Code (PKCE)** defaults to S256 and a fresh verifier. Plain sends the verifier in the authorization URL. Use **Authorization Code** for servers without PKCE. Leave **State (shared)** empty to generate state for each attempt. If supplied, state is shared configuration and appears in the browser URL.
- **Implicit** receives the access token in the redirect fragment. **Password Credentials** sends the login directly to the token endpoint. A refresh token returned by a password exchange can be renewed normally.
- **Query parameter** replaces existing `access_token` entries while preserving unrelated query fields. Servers and proxies may log the URL. New configurations default to an Authorization header.
- **Client authentication** supports public clients, HTTP Basic and form credentials. An export that omits the client method needs review. TGAM assumes Basic for client credentials or when a secret is supplied. Review the import notices for omitted provider parameters and unrecognized grant types. Use Native for both registrations, destination settings, revocation URLs and all custom parameters.

The browser and Linux desktop smoke tests import synthetic collections and
exercise a protected endpoint with inherited credentials. They check both
vendor service configurations with ID tokens, a custom prefix and environment
resolution, password with query placement, implicit, code without PKCE,
and plain PKCE using a personal or variable verifier. The stack suite also
checks separate exchange and refresh destinations, query, header and form
rows, token isolation, rejected replacement and variable-backed manual tokens.
