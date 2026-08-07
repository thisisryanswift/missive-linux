# Contributing

Contributions are welcome, particularly for Linux compatibility, Electron security, deterministic policy tests, and packaging.

## Before Opening A Change

- Keep the wrapper narrowly scoped to `https://mail.missiveapp.com`.
- Do not expose Node.js or general Electron APIs to remote content.
- Do not add analytics, credential handling, or complete-URL logging.
- Avoid adding provider origins, permissions, or protocol handlers without a reproducible use case and tests.
- Do not include Missive messages, account details, tokens, signed attachment URLs, or other private data in reports or fixtures.

## Verification

Run:

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run package:dir
npm run package:rpm
npm run rpm:verify
desktop-file-validate packaging/missive-linux.desktop
```

Runtime changes should also be tested on Fedora KDE Plasma Wayland. Verify that the running executable belongs to the RPM before accepting desktop identity or icon results. Explain any additional platform testing in the pull request.

## Scope

This project is an unofficial wrapper, not an alternative Missive client or API implementation. Changes should preserve a small main process, pure policy modules, sandboxed remote content, and external handling for non-Missive destinations.
