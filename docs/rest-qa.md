# REST web client browser checklist

Use the running multi-user installation and the supplied credentials.
Use separate browser profiles for Alice and Bob, since tabs in one profile
share a login. Allow a few seconds for saved edits to appear in another
window. Use fictional values throughout. The included echo target returns
everything you send. Work on copies to preserve the examples.

## First request

1. Sign in as Alice. Open **Empty Workspace** and check the first-collection
   action. Return to **Shared Workspace**. Look for **Store API**, **Products**
   and **Execution checks**. Open **Workspace overview** to see ownership and
   the existing workspace editor.
2. Select **Development**. Open **Products → Find products**. Expect turquoise
   **QUERY** just below GET in the method list. Check the literal URL
   `{{baseUrl}}/products` and the JSON filters under **Body**.
3. Click **Send**. Expect HTTP 200, elapsed time and bytes. In the response,
   verify `executionHost` is `server`, `method` is `QUERY`, the URL is `/products` and the body contains
   the books filter, inStock, name sort and limit 20. Check the echoed headers.

   | Header                          | Expected value       |
   | ------------------------------- | -------------------- |
   | content-type                    | application/json     |
   | x-client                        | tgam-web             |
   | x-region                        | south                |
   | authorization                   | Bearer example-token |
   | x-debug and TGAM session cookie | absent               |

4. Compare **Body**, **Raw** and response **Headers**. Expect the response
   header `X-TGAM-Test: echo`. Copy the raw response and paste into an
   unsaved text body to check copying. Discard the scratch tab.
5. Choose **No environment** and send again. The token becomes `demo-only`.
   Send **Login**. Expect a POST with form body `username=alice`, X-Client
   and no Authorization. Select **Development** again.

## Resizing the editor

1. After sending **Find products**, select the request **Body** tab and
   response **Raw** tab. Edit the request without saving. Switch between
   **Side by side** and **Top and bottom** beside the environment selector.
   Expect the draft, response and selected tabs to stay intact. The request
   appears first in both orientations.
2. Drag the Collections divider, the request/response divider and the line
   above Server and Timeout. Expect live resizing, independent scrolling and
   usable minimum dimensions. Both text areas should fill their panes.
3. Choose different proportions in each orientation. Switch back and forth,
   discard the test draft, reopen the request and refresh. Send again. Expect
   the preferred orientation, separate proportions, sidebar width and footer
   height to return. Open another workspace in the same browser as Alice and
   check the preferences there. Bob should have his own settings.
4. In side-by-side mode, widen Collections until the editor stacks automatically.
   Narrow Collections again. Expect the previous side-by-side ratio to return.
5. Focus a divider with Tab and use the matching arrow keys, Home or End.
   Double-click or press Enter to reset just that divider. Try these actions
   on all three dividers.

## Editing, ordering and persistence

1. Choose **New → Collection**. Try saving without a name, then with
   `store api`. Expect an error in place and an intact draft. Save as
   `QA Sandbox` with a description. Add a folder via its **···** menu, then
   a nested folder. Try a duplicate sibling name with different capitalization.
2. Create a request inside the nested folder. Expect GET, a blank URL and
   that location. Enter `{{baseUrl}}/echo?tag=a&tag=b&flag&empty=&q=a%20b`.
   Add a row description, disable the second tag, then change a value in
   **Params**. Expect the URL to update, preserving the bare flag, empty
   assignment and untouched encoding. Send before saving. Compare the echo.
3. Name the request and use Ctrl/Cmd+S. Bookmark the URL. Change the body
   to JSON and try invalid text. Format JSON should be disabled. Expect
   no syntax warning or empty warning row beneath the text area.
   Format valid JSON, switch methods and return. Expect the original source
   to survive. Try Text, XML and URL-encoded form and check the echoed body.
   Set Content-Type explicitly in Headers. Try each method with Ctrl/Cmd+Enter.
   HEAD should return status and headers with an empty body.
4. Open a second request, then reopen the first. Expect a single tab for it
   with the draft preserved. Try closing, switching workspaces and signing out
   with edits. Cancel should keep edits, Discard should remove them and Save
   should persist them. Try browser reload with an edit and cancel the native
   warning. Refresh a saved link to verify restoration without response history.
5. Duplicate **Find products**. Edit its copy and use **Move to…** while
   modified. Choose **Save** in the prompt. Move it to QA Sandbox, reorder
   with drag and drop, then refresh its bookmark. Check order and retained
   ID. The original should remain unchanged. The moved copy now inherits
   from QA Sandbox. Select Development to supply baseUrl. Verify that the old
   inherited X-Region and Authorization are gone. Moving a parent into a
   descendant must be unavailable or rejected.

## Inheritance and private values

1. On a copy in Products open **Headers**. Override X-Region using different
   capitalization and add another copy of the same header. Send and inspect
   `rawHeaders` for both local values. Remove both rows to restore inheritance.
   Suppress X-Region and send, then remove the suppression and send again.
2. Try **No Auth**, **Basic**, **API key** in a header and query, then
   **Inherit**. Use fictional credentials. Expect one effective generated
   credential in the selected location. Return to inherited Bearer.
3. Duplicate Development, edit its token and select the duplicate in one
   browser tab. Keep Development in another. Sending should reflect each
   tab's selection. Use `{{missing}}` in the URL to check that a missing
   variable blocks Send and identifies the key without losing the draft.
4. Define a test variable in **Workspace variables**, QA Sandbox, a folder,
   and an environment. Reference it in a request body in that folder.
   Disable each higher-priority row and save. Expect environment, folder,
   collection and workspace values in that order.
5. In Alice's **Personal overrides**, select Development, save `token` with
   a fictional value and send Find products. Expect that value in the echo
   and masking in the dialog. Sign out and back in. Select Development again
   and verify persistence. Bob should still see `example-token` and no Alice
   override. Delete the override and the duplicate environment.

## Collaboration and access

1. Open the same saved sandbox request as Alice and Bob. Save an edit as Bob.
   Alice's clean editor should refresh. Edit locally as Alice, then save
   another change as Bob. Alice's draft should survive with a conflict warning.
   A stale Save must fail. Try **Save as copy** and save under a different
   name. Repeat the conflict and choose **Reload** to see Bob's saved version.
2. As Bob, create, edit, move and delete a temporary request and an empty
   folder. Collection deletion, populated folder deletion and editing Shared
   Workspace details should be unavailable. Check Alice's private workspace
   link as Bob and a shared request bookmark as Charlie. Expect **Workspace
   unavailable**. Charlie begins with no workspaces.
3. As Alice, inspect the QA Sandbox deletion confirmation. Verify folder
   and request counts and cancel. Confirm once ready to clean up. The subtree
   should disappear in both profiles and its saved links should be unavailable.

## Execution failures

- **Redirect** should finish at `/echo`. **Blocked** should show HTTP 307 and its Location without contacting the new origin. A draft targeting `http://127.0.0.1:9082/` should be blocked by
  the default private destination policy.
- **Error** returns HTTP 422 with a readable body. Try
  the echo URL with `https` instead of `http` in a draft to see a transport error against the
  plain HTTP fixture. No previous response should remain on that tab.
- **Slow** should cancel with **Cancel**, time out at one second and succeed
  at the default 30 seconds. Cancellation cannot undo work a target already
  performed.
