# Missive Desktop for Linux (Unofficial)

An experimental Electron desktop wrapper for the [Missive](https://missiveapp.com/) web application on Linux.

> [!IMPORTANT]
> This is an unofficial community project. It is not affiliated with, endorsed by, supported by, or maintained by Missive. Missive and its associated names and marks belong to their respective owner. You need your own Missive account to use this wrapper.

The project provides a persistent, single-instance Missive window with tray behavior, deep-link routing, external browser handling, and native download dialogs. It does not reimplement Missive or provide access to the service without an account.

## Status

This project is experimental. The `v0.1.0` GitHub prerelease provides an RPM for early testing on:

- Fedora 44
- KDE Plasma on Wayland
- x86_64

Other distributions, desktop environments, display servers, and architectures may work, but have not been validated. See [`docs/acceptance-tests.md`](docs/acceptance-tests.md) for current compatibility status.

## Features

- One persistent, sandboxed Missive renderer
- Single-instance activation
- Close-to-tray lifecycle with Show and Quit actions
- Hidden startup mode (`missive-linux --hidden`)
- Exact-origin `missive://` deep-link routing
- Direct browser opening for eligible user-clicked web links and attachment URLs
- Native save dialogs with download source and filename validation
- Persistent authentication under `~/.config/missive-linux`
- Private rotating lifecycle and process diagnostics under `~/.config/missive-linux/logs`
- Stable Linux window and desktop identity

## Known Limitations

- `mailto:` handling is not implemented or registered.
- OAuth and SSO child-window flows are not yet supported.
- Camera and microphone requests are denied.
- Notification delivery works, but notification-click activation remains under validation.
- There is no updater, crash-recovery interface, or hosted RPM repository.
- Chromium touchpad scrolling feels different from Firefox and matches Google Chrome behavior.

## Security Model

Missive is treated as untrusted remote content:

- Chromium sandbox enabled
- Node.js integration disabled
- Context isolation enabled
- Exact Missive-origin checks for privileged behavior
- Explicit permission handlers that deny unspecified capabilities
- External navigation blocked in the wrapper; only eligible popup links following a recent user gesture open in the browser
- No general-purpose preload or host API exposed to the page
- No automatic execution of downloaded files

Please report security issues according to [`SECURITY.md`](SECURITY.md).

## Development

Requirements:

- Node.js 22.12 or newer
- npm 11
- RPM build and inspection tools (`rpm`, `rpmbuild`, and `cpio`) and `desktop-file-validate`
- `libxcrypt-compat` on Fedora; the RPM packager bundled with `electron-builder` needs `libcrypt.so.1`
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

Build and verify a Fedora RPM:

```bash
npm run package:rpm
npm run rpm:verify
```

Install the locally built RPM:

```bash
sudo dnf install ./dist/package/missive-linux-0.1.0-x86_64.rpm
```

The `v0.1.0` prerelease RPM is unsigned. Download both release assets and verify the CI-generated checksum before installation:

```bash
curl -LO https://github.com/thisisryanswift/missive-linux/releases/download/v0.1.0/missive-linux-0.1.0-x86_64.rpm
curl -LO https://github.com/thisisryanswift/missive-linux/releases/download/v0.1.0/SHA256SUMS
sha256sum --check SHA256SUMS
sudo dnf install ./missive-linux-0.1.0-x86_64.rpm
```

The RPM installs the application, desktop entry, protocol registration, and hicolor icons under standard system paths. Installation leaves the authenticated profile under `~/.config/missive-linux` outside package ownership. Upgrade, uninstall, and rollback behavior remain experimental.

## Diagnostics

The main process writes `main.log` and one rotated `main.old.log` under `~/.config/missive-linux/logs/`. Each file is limited to 1 MiB. Logs contain fixed lifecycle, navigation-category, download-outcome, renderer-health, and child-process events.

Logs do not contain URLs, page titles, search terms, message content, account details, tokens, filenames, renderer console output, analytics, or telemetry. They can show whether a visible Missive symptom coincided with a renderer hang, reload, navigation failure, or crash, but they cannot inspect Missive's internal page state.

## Desktop Integration

`electron-builder` generates `missive-linux.desktop` and installs icons at seven standard hicolor sizes. `packaging/missive-linux.desktop` is the validation fixture for the expected entry. The application claims only `x-scheme-handler/missive`; selecting it as the default handler remains an explicit user choice.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). The project intentionally stays small: a secure Electron main process, narrowly scoped policies, tests, and Linux packaging.

## License

Code and original project artwork are licensed under the [MIT License](LICENSE).
