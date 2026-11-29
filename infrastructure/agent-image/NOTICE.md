# Third-party components

The worker seccomp policy is derived from the [Moby default profile](https://github.com/moby/profiles/blob/a0fa70805f742f7da15b367770d802ea2a86c68b/seccomp/default.json) under [Apache-2.0](LICENSE.seccomp). OpenBorg adds the namespace syscalls needed by Chromium's renderer sandbox, following the [Playwright Docker guidance](https://playwright.dev/docs/docker).

The browser client bundles [noVNC 1.7.0](https://github.com/novnc/noVNC/tree/v1.7.0) under [MPL-2.0](https://github.com/novnc/noVNC/blob/v1.7.0/LICENSE.txt). The linked upstream tag contains the corresponding noVNC source. The agent image also contains Debian packages under their respective licenses, with package copyright notices under `/usr/share/doc`.
