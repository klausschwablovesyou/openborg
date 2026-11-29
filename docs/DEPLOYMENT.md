# Deployment and recovery

OpenBorg runs the same Compose stack on local Docker and Ubuntu 24.04 VMs. The VM command launches the machine and supplies a first-boot script that installs Docker Engine, fetches the exact published Git commit, and starts OpenBorg with Caddy.

## Desktop app

Download the `.dmg` for Apple Silicon or Intel Macs, the amd64 `.deb` for Debian or Ubuntu, or the x64 Windows `.exe`. Each preview release includes `SHA256SUMS`. The macOS preview is ad-hoc signed and the Windows preview is unsigned, so installation may require an operating-system approval. [GitHub Releases](https://github.com/ktamas77/openborg/releases)

Launch the app, enter your server's HTTPS address or the local Docker URL (`http://localhost:4080`), and sign in with your owner password. Close the workspace window to return to the launcher and connect to another server. Use a regular browser for passkey sign-in or access gateways that redirect to a different sign-in origin while the preview's platform support is being verified.

To run the desktop client from source, use `npm --prefix apps/desktop ci` followed by `npm --prefix apps/desktop start`. Run `npm --prefix apps/desktop run package` to build an installer for the current platform.

## OpenAI-compatible endpoints

Configure one OpenAI-compatible Responses API endpoint per installation. Each compatible agent can select a different model served by that endpoint. Use a model that supports streaming and tool calls. Full desktop screenshots require image inputs.

For OpenRouter, use `OPENBORG_COMPATIBLE_BASE_URL=https://openrouter.ai/api/v1` and set `OPENBORG_COMPATIBLE_API_KEY` in `.env`. For Ollama, use the private address reachable from the dispatcher with the `/v1` suffix. On Docker Desktop that can be `http://host.docker.internal:11434/v1` if Ollama is listening there. Leave the API key blank for an unauthenticated private endpoint. Configured API keys require HTTPS. [OpenRouter Responses](https://openrouter.ai/docs/api/api-reference/responses/create-responses) · [Ollama API compatibility](https://docs.ollama.com/api/openai-compatibility)

Set `OPENBORG_COMPATIBLE_MODEL` to provide a default, or enter a model ID when creating or editing the agent. Apply settings with `docker compose up -d api dispatcher`. Billing shows reported tokens and marks cost as unknown for this provider.

## Monitoring connectors

Add the credential type in **Vault**, enter its allowed resource IDs, and choose a token or Doppler reference. Use **Test connection** to verify the first resource, then grant access to the agents that need it. The same grants apply to interactive tasks and automations.

| Service | Scope and data |
| --- | --- |
| DigitalOcean | Enter numeric Droplet IDs. Use `droplet:read` for metadata and `monitoring:read` for the last hour of CPU counters. [Droplet API](https://docs.digitalocean.com/products/droplets/reference/api/droplets/) · [Monitoring API](https://docs.digitalocean.com/products/monitoring/reference/api/) |
| Cloudflare | Enter 32-character zone IDs. Use a token with zone read access on the selected zones. Agents can read name, type, and status. [Zone API](https://developers.cloudflare.com/api/resources/zones/methods/get/) |
| New Relic | Enter account IDs, choose US or EU, and use a NerdGraph user key whose account permissions allow reading data. The connector queries one hour of APM transaction count, error percentage, and average duration. [NerdGraph NRQL](https://docs.newrelic.com/docs/apis/nerdgraph/examples/nerdgraph-nrql-tutorial/) |

## Provision a VM

Sign in to your cloud CLI and choose the public DNS hostname you will use. The deploy command uses the current checkout's commit, or the exact 40-character Git commit in `OPENBORG_REF`. The commit must be published in the OpenBorg repository.

```sh
DO_SSH_KEY=your-digitalocean-key-id bin/openborg deploy droplet agents.example.com
```

Set `DO_REGION` or `DO_SIZE` to change the default region or instance size. Re-running the command with the same hostname reuses the matching OpenBorg-tagged VM. [DigitalOcean CLI](https://docs.digitalocean.com/reference/doctl/reference/compute/droplet/create/)

```sh
AWS_REGION=your-region AWS_SUBNET_ID=subnet-example \
  AWS_SECURITY_GROUP_ID=sg-example AWS_KEY_NAME=your-key \
  bin/openborg deploy ec2 agents.example.com
```

Use a public subnet and security group that allow ports 80 and 443 and scope SSH ingress to your operator network. Set `AWS_INSTANCE_TYPE` to choose another amd64 instance type. EC2 uses Ubuntu's published AMI, IMDSv2, and a 50 GB encrypted root disk. [AWS CLI](https://docs.aws.amazon.com/cli/latest/reference/ec2/run-instances.html) · [Ubuntu AMIs](https://ubuntu.com/aws/docs/aws-how-to/instances/find-ubuntu-images/)

Point DNS at the printed IP. On the VM use `sudo cloud-init status --wait` to check first boot. The generated owner password and deployment settings are in `/opt/openborg/.env`. Add model API keys there through SSH and recreate the dispatcher when you want live models. Cloud-init contains the hostname and commit only.

For an existing Ubuntu or Linux server, use the Compose steps in the [README](../README.md#deploy-on-your-server). For a dry run, add `--dry-run` to print the first-boot script without contacting the provider.

## Back up and restore

Stop agent computers in the app and stop the API, dispatcher, and runtime services. Keep the database up.

```sh
docker compose stop api dispatcher runtime
bin/openborg backup /absolute/path/to/new-backup
```

The backup holds a PostgreSQL dump and per-agent home and workspace archives with checksums. Treat these archives as private because browser profiles can contain active sessions. Keep a separate protected copy of `.env`, especially `OPENBORG_VAULT_KEY`.

On a fresh host, configure the original vault key and database credentials in the new `.env`. Start only PostgreSQL and wait for it to be healthy, then restore.

```sh
docker compose up -d --wait db
bin/openborg restore /absolute/path/to/backup
docker compose up -d --build
```

Restore validates checksums before writing and requires an empty application database and absent agent volumes. Set the intended HTTPS origin and use the relevant ingress Compose overlay when restarting a server deployment. The Linux CI job exercises this flow on a disposable stack.

## Upgrade a VM

After taking a backup, fetch and check out the published commit you intend to run, then rebuild the same Compose services with the same ingress configuration. Existing `.env`, database, home, and workspace volumes remain in place. Agents pick up a new guest image when restarted.
