# DeepSeek Harness Docker deployment

This directory runs the DeepSeek Harness Web UI in Docker with the
community dsh-market plugin preconfigured. The
container stores Harness settings, credentials, profiles, and sessions in the
named `dsh-home` volume. The workspace is mounted at `/workspace` and defaults
to the persistent `dsh-workspace` volume.

## DSH source

DSH comes from the [eamars/deepseek-harness](https://github.com/eamars/deepseek-harness)
fork, at the same commit Asuna runs: branch `asuna/0.3.0-rc.1`, commit
`1d97b05ce6`. That branch is the `0.3.0-rc.1` release plus commits in
`dsh-client-ui-chat`, `dsh-client-ui-renderer` (Asuna's native chat
composition), `dsh-compaction-basic` (`compactNow` takes an optional
`keepFrom`; with no options it behaves as the release) and
`dsh-session-projection-cache` (`writeData`, a checkpoint written from stored
Session data). The image installs `@deepseek-ai/dsh@0.3.0-rc.1` from npm. A
builder stage builds the fork commit with Asuna's build steps, and the image
puts the `lib` of each package in `DSH_FORK_PACKAGES` in place of the npm
copy. This is the same composition Asuna runs.

The build fails when:

- the fork's DSH version or an installed copy differs from `DSH_VERSION`;
- the fork changes a package under `packages/` (compared with upstream's
  `dsh-v<DSH_VERSION>` tag) that `DSH_FORK_PACKAGES` does not name;
- the fork build lacks a top-level `lib` entry the release has.

To follow a new Asuna version, copy `commit` and `dsh` from Asuna's
`tools/dsh-inline/source.json` into `DSH_FORK_COMMIT` and `DSH_VERSION` in
`Dockerfile`, the one place the pins live. If the build then names a package
that is not in `DSH_FORK_PACKAGES`, add it there, and add its build step if
DSH's Host library build does not produce it. The image labels `dsh.version`,
`dsh.fork.repository`, `dsh.fork.commit` and `dsh.fork.packages` record what
was built.

## Configuration

The workspace source is controlled by the optional `DSH_WORKSPACE` environment
variable. Set it in a `.env` file next to `compose.yaml`, or in the stack
environment in Portainer:

```env
DSH_WORKSPACE=/home/eamars/dsh
```

When `DSH_WORKSPACE` is unset, Docker Compose uses the named `dsh-workspace`
volume. The DSH application data and configuration remain in the separate
`dsh-home` volume mounted at `/var/lib/dsh`.

The image installs pnpm and ensures the pinned `dshmarket` version is installed
in the `web` profile on each start. Existing settings and sessions are retained,
but a different market version installed from the Web UI is replaced by the
image's pin at the next restart. Override `DSH_MARKET_VERSION` and `PNPM_VERSION`
in `.env` (or the Portainer stack environment) and rebuild to change these pins.

The image runs the stock `web` profile with no overlay. From DSH 0.2 the profile
mounts `dsh-schedule` and the reminder catalog (`ui-schedule`) itself. The
`standard`, `cordis` and `ptc` agent presets also mount `dsh-time-context`, so
new cycles get the time-context prompt. Earlier versions of this deployment
left it out.

## Raspberry Pi 5 cross compilation

The Harness image includes the AArch64 cross compiler, CMake, Ninja, ccache,
and the `yaml-cpp` and `spdlog` development packages for both amd64 build tools
and arm64 target binaries. The Compose stack keeps ccache data in the
`ccache-cache` volume across container replacements.

The service runs as `linux/amd64` to match the compiler host and native
development packages; deploy it on an amd64 Linux Docker host for native
performance. An arm64 Docker host needs amd64 emulation enabled.

Open a shell in the service:

```sh
docker compose exec deepseek-harness bash
```

From that shell, configure a CMake project for Raspberry Pi 5's 64-bit Linux
userspace and build it with the cross compiler:

```sh
cmake -S /workspace/your-project -B /workspace/your-project/build/rpi5 -G Ninja \
  -DCMAKE_SYSTEM_NAME=Linux \
  -DCMAKE_SYSTEM_PROCESSOR=aarch64 \
  -DCMAKE_C_COMPILER=aarch64-linux-gnu-gcc \
  -DCMAKE_CXX_COMPILER=aarch64-linux-gnu-g++ \
  -DCMAKE_C_COMPILER_LAUNCHER=ccache \
  -DCMAKE_CXX_COMPILER_LAUNCHER=ccache
cmake --build /workspace/your-project/build/rpi5 --parallel
file /workspace/your-project/build/rpi5/your-binary
```

Build and deploy the updated image with `docker compose build deepseek-harness`
followed by `docker compose up -d --no-build --pull never`. The `file` command
should report an ARM aarch64 executable. This toolchain targets 64-bit Raspberry
Pi OS/Linux userspace; it does not execute the result on the Docker host.

## Portainer deployment

Deploy this directory or its Git repository as a stack on a Linux Docker
server. The build context must contain `compose.yaml`, `Dockerfile`,
`dsh-entrypoint.sh`, and `dsh-lan-patch.mjs`. The Docker server needs GitHub
access at build time to fetch the fork. The Caddy configuration is embedded
in `compose.yaml`, and
the workspace uses a named volume by default, so no additional files or host
directories are required. Set `DSH_WORKSPACE` when a host directory should be
used instead.

Both services use host networking. Harness listens on `127.0.0.1:3080` only,
because DSH 0.2 refuses wildcard binds. Caddy serves the LAN and derives the
certificate address from the destination of each TLS connection. No LAN IP
address or hostname is configured in the stack.

## First run

In PowerShell:

```powershell
Copy-Item .env.example .env
docker compose up -d
docker compose logs -f caddy
```

If `DEEPSEEK_API_KEY` is set in `.env`, the container inherits it
automatically. It can also be entered later in the Web UI.

After the first healthy start, open **Settings → Plugin Market** to browse and
install community plugins. The first start needs registry access so the image
entrypoint can install the pinned market package into the persistent profile.

## Session-local scheduling

From DSH 0.2.2 the model's Schedule tools are `schedule_create`,
`schedule_list`, `schedule_view` and `schedule_edit` (`action: "update"` or
`"delete"`; `schedule_update` and `schedule_delete` are gone). A task is
created with a `title`, a `prompt`, an `rrule` (one `DTSTART` line and one
`RRULE` line, for example
`DTSTART;TZID=Pacific/Auckland:20261106T090000` + `RRULE:FREQ=DAILY`) and a
`target`: `this_session` delivers into the calling Session, `new_once` and
`new` start new Sessions. The tools read and change every task on this
Harness, not only the calling Session's. Existing reminders keep their timing
and delivery. Prompts or skills in `dsh-home` that name the old tools or
timing selectors (`after_seconds`, `at`, `every_seconds`) need rewording.

Tasks persist in `dsh-home`. This module does not send operating-system,
email, SMS, or other external notifications.

## LAN access

The stack terminates HTTPS with Caddy and proxies to Harness over host
loopback. The Caddy configuration is embedded in `compose.yaml`, and the
Harness workspace uses a Docker-managed volume by default. No companion
Caddyfile or host workspace-directory setup is required unless `DSH_WORKSPACE`
is set. Use:

```text
https://DOCKER-SERVER-IP/
```

Standard HTTP redirects automatically:

```text
http://DOCKER-SERVER-IP/
```

Ports 80 and 443, and loopback port 3080, must be free on the Docker server.
Port 3080 is the Harness listener used by the local Caddy reverse proxy. It is
not reachable from the LAN.

The service uses `pull_policy: build`, so Compose rebuilds the local image each
time the stack is started or refreshed.

## Settings → Models over LAN

Upstream DSH `0.1.2-rc.1` moved settings, credentials, and model discovery
behind loopback checks; DSH `0.1.7-rc.2` also requires a browser token/cookie
for page and RPC access. During `docker build`, `dsh-lan-patch.mjs` patches
two packages. In `dsh-client-connection`, both client bundles
(`client.browser.js`, which the page loads, and `client.node.js`) report
loopback (`isLoopback: true`). In `dsh-host-authentication-token` (DSH 0.3's
browser login, one provider of Connection's authentication service), the
provider admits every request as one owner Peer, and the printed URL carries
no token. The build fails if upstream changes the patched code.
Combined with Caddy's existing `header_up Host
localhost:3080` / `Origin http://localhost:3080`, the server-side Host/Origin
trust check passes and **Settings → Models** works from the LAN HTTPS URL
without an SSH tunnel.

This matches the existing trust posture of this deployment: the LAN firewall
is the access boundary. If you prefer upstream's stricter loopback-only
behavior, remove the `dsh-lan-patch.mjs` step from `Dockerfile`; you would then need
to use `http://localhost:3080/` on the Docker host or an SSH tunnel for
Settings → Models.

The model's side of the network is open too: since DSH 0.2.1 `web_fetch`
reaches loopback and private-LAN addresses (the container shares the host
network), where earlier releases refused them.

## Model server and API key selection

Open **Settings → Models** from the LAN HTTPS URL. To point the native DeepSeek provider at another endpoint:

1. Open the DeepSeek provider card.
2. Enter the API key.
3. Expand **Custom settings**, set the base URL, and edit the model list.
4. Apply the changes, then select the model in the conversation model picker.

For vLLM, Ollama, LM Studio, or another OpenAI-compatible server, choose
**Add a custom provider** and enter:

- A permanent lowercase provider ID.
- The server's OpenAI-compatible base URL, normally ending in `/v1`.
- The `openai-completions` API protocol.
- The API key and at least one model, or use **Fetch available models**.

Use `http://localhost:PORT/v1` when the model server listens on the same Linux
Docker host. A model server running in another container must publish its API
port on that host. For a model server elsewhere on the LAN, enter that
server's reachable hostname or address instead.

The OpenAI-compatible adapter expects a non-empty key even when the local
server ignores authentication; a placeholder value is sufficient in that
case. Provider settings and UI-entered credentials persist in the `dsh-home`
volume. Since DSH 0.2.1 a key saved in the Models page takes precedence over
an inherited `DEEPSEEK_API_KEY`; the environment value applies only while no
key is saved under that name.

### Claude models

Anthropic is a built-in catalog provider. In **Settings → Models**, choose
Anthropic and enter the API key. The model list comes from the pi-ai catalog
bundled with DSH, not from Anthropic's API, so a new Claude model appears only
after a DSH release ships a newer catalog. DSH 0.1.7 (pi-ai 0.85.1) stopped at
`claude-opus-5` and `claude-sonnet-5`. DSH 0.2.1 (pi-ai 1.2.0) lists
`claude-opus-5-5`, `claude-sonnet-5-5` and `claude-haiku-5-5`. To use a model
the catalog does not have yet, add a custom provider with the
`anthropic-messages` protocol and base URL `https://api.anthropic.com`; its
**Fetch available models** queries `/v1/models` directly.

### Vision models

DSH only offers image attachment for models that explicitly declare image
input. OpenAI-compatible `/v1/models` discovery does not provide all of DSH's
per-model capability and request-compatibility fields. For each Qwen3.8
Flash-Next FreeToken vision model, keep a distinct model ID and set
`input: [text, image]`, `contextWindow: 262144`, reasoning efforts `low`,
`medium`, and `xhigh`, and `compat.supportsDeveloperRole: false`. Keep the
provider's `defaultInput: [text]` when text-only models share that provider.
These model fields persist in `dsh-home`; do not replace the provider's model
array when adding a vision entry.

### Local certificate

Caddy uses its internal certificate authority because private LAN addresses
cannot use a publicly trusted certificate. Install its root certificate once
on each browser client. On a Windows client, run PowerShell:

```powershell
$server = Read-Host 'Docker server IP address'
Invoke-WebRequest -Uri "http://$server/caddy-local-root.crt" -OutFile .\caddy-local-root.crt
Import-Certificate -FilePath .\caddy-local-root.crt -CertStoreLocation Cert:\CurrentUser\Root
```

Restart the browser after importing the certificate. Firefox installations
that use their own certificate store require importing the same file through
Firefox settings. Caddy's certificate storage is persisted in the
`caddy-data` volume.

For a clean rebuild with detailed build output:

```powershell
docker compose --progress plain build --no-cache
if ($LASTEXITCODE -eq 0) { docker compose up -d --no-build --pull never }
```

## Stop and upgrade

Build before replacing the running containers, so a failed build does not take
the existing application offline:

```powershell
docker compose build
if ($LASTEXITCODE -eq 0) { docker compose up -d --no-build --pull never }
```

Back up `dsh-home` before an upgrade: the entrypoint may migrate persistent
presets and install a new market version. Stop the stack separately with
`docker compose down` when needed.

DSH 0.2 removed the `{{cwd}}` prompt variable; only `{{provider}}` and
`{{model}}` remain. A persona `prefix`/`suffix` that still uses `{{cwd}}` fails
every turn with `unknown prompt variable "{{cwd}}"`. The model now always gets
the session's current directory as user context, so reword such a persona to
refer to that instead. Check `profiles/<name>/cordis.patch.yml` and
`.agent-presets/*/agent.cordis.yml` in `dsh-home` after an upgrade.

An upgrade can also leave a custom agent preset naming a plugin row that DSH
renamed or removed (0.2.2 dropped `@deepseek-ai/dsh-tool-subagent-control/list-agents`;
its main entry registers `list_agents`). DSH then refuses the whole preset:
every session on it disappears from the list and shows "Session unavailable",
and DSH itself logs nothing. On each start the entrypoint asks DSH's preset
registry for its diagnostics and prints one line to the container log:
`agent presets: all N load`, or a `WARNING` naming each preset that cannot
load and why. In this deployment the presets DSH loads are the `insert`
blocks in `profiles/web/cordis.patch.yml`; fix the named row there and
restart the container.

The named volumes are preserved by `docker compose down`. Do not add `-v`
unless you intend to remove the persisted Harness settings, credentials,
sessions, workspace, and local certificate authority.

## Health checks and failed builds

Keep `init: true` on both services. Caddy's BusyBox HTTPS health check can leave
an orphaned `ssl_client` helper; Docker's init process reaps it. Without init,
repeated checks can accumulate zombie processes that retain seccomp/BPF kernel
resources. This can eventually break unrelated container execution and builds,
even while the web application still answers requests.

If both containers become unhealthy and `docker exec` reports
`error loading seccomp filter into kernel` / `errno 524`, inspect the health
logs and process tree before changing application dependencies:

```sh
docker inspect --format '{{json .State.Health}}' deepseek-harness-https
docker top deepseek-harness-https -eo pid,ppid,stat,comm
```

For this specific failure, update the stack to include Caddy's `init: true`
and recreate only Caddy using its existing local image:

```sh
docker compose up -d --no-deps --no-build --pull never --force-recreate caddy
```

Run this with the original Compose project name and environment (including
`--env-file stack.env` for a Portainer-generated environment file, if using
the CLI). Recreating Caddy briefly interrupts HTTPS but preserves its named
certificate volumes. Confirm that `docker exec deepseek-harness /bin/true`
works again, then retry the build. A restart alone releases the accumulated
resources but does not enable init; recreating with the fixed configuration
prevents recurrence. Do not disable seccomp to hide this failure.

## Upstream references

- <https://github.com/eamars/deepseek-harness> (the fork this image builds from)
- <https://github.com/deepseek-ai/deepseek-harness>
- <https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/index.md>
- <https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/reference/README.md>
- <https://github.com/dsh-market/dsh-market>
- <https://caddyserver.com/docs/caddyfile/directives/tls>
