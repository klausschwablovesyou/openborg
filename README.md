# OpenBorg

<img src="apps/web/public/brand/port-mascot.png" alt="Port, the teal OpenBorg octopus in an astronaut helmet" width="190" />

**Your agents. Their computers. Your infrastructure.**

OpenBorg is a self-hosted AI workforce platform in design. Each agent will have its own persistent Linux desktop, Chromium profile, terminal, and workspace. You will be able to give agents work, watch their desktops, take control when needed, and return later to see what ran while you were away.

**Status:** Architecture review. This repository contains the product and engineering handoff. The first implementation starts after architecture approval.

## Planned deployment

- **Local Docker:** Start the same Compose stack on a supported Docker host and open the web app on loopback. Docker Desktop support depends on the target architecture passing the desktop and browser sandbox tests.
- **Existing Linux server:** Run the same stack behind HTTPS with persistent storage. This is the path for Hetzner and other Linux VPS providers.
- **New cloud server:** The release target includes a single CLI command for DigitalOcean Droplet or AWS EC2 provisioning. App Platform and Fargate are evaluated in the architecture; each requires different worker infrastructure.

The browser and desktop apps will support live viewing and keyboard/mouse takeover of the full remote Linux desktop. Prebuilt macOS, Linux, and Windows installers are planned for GitHub Releases.

No cloud account is needed to run locally. The initial Claude integration will require supported Anthropic API credentials.

## Project documents

- [Product and MVP acceptance](docs/PRODUCT.md)
- [Architecture proposal and deployment options](docs/ARCHITECTURE.md)
- [Implementation roadmap](docs/ROADMAP.md)
- [Security model](docs/SECURITY.md)
- [Changelog](CHANGELOG.md)
- [Open-source project research](docs/research/EXISTING_PROJECTS.md)

OpenBorg is licensed under the [MIT License](LICENSE).
