# Contributing to OpenBorg

Read [Product](docs/PRODUCT.md), [Architecture](docs/ARCHITECTURE.md), [Roadmap](docs/ROADMAP.md), and [Security](docs/SECURITY.md) before changing application boundaries or adding infrastructure. The current architecture is a proposal pending owner approval.

- Deliver working slices through the web application and the documented Compose entry point. Keep local and VPS deployment on the same images and configuration model.
- Keep the control plane outside agent workspaces. Execute model-selected tools only through the scoped runtime and keep the Docker API exclusive to the runtime manager.
- Preserve per-agent workspace, browser, and run history across routine stop, restart, and upgrade. Any destructive action needs explicit confirmation.
- Keep OpenBorg's run and event contracts provider-neutral. Use official provider integrations and documented authentication.
- Treat tool inputs, files, websites, and tool output as untrusted. Enforce permissions outside the model and account for reconnects, retries, cancellation, and concurrent agents.
- Add targeted runtime integration and browser end-to-end tests for user-visible changes. Prefer disposable workers and a controlled test website. Gate live providers separately from normal CI.
- Report changes to security guarantees, persistence, or deployment requirements in the corresponding docs. Pin and license-check dependencies and images before distributing them.
