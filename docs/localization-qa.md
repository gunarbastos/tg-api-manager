# Localization regression checklist

Use the isolated multi-user stack and disposable accounts described in [development](development.md). Repeat the UI checks on web and desktop. Use a fresh browser profile or desktop data directory for the signed-out tests.

## Language selection

- Start with Portuguese, Japanese, English and an unsupported browser or OS language. Check setup, server selection, sign-in, validation and recovery. Unsupported languages should use US English.
- Open the language menu beside the theme control. Check that English (US), Português (Brasil) and 日本語 retain their native spelling. Switch before sign-in. After sign-in the account setting takes precedence.
- Under **Settings → General → Language**, save each application language and check the top-right selection. Sign in on another client and confirm the stored preference. Select **Follow system** and check that each client uses its own system language. Sign out and check a different account.
- Cancel a settings change. The saved selection and the active language should stay unchanged. Search settings in the active language.

## Content and layout

- Leave several tabs open with an unsaved request, malformed JSON, a selection and an undo history. Switch languages, undo and redo. Verify that the draft, tab order, HTTP method, URL, raw response, names, variables and script source survive.
- Inspect narrow and wide panes, especially Portuguese navigation and Japanese buttons and line breaks. Use keyboard navigation and inspect accessible names, shortcuts, dialogs, menus, inline validation, notifications, search, fold controls and diagnostics.
- Check date, time, decimal and plural formatting in history, transfers, imports, exports and deletion prompts. Inspect responses, account administration, personal overrides, OAuth and MCP approval screens. Exercise timeout, invalid credentials and unavailable desktop storage with disposable fixtures.
- Open the scripting reference in each language. With Japanese UI and English scripting help, check a completion, signature and tooltip for `tgam.response.json`. Switch back to **Follow application language** and check Japanese help.
- Open the offline `docs/index.html` without a server. Check all guides in all three languages, navigate to the response section of scripting, switch languages, search and copy code. Verify the section stays selected, technical identifiers and examples remain usable and licenses keep their original text.

## MCP and automated checks

- Read `get_language_preferences` without a workspace. Check supported, configured and effective languages and `preferredContentLanguage`. In Full mode change one preference, then both. Check account persistence and the visible UI. Restore the original values.
- Check that Observer can only read, Assisted requires approval for changes and hiding an individual tool removes its access. Check invalid locales and empty updates. Arguments, tool IDs and response keys stay stable. The content hint does not change the conversation language.
- Run `npm run check`, `npm run dev:up`, `npm run test:stack` and `npm run test:browser`. Follow [desktop QA](desktop-qa.md) and [MCP QA](mcp-qa.md) for `npm run desktop:smoke:build`, `npm run desktop:smoke` and `npm run test:mcp`.
