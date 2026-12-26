# Compatibility Status

The current implementation has been tested on Fedora 44, KDE Plasma, Wayland, and x86_64. Checked items are point-in-time manual or automated results, not support guarantees.

## Automated

- [x] TypeScript typecheck
- [x] Invocation, URL, download, and filename policy tests
- [x] Navigation, permission, and main-process lifecycle tests against a mocked Electron
- [x] Exact-origin and hostname-suffix protections
- [x] Sandboxed package-directory build without `--no-sandbox`
- [x] Desktop-entry validation
- [x] RPM metadata, file inventory, permissions, scriptlet, desktop-entry, and icon validation
- [x] Unit tests for each package and RPM check, including rejection cases
- [x] Typed diagnostic schema, privacy canaries, rotation limits, permissions, and non-fatal failure behavior

## Runtime

- [x] Login and authenticated-session persistence
- [x] Single owner, renderer, and main window across repeated launches
- [x] Close-to-tray, Show, and Quit
- [x] Hidden-window restoration
- [x] `missive://` deep links reuse the existing window
- [x] User-initiated external links open in the system browser
- [x] Attachment preview and explicit external opening
- [x] Native download save dialog
- [x] Upload and clipboard behavior in an unsent draft
- [x] Initial authenticated aggregate RSS below 1 GiB
- [x] Authenticated profile below 25 MiB during the compatibility spike
- [x] Fedora RPM installation preserves the authenticated profile
- [x] RPM-owned executable, desktop entry, launcher, and hicolor icons
- [x] Plasma window association without a Missive-specific KWin rule
- [x] Private main-process diagnostic log creation

## Pending

- [ ] Native notification-click integration
- [ ] OAuth and SSO child-window isolation
- [ ] Camera and microphone consent design
- [ ] `mailto:` compose and encoding matrix
- [ ] Permission reset interface
- [ ] Renderer crash recovery
- [ ] Eight-hour resource soak
- [ ] Upgrade, uninstall, and rollback behavior

Touchpad scrolling matches Google Chrome. Chromium Vulkan and smooth-scrolling feature experiments did not change it.

The Missive search bar has occasionally failed to reset after use. Ownership and root cause remain unknown. On recurrence, compare its timestamp with the local renderer responsiveness, navigation, load-failure, and process events under `~/.config/missive-linux/logs/`.
