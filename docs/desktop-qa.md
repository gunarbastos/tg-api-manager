# Desktop and browser walkthrough

Use the two running development installations and the matching fixture
accounts from the local handoff. Use only fictional data. The echo service
reflects what it receives, including authorization. Keep the original sample
requests intact and save experiments as copies.

## Connect and compare

1. Launch the Linux executable. Connect to the first installation by **web**
   URL. Give the profile a name. Sign in as Alice. Expect **Remember me for
   30 days** to be checked. In a separate browser open the same URL. Expect
   the browser checkbox to start unchecked. Without Remember me the session
   lasts at most 24 hours. With it, the fixed limit is 30 days.
2. In each client open **Shared Workspace → Store API → Products → Find
   products** and select **Development**. The lower area shows **Desktop**
   or **Server**. Send using Ctrl+Enter. Check HTTP 200, method QUERY,
   `/products`, the books filter, JSON Content-Type, X-Region south and the
   inherited Bearer example-token. Expect no browser Origin or TGAM session
   cookie in the echo.
3. Check `executionHost` in the response. The browser shows `server`,
   Linux shows `desktop` and the Windows guest fixture shows `windows`.
   Both clients use the same loopback URL. Each marker comes from the
   actual responding process. Windows needs a reachable installation and
   its own running guest echo. The isolated Windows engineering fixture is
   temporary.
4. Add two enabled headers of the same name to the draft. Check both
   values under `rawHeaders`. Switch to explicit OPTIONS, then back to
   QUERY. Sending never saves a change. Discard the test edits.
5. Use **Personal overrides** for a fictional Development `token`. Send
   again. Alice should see the override in the echo from either client.
   Bob should still get example-token. Remove the override.
6. Under **Execution checks**, send **Slow** and switch tabs to send
   **Error**. Expect HTTP 422 with its body. Cancel Slow, then set a
   one-second timeout and send again. Expect separate cancellation and
   timeout outcomes. Only the timeout requires acknowledgement. **Redirect** reaches /echo and **Blocked** shows HTTP 307 and stops before changing origin.
7. Use the [Payload Lab](payload-qa.md) to compare the same definition on both clients.

## TLS controls

Verification starts enabled. On the primary installation use the supplied
self-signed HTTPS echo URL in an unsaved QUERY. Expect a certificate error.
Select **Ignore** on this tab and send again. Expect the echo response with Ignore still selected. Another tab should still verify. Restore **Inherit**.

Open **Settings → Security** from the account menu. Change the TLS default. Check the
other client as the same user after a refresh interval. On the Store API
collection explicitly select Verify, then on Products select Ignore. The
closest folder wins. Hover the control for the inherited source. An explicit
request-tab choice wins over all three. Restore inheritance and enable
verification in Settings. These controls apply only to targets. Never send
sensitive information while verification is disabled.

## Workspaces and installations

1. Use the collection menu's **Open in new tab** twice. Use **+** to select
   another workspace. Switch between all three tabs. Each has its own
   editor tabs, selection and results. Try the two layouts and resize the
   dividers. Ctrl+W closes the current editor. A modified editor must
   offer to save, discard or cancel.
2. Edit a shared copy without saving. Save another change to it in the
   browser. Expect a conflict and preservation of your local draft. Verify
   **Save as copy** or **Reload**. See the [browser regression checklist](rest-qa.md).
3. Open the server menu and add the second installation. Choose **New
   window**. Use the second installation's credentials. The first window
   retains its work. History, local recovery and personal settings are
   independent. Check that switching to an already open installation
   focuses its window. Change the remembered window choice in Settings.
4. Rename the second profile. Editing its endpoint requires confirmation
   and a new sign-in. Test only with disposable profiles because changing
   or removing the endpoint deletes its local data. Remote definitions
   remain. An unavailable address should offer **Retry** and **Manage
   servers**. A live connection interruption keeps open drafts and offers
   retry. Returning online should never resend or resave automatically.
5. Sign out of one window. Expect the browser and other installation to
   remain signed in. Reopen the app to check the last selected installation.
   An offline desktop logout clears local access and warns if the server
   could not confirm revocation.

## Recovery and history

- Leave an unsaved change in an existing request and a named new draft.
  Wait at least two seconds. End only the test application unexpectedly
  and reopen it. Sign in if necessary. Choose the drafts to recover. The
  restored changes remain local until explicitly saved. No secret-store
  access means memory-only operation. Check Retry on the toast, then
  let it expire and open History. Restore access and retry without
  restarting. Check that open drafts survive and any older drafts can
  be recovered before another checkpoint.
- By default a normal exit prompts for unsaved changes. Enable **Preserve
  unsaved drafts when exiting** in Settings and repeat. Expect restored
  drafts without automatic saves. Clean saved tabs reopen by default.
- Check **History** after a successful request and a failure. Inspect the
  original template and response, open the original or create a new draft.
  Test deleting one entry, clearing a workspace, and clearing account history
  in Settings. Check that drafts survive. The starting limits are 30 days,
  1,000 entries and 500 MiB. Test a small entry limit with disposable history
  and restore it afterward. Turning history off stops new entries.

For authorization, follow the [OAuth checklist](oauth-qa.md).

For pre-request and post-response scripts, follow the [Scripting Lab](scripting-qa.md).

Live syntax diagnostics, offline synchronization, automatic
updates, SOAP and import/export are outside this milestone.
