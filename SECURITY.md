# Security

## Supported versions

Formwerk is young; security fixes are only provided for the **latest version**. Before reporting, please update to the
latest version and check whether the problem still exists on `main`.

| Version | Supported |
| --- | --- |
| latest version | ✅ |
| older versions | ❌ |

## Reporting a vulnerability

Please **no public issue**. Report it privately through GitHub: in the repository under **Security** →
**Report a vulnerability** (`https://github.com/LouisBunt/formwerk/security/advisories/new`).

Please include: what you found, the steps to reproduce it (project file, command sequence, CLI or MCP call), version
and operating system, and what an attacker gains from it. You will get a response as soon as possible, be kept up to
date in the advisory and be credited with the fix if you like.

## What counts as a vulnerability

When someone gets something they shouldn't have, without already having access to your computer or your account, for
example:

- a third-party project, STL, STEP, 3MF or SVG file runs code when opened, or reads or overwrites files that are none
  of its business
- a website or another computer reaches or controls Formwerk (remote control is a Unix socket just for you,
  permissions 0600, without a network port)
- the renderer escapes its sandbox (Electron: contextIsolation, sandbox, no Node in the renderer)
- the computation kernel escapes its isolation (Linux: no_new_privs, seccomp, Landlock – it starts no programs,
  reaches neither the network nor local services, writes only to its session, its reports and its temp folder, and
  otherwise reads only system and program files, nothing from other processes). Known limit: through the io_uring
  rings that libuv opens before the isolation is applied, UDP packets and extended attributes are still possible, on
  kernels with Landlock below ABI 4 also TCP, and below ABI 9 connecting to local Unix sockets
- an update, the setup or a package can be tampered with in transit (the updater checks against `SHA256SUMS`), or the
  setup or the updater can be abused to gain root privileges (`pkexec`)
- an agent gets around a confirmation over MCP that promised to ask first

## Known limits

Formwerk is vibe-coded (see the [README](README.md)): its code was written by AI agents and has not been audited by a
security professional. Before 1.3.0 it got an AI-assisted security review; these points are known and not fixed yet:

- **Releases are not signed.** `SHA256SUMS` on the release page protects against corrupted downloads, not against
  someone who can replace both the package and the checksum file (for example in a shared update folder).
- **Root prompt:** the setup and the updater install the pacman package through `pkexec /bin/sh …`, so the system
  dialog asks to run a shell as root instead of naming "install Formwerk". Formwerk's own confirmation dialog comes
  first and says what will happen.
- **AppImage without sandbox:** where the system forbids unprivileged user namespaces (e.g. Ubuntu 24.04), the AppImage
  starts with `--no-sandbox`. The UI and plugins then lack the operating system's isolation; Formwerk says so in
  Help → About and in the plugin dialog. The pacman package does not need this.

## What is a normal bug

Please report it as an [issue](https://github.com/LouisBunt/formwerk/issues/new/choose):

- anything that requires a program already running under your user – it can do whatever you can do anyway
  (e.g. use the remote-control socket)
- crashes, hangs, high memory or CPU usage without one of the points above
- problems that only occur in a deliberately unusual setup

## Before you report

- **Reproduce it.** Try it with the latest version. If you have only read the code, say so.
- **Check it yourself.** If a scanner or an AI agent found it, read the code and confirm it first; such tools often
  overestimate their findings.
- **Name the gain.** What does an attacker need, and what do they get? The maintainers decide on the severity.
