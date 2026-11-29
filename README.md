# OpenBorg

<img src="apps/web/public/brand/port-mascot.png" alt="Port, the teal OpenBorg octopus in an astronaut helmet" width="190" />

**Your agents. Their computers. Your infrastructure.**

OpenBorg is a self-hosted AI workforce platform in design. Each agent will have its own persistent Linux desktop, Chromium profile, terminal, and workspace. You will be able to give agents work, watch their desktops, take control when needed, and return later to see what ran while you were away.

**Status:** First vertical slice. Create an agent, start its persistent Linux computer, watch or take over its desktop, open a terminal, and give Claude a task. Runs and conversation history live on the server.

## Run locally

Use Docker Engine 28 or newer with Compose and Chromium-compatible user namespaces. Run these commands once from a fresh checkout to write private settings.

```sh
(umask 077; set -C; {
  printf 'OPENBORG_PASSWORD=%s\n' "$(openssl rand -hex 18)"
  printf 'RUNTIME_OWNER_TOKEN=%s\n' "$(openssl rand -hex 32)"
  printf 'RUNTIME_RUN_TOKEN=%s\n' "$(openssl rand -hex 32)"
  printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  printf 'ANTHROPIC_API_KEY=\n'
} > .env)
docker compose up -d --build
```

Open **http://localhost:4080** and use the owner password in `.env`. Add your Anthropic API key to `.env` and run `docker compose up -d dispatcher` to enable Claude. The desktop and terminal work without a provider key. After signing in with your owner password, use **Passkeys** to enroll a device for passwordless sign-in. Passkeys require localhost or HTTPS and belong to the configured hostname. Create an agent, start its computer, then try *Open example.com, tell me the page title, and save it in /workspace/report.txt.*

Every guest includes XFCE, Chromium, Git, Bash, and Playwright. Claude can drive the visible browser with Playwright, use desktop screenshots and input, and run bounded shell commands. Access to official Claude in Chrome is separate and requires Anthropic's supported browser, extension, and sign-in. [Claude in Chrome setup](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome)

## Run on a Linux server

- **Direct HTTPS.** Point your domain at the host, allow ports 80 and 443, set `OPENBORG_DOMAIN=your-domain` and `OPENBORG_ORIGIN=https://your-domain`, then run `docker compose -f docker-compose.yml -f infrastructure/deployment/compose.tls.yml up -d --build`.
- **Cloudflare Tunnel.** Add a public hostname routed to `http://api:4080` in a managed tunnel, set `CLOUDFLARE_TUNNEL_TOKEN` and `OPENBORG_ORIGIN=https://your-hostname`, then run `docker compose -f docker-compose.yml -f infrastructure/deployment/compose.cloudflare.yml up -d --build`. Docker still runs the worker computers. [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)
- **Tailscale.** Enable MagicDNS and HTTPS in your tailnet, set `OPENBORG_ORIGIN=https://openborg.your-tailnet.ts.net` to your node’s actual MagicDNS name, and optionally set `TAILSCALE_AUTH_KEY` for unattended enrollment. Run `docker compose -f docker-compose.yml -f infrastructure/deployment/compose.tailscale.yml up -d --build`. Without a key, follow the login URL in `docker compose -f docker-compose.yml -f infrastructure/deployment/compose.tailscale.yml logs tailscale`. The overlay uses private Serve, and the app still requires owner sign-in. [Tailscale Docker options](https://tailscale.com/docs/features/containers/docker/docker-params)
- One-command Droplet and EC2 provisioning, native Cloudflare hosting, App Platform, and Fargate are tracked in the [roadmap](docs/ROADMAP.md).

This slice is for a trusted, single owner. Guest volumes can grow, and unrestricted desktop or shell actions can have external side effects. Keep important credentials out of the worker until the vault and approval controls ship. Use desktop takeover for website password entry. A passkey on your own device is tied to the website origin and is not forwarded through the remote desktop. See [Security](docs/SECURITY.md).

## Checks

Run `npm ci` followed by `npm run check`, `npm test`, and `npm run build`. CI also builds the Compose stack and exercises authenticated desktop streams, private takeover, terminal access, browser and shell tool execution, screenshot capture, and workspace persistence using local fixtures.

## Project documents

- [Product and MVP acceptance](docs/PRODUCT.md)
- [Architecture proposal and deployment options](docs/ARCHITECTURE.md)
- [Implementation roadmap](docs/ROADMAP.md)
- [Security model](docs/SECURITY.md)
- [Changelog](CHANGELOG.md)
- [Open-source project research](docs/research/EXISTING_PROJECTS.md)

OpenBorg is licensed under the [MIT License](LICENSE).
