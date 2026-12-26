# Payload Lab

Use the running handoff installation and its sample folder. In the standalone
Linux client add the supplied web URL as an installation. Sign in as Alice.
Use Bob in a separate browser profile. Open **Shared Workspace → Payload Lab**
in both. Repeat the transfer checks on each. The inspector should report
`desktop` or `server` respectively. All targets are local.

## Send a multipart QUERY

1. Open **Mixed parts → Body**. Send before choosing files. Expect an inline
   message, no request to the target and no movement of the controls.
2. Choose **invoice.pdf** for document and **empty.bin** for attachment.
   Leave the last row disabled. Use Ctrl+Enter. Check the loopback origin,
   choose **Send once** and inspect the JSON response.
3. Expect QUERY and four parts in this order. Check headers and byte counts.
   The two tag values are different and neither replaces the other.

   | Name       | Value or filename | Bytes | First hex digits |
   | ---------- | ----------------- | ----: | ---------------- |
   | tag        | invoice           |     7 | 696e766f696365   |
   | document   | invoice.pdf       |   591 | 25504446         |
   | tag        | urgent            |     6 | 757267656e74     |
   | attachment | empty.bin         |     0 | empty            |

4. Compare **Sent request** with the receiving headers. Add an enabled
   blank text row, disable a tag, reorder using the part details buttons
   and repeat. Duplicate a file row. Expect an unbound slot. Use a custom
   empty filename, omit its media type and add two X-Lab headers. Check
   the receiver for both values. Restore the original order or discard.
5. In a draft, choose a custom boundary of `actual` and add a local
   Content-Type of `multipart/form-data; boundary=declared`. Send. Expect
   the declared header, actual framing, a warning and no parsed parts.
   Try the generated-header override to omit Content-Disposition.
   Remove the draft changes before continuing.

## Sharing, access and changes

- Edit the request description and Save with Ctrl+S. Inspect it as Bob.
  Expect the rows and configured filenames. Bob selects his own files.
  Edit the same description in two tabs before saving one. The second
  save must preserve the draft and offer conflict review.
- Close and reopen the request. With secure storage the desktop can reopen
  its remembered files at the same revision. Web asks again. Forget a file
  and check that Send stops. Disable its row to send the rest.
- In **Binary file**, select a copy of filter.bin and trust the local origin.
  Use the file menu to override the next Send with empty.bin. Expect zero
  bytes once and eight on the following Send. Change the port in the draft
  and cancel the new destination prompt. Restore the original URL.
- On Linux, replace the selected copy in the file manager. Review the change
  before sending. Move it away or remove read permission. Expect a failure
  and no empty replacement. Select the original again. In History check that
  the response has no live download or reusable file selection.

## Binary responses and failure paths

- **Binary bytes**, **Binary file** with filter.bin and **Keep QUERY** return
  QUERY, eight bytes and `00ff410080fe0d0a`. The 307 has two entries in
  Sent request. **Stop at 303** returns 303. **Retry bytes** runs the byte
  test twice. Inspect Results and both attempts. Try invalid hex in a draft.
- **Download error.zip** returns 422. Inspect Hex for `50 4B 03 04`. Download
  the 136-byte ZIP and open error.txt. Save as example and inspect the size
  and empty optional hex sample. Discard the example after review.
- Download **unknown.bin** and **misleading.bin**. Compare Hex with filter.bin
  despite the different types. Download **empty.bin** and verify zero bytes.
  For a byte comparison use **Binary file** to send each downloaded copy.
  Compare the returned SHA-256 with the download's X-SHA256 or the supplied
  SHA256SUMS file.
- **Download large** returns 8,388,608 bytes with a limited preview. Download
  and send it through **Binary file**. Its SHA-256 begins with 831439a03598.
  Cancel **Download slow** during progress. Try a one-second timeout, then
  restore 30 seconds. Cancel **Throttled upload** with large.bin. Expect
  distinct errors and no partial download. A new Send should work.

## Portability

1. Import the supplied Postman sample. Review two tags and two file slots.
   Check that the original paths do not select anything. Import the legacy
   Native sample separately. Inspect raw source, review conversion and
   explicitly convert to Multipart. Inspect the retained original and Save.
2. Confirm that **TGAM Native JSON** is the only native export choice. Export
   the collection and inspect the JSON for version 1.3, slot definitions and
   the absence of local bindings, paths from the picker and credentials.
   Reimport to review identity matches. Confirm that Requestly retains QUERY with a warning.
   Keep the original method.
3. Import **preview.tgam.json** and open Swagger UI preview on **Payload
   publication**. Try each POST operation. Pick filter.bin afresh and
   confirm the destination. Inspect Binary returns eight bytes. Inspect
   Multipart returns one eight-byte attachment. Review the static ZIP
   separately. Browser CORS rules can prevent direct loopback access.
