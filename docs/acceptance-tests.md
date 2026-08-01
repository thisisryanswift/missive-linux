# Compatibility Status

The current implementation has been tested on Fedora 44, KDE Plasma, Wayland, and x86_64. Checked items are point-in-time manual or automated results, not support guarantees.

## Automated

- [x] TypeScript typecheck
- [x] Invocation, URL, download, and filename policy tests
- [x] Exact-origin and hostname-suffix protections
- [x] Sandboxed package-directory build without `--no-sandbox`
- [x] Desktop-entry validation

## Runtime

- [x] Login and authenticated-session persistence
- [x] Single owner, renderer, and main window across repeated launches
- [x] Close-to-tray, Show, and Quit
- [x] Hidden-window restoration
- [x] `missive://` deep links reuse the existing window
- [x] Attachment preview and explicit external opening
- [x] Native download save dialog
- [x] Upload and clipboard behavior in an unsent draft
- [x] Initial authenticated aggregate RSS below 1 GiB
- [x] Authenticated profile below 25 MiB during the compatibility spike

## Pending

- [ ] Native notification-click integration
- [ ] External-link native confirmation and browser opening
- [ ] OAuth and SSO child-window isolation
- [ ] Camera and microphone consent design
- [ ] `mailto:` compose and encoding matrix
- [ ] Permission reset interface
- [ ] Renderer crash recovery
- [ ] Installable RPM
- [ ] Eight-hour resource soak
- [ ] Upgrade, uninstall, and rollback behavior

Touchpad scrolling matches Google Chrome. Chromium Vulkan and smooth-scrolling feature experiments did not change it.
