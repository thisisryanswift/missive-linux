# Missive Desktop for Linux (Unofficial)

An experimental Electron desktop wrapper for the [Missive](https://missiveapp.com/) web application on Linux.

> [!IMPORTANT]
> This is an unofficial community project. It is not affiliated with, endorsed by, supported by, or maintained by Missive. Missive and its associated names and marks belong to their respective owner. You need your own Missive account to use this wrapper.

The project provides a persistent, single-instance Missive window with tray behavior, deep-link routing, external browser handling, and native download dialogs. It does not reimplement Missive or provide access to the service without an account.

## Status

This project is experimental and is not yet distributed as an installable package. The tested platform is:

- Fedora 44
- KDE Plasma on Wayland
- x86_64

Other distributions, desktop environments, display servers, and architectures may work, but have not been validated. See [`docs/acceptance-tests.md`](docs/acceptance-tests.md) for current compatibility status.

## Features

- One persistent, sandboxed Missive renderer
- Single-instance activation
- Close-to-tray lifecycle with Show and Quit actions
- Hidden startup mode
- Exact-origin `missive://` deep-link routing
- Native confirmation before opening eligible web links and attachment URLs externally
- Native save dialogs with download source and filename validation
- Persistent authentication under `~/.config/missive-linux`
- Stable Linux window and desktop identity

## Known Limitations

- `mailto:` handling is not implemented or registered.
- OAuth and SSO child-window flows are not yet supported.
- Camera and microphone requests are denied.
- Notification delivery works, but notification-click activation remains under validation.
- There is no RPM, updater, crash-recovery interface, or supported migration tool yet.
- Chromium touchpad scrolling feels different from Firefox and matches Google Chrome behavior.

## Security Model

Missive is treated as untrusted remote content:

- Chromium sandbox enabled
- Node.js integration disabled
- Context isolation enabled
- Exact Missive-origin checks for privileged behavior
- Explicit permission handlers that deny unspecified capabilities
- External navigation blocked in the wrapper; eligible popup links require native confirmation
- No general-purpose preload or host API exposed to the page
- No automatic execution of downloaded files

Please report security issues according to [`SECURITY.md`](SECURITY.md).

## Development

Requirements:

- Node.js 22.12 or newer
- npm 11
- Fedora KDE Wayland for reproducing the currently tested runtime environment

```bash
npm ci
npm run typecheck
npm test
npm start
```

Build an unpacked application directory:

```bash
npm run package:dir
```

The output is written under `dist/package/`. Packaging does not install desktop files, register protocol handlers, or alter browser defaults.

## Desktop Integration

`packaging/missive-linux.desktop` is the future package-owned desktop entry. It claims only `x-scheme-handler/missive`; installing or selecting it as the default handler remains a manual, experimental step until package support is complete.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). The project intentionally stays small: a secure Electron main process, narrowly scoped policies, tests, and Linux packaging.

## License

Code and original project artwork are licensed under the [MIT License](LICENSE).
