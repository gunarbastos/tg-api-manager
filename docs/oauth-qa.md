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
