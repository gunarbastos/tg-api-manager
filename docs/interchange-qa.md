# Interchange Lab

Use the supplied sample directory and the running multi-user fixture.
Sign in as Alice and open Shared Workspace. Use Bob in a separate browser
profile for collaboration. In the standalone desktop app add the supplied
web origin as a server. Leave the active environment unset initially.

1. Import **01-lab.tgam.json**. Inspect Search and Find by category.
   Cancel. No collection should appear. Analyze it again, leave script
   activation off and apply. Six shared items include Lab OAuth.
2. Open Find by category. Send QUERY. The result should include a JSON
   books filter and the URL `/products/a%2Fb?tag=a&tag=b&flag&empty=`.
   The disabled debug row and X-Lab header should be absent. Expect
   `executionHost` to be `server` on web and `desktop` in the app. Send
   the same saved item from the other client. Enable the reviewed pre
   and post scripts and send again. Check X-Lab and the passing test.
3. Inspect the two child examples and the Examples tab. Capture a response.
   Confirm publication defaults to None. Save. In Swagger UI review Full
   for Books and None for Private sample. Preview the collection. Expect
   QUERY, GET and Filter. Internal notes, private response and the protected
   request must be absent. Try GET /echo and cancel the confirmation once.
   Send again and check the execution host. Download and extract the ZIP.
   Open index.html and check the same documentation. Try the GET against
   the local echo service. The portable copy uses the recipient's browser.
4. Export the collection as Native. Verify scripts, disabled rows and example
   choices. Inspect Lab OAuth without a grant or private secret. Use the
   supplied development OAuth password for the service client in each
   client's personal setup. Request a grant. Export again. Check that the
   password and returned tokens are absent. Export OpenAPI 3.2 as JSON and
   YAML. Try 3.1 and Requestly with QUERY selected. Both should block.
5. Reanalyze **01-lab.tgam.json**. Expect no duplicate collection. Save a
   different QUERY body locally, then preview **02-changes.tgam.json**.
   The incoming name can merge. Resolve the competing body explicitly.
   The absent echo is local only until deletion is selected. Cancel once.
   Repeat with a dirty request and check that an affected import is blocked.
6. With the preview open, save a different body as Bob. Apply as Alice.
   Expect revision rejection and another review. No partial rename should
   appear. Resolve the conflict and apply, then use **Import history** to
   undo before any other save. Repeat and make a later save. Undo should
   now be unavailable.
7. Inspect **03-postman.json**. Choose between raw and structured query
   rows. Review the dummy bearer value, original source, conversion warning
   and inactive script. Inspect the unsupported upload as raw text. No file
   is read. Use **04-requestly.json** for a simple POST round trip.
   **07-env.json** should exclude the marked secret.
8. Choose **05-api.yaml** alone, then with **model.yaml**. The unresolved
   reference should disappear and a reusable model appear. Include
   **06-broken.yaml** for partial input diagnostics. Check that the bad file
   alone cannot change the workspace.

Engineering can regenerate the cases after building the API with
`node --env-file=.env tools/interchange-lab.mjs`. Output goes to
`dist/interchange-lab`. The QA copy also includes a ready-made Swagger UI
ZIP. The [usage guide](interchange.md) lists compatibility limits.
