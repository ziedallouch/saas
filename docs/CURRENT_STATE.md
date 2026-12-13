# ERP SaaS — Cluster Build: Current State

## Start here — next session (2026-12-13)

- **Branch:** everything is on `main`, pushed to `origin/main` (last commit `5f0dfb5`, 2026-12-13). A git worktree under
  `.claude/worktrees/` merges into `main` with `git merge --ff-only` from the main checkout; the
  `hr-attendance-task-84247a` worktree and its branch were removed once merged.
- **Next task:** attendance steps 1–3 (presence, planning, holidays + time report) are on `main` and checked in the browser (`catalog:sync` now also brings existing tenants' system roles up to the templates); `hr.planning` is in Dev HR v10 and v11; tenants still on older versions (Globex and three "zied company" on v2/v9) see it only once moved — Packs → pick the pack → Subscribers → Move. Design: `docs/superpowers/specs/2026-12-06-hr-attendance-planning-design.md`.
  Smaller follow-ups are listed under Phase 7 (grantable-permissions endpoint, tenant-user polish).
- **Run locally:** Docker containers `dev-postgres-1`, `dev-keycloak-1`, `dev-redis-1` up; `app/dev/.env` present
  (gitignored; copy it into a new worktree or user and staff creation answer 503). Then `cd app && npm run migrate`
  (through `platform/0015`), `npm run dev` (core :3000), `npm run gateway` (:8081), and from `app/portals`
  `ng serve subscription` (:4200, staff) and `ng serve main` (:4201, tenants). After `TaskStop`, a vite-node
  server can keep its port: free it with `Get-NetTCPConnection -LocalPort 3000 | Stop-Process`.
- **Dev sign-ins:** the owner signs in themselves (passwords are not in the repo). Staff portal: `superadmin`.
  Main portal: `acme-admin`, and test users sami@acme.local (HR Employee, self) and lina@acme.local (HR Manager,
  department), `acme-user` (HR Employee, self) and `noroles-test@example.test` (in `/tenants/acme`, no role at all: use it
  to check what a user without rights sees; created 2026-12-13). Both portals share one Keycloak session, so signing in
  to one switches the other's account too. Demo videos of the portals: `.claude/skills/demo-video/` (`tools/video/`).
- **Dev DB (cleaned 2026-12-05/06):** 4 tenants — "Acme (dev)" (`9a88a8bf-f7ed-4621-924f-d9dc34faee10`), "Globex
  (dev)" and two "zied company" — all on the only pack, Dev HR v2 (hr.attendance, hr.employee, hr.leave, 0.00 TND).
  The catalog holds just the `hr` module. Running the test suite adds `m…`/`v…` test modules, packs and tenants
  to this same database again.
- **Dev DB (2026-12-13):** every dedicated test tenant and every `erp_t_*` database was dropped, with their Keycloak test
  users and groups. The demo-video run left "Démo vidéo partagée 12122016" (shared, active) and "Démo vidéo dédiée
  12122016" (dedicated; provisioned 2026-12-13 by the dev watcher, now Active).

**Updated:** 2026-10-18 (bootstrap applied; one change still pending, see §4)
**Paused 2026-11-03:** the owner moved application work ahead of the cluster build
(`planning/Task_Plan.md` → "Build order"). Everything below is still as last observed.

**What the application now needs from the cluster (2026-11-04)** — Phases 3–4 are built in
`app/` (see `app/README.md`); when cluster work resumes:

- `erp-platform-core` needs `ERP_DATABASE_URL` (as `erp_app`), `ERP_CTX_SECRETS` (sealed) and
  `ERP_REDIS_URL` — it busts the gateway's entitlement cache.
- Deploy runs `npm run migrate` (as `erp_migrator`, migrations `platform/0001`–`0013`), then
  `npm run catalog:sync -- <manifest>` per module.
- `erp_app` must still have `rolbypassrls = f` — the isolation suite and every RLS table assume it.
- If Q12/Q14 are answered "second role", add it to `dev/initdb/01-roles.sql` **and** the CNPG
  `managed.roles` in `gitops/data/erp-postgres.yaml` (they must stay in sync).

**Purpose:** where the non-production cluster build stands, what remains, and the
things already learned the hard way. Read `AGENT_PROMPT.md` next if you are handing
this to someone (or something) else to continue.

---

## 1. The goal

Stand up a **non-production** two-node k3s cluster to run the ERP SaaS vertical slice:
Postgres with Row-Level Security, Redis, Keycloak, and ArgoCD managing all of it from git.

> This cluster is explicitly **not** production and must not become production. One
> control-plane node means no etcd quorum; node-local storage means a dead node is a
> dead database. Both are fine for dev and staging, and unacceptable for client data.

The architecture it serves is fixed and documented — see `Server_Architecture.md`,
`ERP_SaaS_Documentation.md`, `HANDOFF.md`, `Task_Plan.md` in `D:\NP`. Do not re-open
those decisions while building infrastructure.

---

## 2. Environment

### Workstation

| | |
|---|---|
| Host | Windows, `Ahmed-WEB-PC2` |
| Shell | WSL2 Ubuntu 24.04, user `zied` |
| Repo | `D:\NP\erp-deploy` = `/mnt/d/NP/erp-deploy` in WSL |
| Toolchain | ansible 2.16.3, terraform 1.16.3, kubectl 1.37.0, helm 3.22.0, kubeseal 0.27.1 |
| SSH key | `~/.ssh/id_ed25519` (inside WSL, **not** on `/mnt/d`), installed on both VMs |
| kubeconfig | `/mnt/d/NP/erp-deploy/kubeconfig`, context `erp-nonprod` |

WSL was originally **WSL1**, which broke `systemd` package configuration with
`Failed to take /etc/passwd lock: Invalid argument`. Converted to WSL2. Do not go back.

### VMs

Both RHEL-family, cloned from one template, reachable over SSH as `root` with key auth.

| Node | IP | Role | k3s | Label | Status |
|---|---|---|---|---|---|
| `erp-node-1` | 192.168.152.230 | server | v1.31.5+k3s1 | `erp.devsty.io/role=data` | **Ready** |
| `erp-node-2` | 192.168.152.231 | agent | v1.31.5+k3s1 | `erp.devsty.io/role=apps` | **Ready** |

- RAM: 4 GB each (reports 3606 MB). Was 1.7 GB, resized — the stack does not fit in 1.7 GB.
- SELinux: **enforcing** on both.
- firewalld: **running**, configured by the playbook (6443/tcp, 10250/tcp, 8472/udp,
  80/tcp, 443/tcp; pod and service CIDRs trusted).
- Swap: disabled.
- **The VMs are remote, reached over a FortiClient SSL VPN.** `192.168.152.0/24` exists
  only while that tunnel is up. Two things to know:
  - It is a **full tunnel** — FortiClient installs a default route `0.0.0.0/0` via
    `172.16.18.104` on the `Ethernet 3` adapter, so *all* traffic rides the VPN and
    everything stalls together when it dips.
  - The adapter reporting `Up` does **not** mean traffic flows. During this build it
    read `Up` through a stretch where 16 consecutive SSH probes to both nodes failed.
    Test with an actual connection, not with the adapter status.
  - WSL2 reaches the tunnel fine in its default NAT mode. No `.wslconfig` exists on
    this workstation and none is needed; the `networkingMode=mirrored` note in earlier
    revisions of this document was wrong.

---

## 3. Done

- [x] WSL2 + full toolchain (`scripts/setup-wsl.ps1`, `scripts/setup-toolchain.sh`)
- [x] SSH key auth from WSL to both VMs
- [x] Cloned-VM identity fixed — distinct hostnames, machine-ids, SSH host keys
- [x] Ansible prep play on both nodes: packages, swap off, kernel modules, sysctl, firewalld
- [x] k3s **server** installed and healthy on node-1, labelled `role=data`
- [x] `kubeconfig` written to the repo root
- [x] `terraform init` + `terraform validate` pass on `terraform/bootstrap`
- [x] **node-2 joined** as an agent, labelled `role=apps` — both nodes `Ready`
- [x] `k3s-selinux` installed on node-2 to match node-1 (see §8, it is not automatic)
- [x] Agent play in `ansible/site.yml` rewritten: copies the binary from node-1 with a
      sha256 assert, `INSTALL_K3S_SKIP_DOWNLOAD=true`, no `curl … | sh`
- [x] **Git remote** — `git@github.com:ziedallouch/saas.git`, pushed, URL consistent in
      `terraform.tfvars` and `gitops/root/10-stacks.yaml`. Pushes go over **SSH from WSL**
      (`~/.ssh/id_ed25519_github`); Windows git cannot push, see §8
- [x] **`terraform apply` succeeded** — 4 namespaces, Sealed Secrets 2.16.2 (pod Running),
      ArgoCD 7.7.11 (4 components on node-2), `argoproj.io` CRDs, root Application created
- [x] Three upstream/bootstrap defects found and fixed in code (§8), committed as `e655b4e`
- [x] `CLAUDE.md` added at the repo root

## 4. Not done

- [ ] **`applicationSet.replicas = 0` is committed but never applied.** The apply was cut
      off by a VPN drop mid-`helm upgrade`. **Before retrying, check
      `helm -n argocd status argocd`** — a release interrupted during upgrade can sit in
      `pending-upgrade`, which makes every later apply fail with a misleading message and
      needs a `helm rollback` to clear. Until this lands, the ApplicationSet controller
      runs with **no requests and no limits** on node-2
- [ ] Root Application last seen `SYNC STATUS: Unknown` — `argocd-repo-server` was still
      `0/1` and had not cloned the repo yet. Unconfirmed since
- [ ] Credentials sealed and committed (5 SealedSecrets, `README.md` → "Secrets")
- [ ] ArgoCD sync: cert-manager, ingress-nginx, CNPG, Postgres ×2, Redis, Keycloak —
      **none of these has ever been deployed**
- [ ] Private CA distributed, hosts entries added
- [ ] Verification checks (§7) — **never run.** `erp_app` does not exist yet, so the
      `rolbypassrls` check is a design target, not an observed fact

---

## 5. How node-2 was joined

Kept for the next rebuild. node-1 already had a verified binary, and the link to GitHub
from these VMs runs at ~115 KB/s, so the 70 MB download was skipped entirely:

```bash
# Binary copied across the LAN, then both checksums compared before installing.
# Both nodes: 399b87b432ce55013fa81adad572a8e4ecf56e0df97369cf02d4b8a41f039091

# The token goes into a 0600 file rather than onto the command line, so it never
# appears in `ps` on node-2.
ssh root@192.168.152.230 'cat /var/lib/rancher/k3s/server/node-token' \
  | ssh root@192.168.152.231 'install -m 600 /dev/stdin /root/.k3s-token'

# Run detached, so a VPN drop cannot abort the install half-way.
ssh root@192.168.152.231 'setsid nohup /root/k3s-join.sh > /root/k3s-join.log 2>&1 </dev/null &'
```

where `/root/k3s-join.sh` sets `INSTALL_K3S_SKIP_DOWNLOAD=true`,
`K3S_URL=https://192.168.152.230:6443`, `K3S_TOKEN="$(cat /root/.k3s-token)"` and
`INSTALL_K3S_EXEC='agent --node-name erp-node-2 --node-label erp.devsty.io/role=apps'`,
then runs `/root/k3s-install.sh`.

`ansible/site.yml` now does the same thing, so a rebuild from the playbook takes this
path automatically and both nodes are guaranteed byte-identical.

---

## 5a. Immediate next step — finish the interrupted apply

The VPN must be up first; `Ethernet 3` reading `Disconnected` is why the cluster is
unreachable, not a cluster fault.

```bash
helm -n argocd status argocd        # FIRST. If it says pending-upgrade, stop and read §4.
cd terraform/bootstrap && terraform plan -out=/tmp/bs.tfplan && terraform apply /tmp/bs.tfplan
kubectl -n argocd get deploy argocd-applicationset-controller   # expect 0/0
kubectl -n argocd get app                                       # root should reach Synced
```

---

## 6. Remaining sequence after that

1. **Seal the credentials** — procedure in `README.md`, "Secrets". Five SealedSecrets;
   `keycloak-db-credentials` is needed in **two** namespaces with the **same** password.
   Record each generated password in a password manager as you go: it cannot be read back
   out of a SealedSecret. Back up the Sealed Secrets controller key; it cannot be rebuilt
   from git.
2. **Let ArgoCD sync, staged.** ~1.5 GB of image pulls on a slow link. Bring up
   cert-manager and ingress-nginx first, then CNPG and the databases, then Keycloak.
3. **Distribute the CA** and add hosts entries for `argocd`/`keycloak`/`api.erp.lan`.
4. **Run the §7 checks**, `erp_app` → `rolbypassrls = f` above all.

---

## 7. Verification

```bash
# Both roles present
kubectl get nodes -L erp.devsty.io/role

# The check that matters most: erp_app must NOT bypass RLS
kubectl -n erp-data exec -it erp-postgres-1 -- psql -U postgres -d erp -c \
  "SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname LIKE 'erp%';"
#   erp_migrator | f | f
#   erp_app      | f | f

# PgBouncer must be in transaction mode — this is why SET LOCAL is mandatory in the app
kubectl -n erp-data exec -it deploy/erp-postgres-pooler-rw -- \
  psql -p 5432 -U pgbouncer pgbouncer -c "SHOW CONFIG;" | grep pool_mode

# Keycloak over TLS
curl -k https://keycloak.erp.lan/realms/master/.well-known/openid-configuration
```

If `erp_app` ever returns `rolbypassrls = t`, every cross-tenant isolation test in the
codebase is meaningless. Treat it as a build-breaking failure.

---

## 8. Things already learned the hard way

**A browser tab in the background freezes PrimeNG's loading mask.** The Claude browser pane does not run animations in a
tab that is not in front (`document.timeline.currentTime` stays 0), so a `p-table` mask stays in its 300 ms leave
animation and the page looks stuck on a spinner, though data and error messages are already shown. Front the tab before
judging a "loading forever" page. Seen 2026-12-13 on a 403 page; not an application bug.

**Never `curl … | sh -s -` from automation.** `sh -s` reads the script from stdin, so
stdin *is* the script; anything the script runs that touches stdin parks the shell on a
read that never returns — no child process, no CPU, no progress, indefinitely. This cost
~25 minutes of debugging. And if `curl` fails, `sh` gets empty input and exits 0, so the
caller sees success on an install that never happened. The playbook now does `get_url`
then `command` with settings passed as environment variables.

**Never run two installers on the same node at once.** A duplicate manual run alongside
the Ansible task left two `curl` processes racing to write `/usr/local/bin/k3s`. Both
had to be killed.

**The link to GitHub is slow (~115 KB/s).** Copy the k3s binary between nodes rather than
downloading twice. Expect container image pulls (~1.5 GB total) to take hours, and stage
the ArgoCD sync rather than letting everything pull at once — otherwise large pulls
compete and pods sit in `ImagePullBackOff` looking like failures when they are just queued.

**`KUBECONFIG` is per-shell.** `kubectl` failing with `localhost:8080 connection refused`
means the variable is not set in that window, not that the cluster is down.

**Files on `/mnt/d` report mode 0777.** SSH refuses world-readable private keys, and
`kubectl` warns about the kubeconfig. Keep keys and `~/.kube/config` inside WSL.

**On RHEL:** the package is `nfs-utils`; firewalld silently kills cross-node pod traffic
if `8472/udp` is closed (nodes join, pods start, traffic vanishes — reads as an
application bug); SELinux enforcing needs `k3s-selinux` from `rpm.rancher.io`.

**`INSTALL_K3S_SKIP_DOWNLOAD=true` also skips the SELinux RPM.** The two are the same
switch inside the k3s installer: skipping the download skips `k3s-selinux` as well, and
it says so in one quiet line — `[INFO] Skipping installation of SELinux RPM`. Node-2
joined and went `Ready` without the policy, under SELinux **enforcing**, with no AVC
denials only because nothing was scheduled on it yet. node-2 is the `apps` node, so
ArgoCD, Keycloak, ingress-nginx and cert-manager all land there, and the denials would
have arrived later looking like unrelated container failures. `ansible/site.yml` now
installs `k3s-selinux` explicitly in the prep play (`k3s_selinux_rpm`), pinned to the
same 1.6-1.el9 that node-1 runs. Check with `rpm -q k3s-selinux` on **both** nodes.

**Check a command's exit status, especially over a flaky link.** A join step printed
"detached install started" while the SSH that was supposed to start it had actually
timed out — the script had no `||` guard on that last call. What gave it away was
`/root/k3s-join.sh` still being mode `0644`: the `chmod 700` in the same command had
never run. Before retrying anything remote, look at what the previous attempt really
left behind (`ls -l`, the log file, `systemctl is-active`), because a half-finished
step and a not-started step need different handling.

**A pinned version does not pin the source.** The Sealed Secrets chart repo
`bitnami-labs.github.io/sealed-secrets` now 404s on `index.yaml` — the project moved to
`bitnami/sealed-secrets`, and Helm reports it as "not a valid chart repository or cannot
be reached". Same chart and same pinned 2.16.2 at `https://bitnami.github.io/sealed-secrets`.

**A Helm value that does not exist is accepted in silence.** `applicationSet.enabled` has
no meaning in argo-cd chart 7.7.11; `helm template --set applicationSet.enabled=false`
renders the controller exactly as `=true` does. `dex.enabled` and `notifications.enabled`
are real, which is what made the difference invisible — those two pods were correctly
absent while the ApplicationSet controller ran with **no requests and no limits at all**.
`replicas = 0` is the supported way off. When a component you disabled is still running,
check the key exists before assuming the cluster is wrong.

**The root Application cannot ship inside the argo-cd release.** Helm resolves the kind of
every rendered manifest *before* applying any of them, and this chart keeps its
`argoproj.io` CRDs under `templates/`, not `crds/`. So `Application` is an unknown kind at
mapping time, the entire release is rejected, **nothing is applied, and retrying never
helps** — the CRDs the retry needs are in the release that keeps failing. It is now a
second tiny release, `terraform/bootstrap/charts/root-app`. Do not merge it back in.
`kubernetes_manifest` does not work either: it dry-runs at *plan* time.

**`helm_release` holds one connection open for the whole install when `wait = true`.**
ArgoCD is ~816 MB of images here, and the apply died with `http2: client connection lost`.
`wait = false` submits the manifests and returns, so the pulling happens inside the
cluster where the workstation's VPN is irrelevant. The cost is that Terraform no longer
confirms ArgoCD is healthy — check it separately with `kubectl rollout status`.

**Identical failures are not network failures.** Five applies failed at the same step,
after the same ~40 seconds, with the same message. That consistency ruled the VPN out and
pointed at a deterministic cause. The opposite shape — `dial tcp … i/o timeout`, failing
everywhere at once — is the VPN. A hypothesis worth testing cheaply: a 266 KB POST with
`--dry-run=server` creates nothing and proves whether large writes survive the tunnel.
Here they did, which refuted the HTTP/2 and MTU theories.

**Push from WSL, not from Windows.** The GitHub SSH key lives in WSL
(`~/.ssh/id_ed25519_github`). Windows git fails with `Host key verification failed`, and
over HTTPS it fails differently again: Git Credential Manager cannot prompt from a
non-interactive shell (`/dev/tty: No such device`). Note also that
`http.sslVerify=false` is set in the workstation's global `.gitconfig`, so every git
HTTPS connection on that machine is unverified — a VPN TLS-interception workaround worth
replacing with a proper CA.

**Guard patterns can match themselves.** `pgrep -f "k3s-install.sh"` matched the very
`bash -c` that carried the pattern, so the "is an installer already running?" check
reported yes on an idle node. Write it as `[k]3s-install\.sh` — the running command
line then contains `[k]3s-install.sh`, which that regex does not match.

---

## 9. Memory budget

~3.6 GB usable per node. Requests are what Kubernetes schedules on; the sum of *limits*
on node-2 deliberately exceeds capacity.

| node-1 (data) | limit | node-2 (apps) | limit |
|---|---|---|---|
| k3s server | ~600 MB | k3s agent | ~350 MB |
| erp-postgres | 1024 MB | ArgoCD (4 components) | 816 MB |
| keycloak-postgres | 384 MB | Keycloak | 1280 MB |
| redis | 256 MB | ingress-nginx | 256 MB |
| | | cert-manager ×3 | 384 MB |
| | | cnpg-operator | 192 MB |
| | | pgbouncer | 256 MB |

Keycloak's heap is capped explicitly at 768 MB. Do not remove that and let
`MaxRAMPercentage` decide — its container default sizes the heap alone to ~70% of the
limit, then metaspace and thread stacks push the process over it, and it surfaces as an
OOMKill with no heap error in the logs.

ArgoCD runs without dex and notifications. The ApplicationSet controller is switched off
with `replicas = 0`, **not** with an `enabled` flag — that flag does not exist in chart
7.7.11 (§8). Re-enabling any of the three costs 150–250 MB that node-2 does not have spare.

Measured on node-2 with ArgoCD running and nothing else deployed yet: **608 Mi requests,
1216 Mi limits** out of 3693 Mi allocatable. The ArgoCD limits above (816 MB) understate
what the chart actually sets — the four components come to 1216 Mi. Everything still to
be placed on node-2 (Keycloak, ingress-nginx, cert-manager, cnpg, pgbouncer) has to fit
in what is left, so verify before adding anything unsized.

---

## 10. Application slice (2026-10-19)

Worked from a second workstation (`MSI`, repo at `C:\Users\ROSACE2\Desktop\multi tenant\saas`).
It has **no WSL Ubuntu, no kubeconfig and no FortiClient**, so nothing above was touched
or re-checked from there; §3–§4 are still as last observed on 2026-10-18.

Done in `app/` (see `app/README.md`):

- `@erp/contracts` — envelope schema with the tenant-XOR-platform invariant.
- Migrations `platform/0001_tenant.sql`, `0002_rbac.sql` and the runner `scripts/migrate.mjs`
  (one `schema_migrations` per schema, refuses to run as anyone but `erp_migrator`).
- `@erp/testing` — isolation suite connecting as `erp_app`. It passes on a clean database
  and fails (8 of 12) when `FORCE` is dropped and `erp_app` is given `BYPASSRLS`.
- `.github/workflows/app.yml` — **written but never run**: nothing was pushed from `MSI`.

Verified locally against **PostgreSQL 14** binaries already on that machine, not the 17.2
the cluster and `dev/docker-compose.yml` use. Docker Desktop there cannot pull images: the
host reaches Docker Hub, but the daemon's internal proxy (`http.docker.internal:3128`)
times out. RLS, `FORCE` and `current_setting` behave the same in 14 and 17. CI on 17.2
is still the real check.

**Update 2026-11-22:** Docker on `MSI` pulls images now. Postgres 17.2 and Redis run from
`app/dev/docker-compose.yml`, so the suite runs on 17.2 locally. Keycloak 26.0.7 (the version
the cluster pins) runs there too, opt-in with `npm run auth:up` and realm `erp` imported from
`app/dev/keycloak/erp-realm.json`. It is `start-dev` with its built-in database, for local work
only; nothing was deployed to the cluster. The cluster's Keycloak (`gitops/apps/keycloak.yaml`)
does not import that realm yet.

**Update 2026-11-29:** tenant provisioning (`POST /admin/tenants/provision`) creates the tenant, its
subscription, and in Keycloak the group `/tenants/<tenant id>` (`tenant_id` attribute) plus the first
`tenant-admin`, through the new confidential client `erp-platform-core` in the dev realm. Checked by hand
against the local Keycloak 26.0.7: group attribute, required actions, role, idempotent retry, refusal of a
user from another tenant or a staff email, 503 on a wrong secret. The automated test uses a fake admin API.
Not done: the new admin gets no password until Keycloak can send its action email (SMTP, Q15); hard delete
does not remove the Keycloak group or users yet.

**Update 2026-11-29 (front):** `app/portals/` — Angular 21 + PrimeNG on the Freya template, two apps:
`subscription` (staff, :4200) and `main` (tenant users and the ERP, :4201), sharing Freya's layout in
`shared/`. Both build and render locally with Node 22.23.5 (nvm). Shells only: no login, no API calls
until the HTTP gateway and SSO tasks. Angular 21 needs Node 20.19+, the services still run on 18.

**Update 2026-11-29 (gateway):** `services/gateway` now has an HTTP server (`src/server.ts`, Node `http`
+ `fetch`, no new dependency): bearer token → `TokenVerifier` → tenant: `resolveRequest` + envelope /
platform: `{ platform: { roles, actingOnTenantId } }` from the `x-erp-acting-on` header (uuid, staff only,
ignored for tenant tokens) → signed envelope → platform-core. Only `content-type` and `accept` are
forwarded from the client, so a forged `x-erp-ctx` never reaches upstream. CORS for :4200/:4201.
`npm run gateway` (dev defaults) listens on **:8081** — Apache `httpd` holds 8080 on the dev box.
Verified with real Keycloak tokens: superadmin `GET /catalog` 200; acme-admin `GET /subscription` 403
"unknown tenant" until the `KC_DEV_TENANT_ID` row existed in the local DB, then 404 "no subscription"
(reached platform-core under its own tenant). Not done: no rate limiting, no audit log of rejected tokens
beyond a console line, no deployment manifest.

**Update 2026-11-29 (SSO):** both portals log in through Keycloak (Authorization Code + PKCE, keycloak-js
26.0.7) and call the API through the gateway with the bearer token. Checked in the browser against the local
stack: superadmin → subscription app, acme-admin → main app, both `GET /catalog` 200 via :8081; a tenant user
is refused by the staff app; logout ends the Keycloak session. Keycloak and gateway URLs are hard-coded to
localhost in `app/portals/shared/auth/auth.ts` until the portals are deployed.

**Update 2026-11-29 (Tenant subscription screen):** the subscription app has `/tenant-subscription`: open a
tenant by id, see its subscription, assign (POST) or change pack (PUT) from the latest published version of each
pack. Checked in the browser as superadmin: assign → 201, a monthly→yearly change shows the API's 409 message,
a valid change shows the proration. The local dev tenant "Acme (dev)" is now on test pack `p012f57f8_7` (left
by an earlier test run). No portal unit-test runner is set up yet; the screen is checked in the browser only.

**Update 2026-11-29 (My subscription screen):** the main app has `/my-subscription`: pack + version, status,
price, period dates, and every catalog feature by module — included ones checked, the rest greyed with a lock,
never hidden. Included features come from `GET /entitlement`, since `GET /subscription` does not list them.
Checked in the browser as acme-admin on "Acme (dev)". The local catalog is full of test-fixture modules
(`m…`/`v…` codes, left by the integration tests), so the list is long locally; a clean DB shows only real modules.

**Update 2026-11-29 (New tenant screen):** the subscription app has `/new-tenant` (name, pack, admin email →
`POST /admin/tenants/provision`), linking to Tenant subscription with `?id=`. `npm run dev` now reads
`KC_PLATFORM_CORE_SECRET` from `app/dev/.env`, so local provisioning works (it answered 503 before). Checked in the
browser as superadmin: "Globex (dev)" created on pack `p012f57f8_7` with admin `admin@globex.test`. That admin has
no password (Keycloak requires verify-email + update-password and local Keycloak sends no mail): set one in the
Keycloak admin console to sign in as them. The partial-failure path (e.g. email already used by another tenant)
was not exercised in the browser; the backend e2e test covers it.

**Update 2026-11-29 (Packs screen):** the subscription app has `/packs`: the unassigned-features list (active,
in no published pack) and, per pack, its latest version's features as checkboxes by module. Draft → save
features (`PUT /admin/pack-versions/:id/features`) and publish; published → "New draft". Editing for super-admin
and product-admin; the API's 400/403/409 messages are shown as-is. No create-pack or price controls yet (price is
`pricing-admin`, part of "Admin Portal: … pricing"). Checked in the browser as superadmin on a throwaway pack
`zui_check`: payroll without employee → 400 shown; valid save; publish without price → 409 shown; publish after
pricing via `npm run call` → features leave the unassigned list; New draft copies the features. `zui_check` v1
(9.00 EUR, published) and its v2 draft are left in the local DB.

**Update 2026-11-30 (backend restructure):** `platform-core` is split into four capability modules under
`src/modules/` (`tenancy`, `catalog`, `commerce`, `access`), each with domain / application / infrastructure /
presentation layers. Data access moved from raw SQL to Drizzle (tables in each module's `infrastructure/schema.ts`);
raw SQL stays only in the allowlist in `app/architecture/no-sql.ts`, whose legacy list is now empty. Cross-module
calls go through tokens from `@erp/contracts/src/modules` (commerce asks tenancy via `TenancyApi.state`). Errors are
`AppError` plus one global filter; the entitlement cache is busted through the `CacheBuster` port; the tenant
transaction is the `TenantTx` port. Architecture tests (`app/architecture/`) run in `npm test`. HTTP behaviour is
unchanged. Suite: 215 tests, all passing; the only pre-existing case removed is the `scope.test.ts` check that
`scopeFilter` refused a non-identifier (it now returns a Drizzle fragment). Design:
`docs/superpowers/specs/2026-11-30-backend-clean-architecture-design.md`. The e2e tests still sit in the old
folders (`catalog/`, `pack/`, `role/`, `tenant/`, ...) beside the modules.

**Update 2026-11-30 (restructure review fixes):** a pool checkout (`dbOfPool`, or a second tenant transaction)
inside an open tenant transaction now throws instead of risking a pool deadlock; `runForNewTenant` refuses an id that
already has a tenant row. Table ownership is checked per `schema.table` across every module file (a new module
registers its own `pgSchema` in `SCHEMA_OWNERS`); the raw-SQL scan is case-insensitive and also covers `scripts/`.
`shared/` keeps only framework-free files at its root (`admin-for.ts` moved to `shared/presentation/`,
`entitlement-cache.ts` to `shared/infrastructure/`). Suite: 229 tests, all passing.

**Update 2026-11-30 (HR slice 1, branch `hr-module`):** first business module, `services/platform-core/src/modules/hr/`,
feature `hr.employee` only. Migration `app/migrations/hr/0001_employee.sql`: `hr.department` (tree, name unique among
siblings), `hr.employee` (login link unique per tenant, manager, status `active|left`), `hr.contract`; RLS forced,
composite FKs. Routes: `/hr/departments` (GET/POST/PATCH/DELETE), `/hr/employees` (GET list/one, POST, PATCH),
`/hr/employees/:id/contracts` (GET/POST), `/hr/me` (self-access, feature only). Reads and writes go through
`scopeFilter`: out of scope → 404. A write may only point at a parent, department or manager inside the caller's
write scope (otherwise 400 "not found", as for a nonexistent id); a top-level department needs tenant scope; under
`self` scope an employee cannot change their department, login, status or manager (403). Cycles (department under its own
subtree, manager through their own chain) → 409; a department with employees or children is not deleted (409);
employees are never deleted (`left` + `leftOn`). Manifest `modules/hr/manifest.json`: `hr.employee`, `hr.leave`,
`hr.attendance`, nine permissions, roles "HR Manager" / "HR Employee", two menu items; it passes the sync in a
rolled-back test; synced into the local catalog on 2026-11-30 (acme (dev) moved to pack `dev_hr`, acme-admin holds HR Manager at tenant scope). Access fills `employeeId`/`departmentId` through the
`PeopleDirectory` port (MODULE_CONTRACT, "Not in the contract yet"); the old shortcut is gone. The `hr` migration is
applied to the local dev DB. Not done: leave, attendance, approval chains, documents (the export cannot carry bytea
yet), pagination. Portal: main app `/hr/employees` (table, create/edit, mark as left, contracts dialog, CSV export) and `/hr/departments` (tree path, create/edit/delete), on Freya's CRUD page, `projects/main/src/pages/hr/`; write buttons shown only with the write permission; checked in the browser as an HR Manager (create, edit, contract refused then added, 375px width). The module sections of the main menu come from `GET /me/navigation` (`projects/main/src/module-menu.ts`): no permission → absent, not in the pack → a lock item leading to My subscription; checked in the browser for all three cases. `APP_MENU` now also takes a signal. Suite: 254 tests, all passing after the review fixes. `subscription.e2e.test.ts` sometimes
hits its 5 s timeout under full-suite load; it failed that way before this work too and passes alone.

**Update 2026-12-01 (HR slice 2, branch `hr-module`):** feature `hr.leave`. Migration `app/migrations/hr/0002_leave.sql`:
`hr.leave_type` (name unique per tenant, `paid`, `annual_days` NULL = no balance kept) and `hr.leave_request` (employee,
type, dates within one calendar year, working `days`, status `pending|approved|rejected|cancelled`, decision by login
`sub` + time + note); RLS forced, composite FKs. A cancelled request keeps the decision it had (who approved leave that
was later cancelled); pending never has one. Code: `modules/hr/{domain,application,infrastructure,presentation}/leave*.ts`.
Routes under `/hr/leave` (feature `hr.leave` on all): `GET/POST types`, `PATCH types/:id` (create/update need
`hr.leave.approve` at **tenant** scope, else 403; no delete), `GET requests`, `POST requests`,
`POST requests/:id/approve|reject|cancel`, `GET balances?employeeId=&year=`. Rules: days = Monday–Friday count (no public
holidays: a `shortcut:`), zero → 400; crosses a year → 400; overlaps a pending/approved request → 409; employee left → 409;
beyond the balance (allowance − approved − pending, per type with `annual_days`, per year) → 409; the employee row is
locked (FOR NO KEY UPDATE) so two concurrent requests cannot both pass. Access is over the request's employee:
`hr.leave.read|write|approve` scope through `scopeFilter`, plus one relationship: the employee's direct manager (their
own active record, looked up fresh in the transaction, not from the cached context) reads and decides without any
permission. So `GET requests`, `GET balances` and approve/reject declare no `@RequirePermission`; the application filters
and fails closed. Nobody decides their own request (403); not readable → 404; readable but not allowed → 403. Nav item
`leave` added to the manifest and synced into the local catalog; `0002` applied to the local dev DB; `hr.leave` was
already in pack `dev_hr`. Tests: `domain/leave.test.ts`, `infrastructure/leave.repository.drizzle.test.ts` (use cases on
the real DB: cross-tenant, overlap, balance, manager approval, own request, concurrency — fails if the lock is removed),
`src/hr/leave.e2e.test.ts` (guards and JSON shapes). Suite: 272 tests, all passing. Not done: half days, public holidays
and work patterns, carry-over between years, accrual, approval chains beyond the direct manager (or a delegate while the
manager is away), notifications, pagination; "today" for cancelling approved leave is UTC, not the tenant's time zone.
Review fixes: impossible dates (`2025-02-30`) are a 400 (the `Day` validator round-trips; `Date.parse` rolls them over),
and an employee whose record is `left` still cannot decide their own request. Portal: `pages/hr/leave.ts` in the main
app (route `/hr/leave`, menu item from the manifest): balance cards for the caller's own record, requests table with
Mine / To decide / All, request dialog (another employee when the caller can see them), approve/reject with a note,
cancel, and a Leave types dialog for `hr.leave.approve`. Checked in the browser as acme-admin: request for Amira,
5 working days, approved with a note. Local dev data: acme has types "Annual leave" (25 days) and "Sick leave" (no
balance); acme-user holds HR Employee at self scope.

**Update 2026-12-06 (HR attendance, step 1 of 3 — presence, branch `claude/hr-attendance-task-84247a`):** design agreed
with the owner in `docs/superpowers/specs/2026-12-06-hr-attendance-planning-design.md` (two features `hr.attendance` +
`hr.planning`; step 2 planning, step 3 holidays + overtime/absence report). Migration `hr/0003_attendance.sql`:
`hr.settings` (one row per tenant: default IANA `timezone` 'Africa/Tunis', `require_location`), `hr.employee.timezone`
(NULL = tenant default), `hr.attendance_entry` (clock_in/out as timestamptz, a snapshot of `timezone` and local
`work_date` at clock-in, source clock|manual, IP + lat/lng/accuracy per punch, created/updated by; at most one open
entry per employee via a partial unique index; overlaps refused in the app under the employee row lock; shift ≤ 24 h).
The gateway now puts `clientIp` (socket peer) in the signed context — **shortcut**: behind ingress-nginx that is the
ingress pod; read X-Forwarded-For when the gateway is deployed. Routes `/hr/attendance`: `GET/PUT settings` (PUT: tenant
scope on the new `hr.attendance.manage`), `GET entries?from&to[&employeeId]` (≤ 92 days), `POST clock-in|clock-out`
(`hr.attendance.write`, oneself, server time), `POST entries`, `PATCH/DELETE entries/:id` (direct manager or
`hr.attendance.manage` over the employee, never oneself). IP/location shown only to the employee and to who may correct.
Manifest: `hr.attendance.manage` (HR Manager), nav item Attendance; synced to the local catalog; 0003 applied locally.
Portal: `pages/hr/attendance/` (punch card, entries grouped by day and employee with day totals, add/correct dialog,
settings dialog) and a Time zone field in the employee dialog. Location is asked when the tenant requires it, or read
silently when the browser already allows it. Tests: domain + `src/hr/attendance.e2e.test.ts`; `ng build main` passes.
**Not checked in the browser** (needs the owner's sign-in). Pre-existing failures, not from this work:
`architecture.test.ts` → `tenancy.module.ts` imports `pg`, and `platform.tenant_directory` defined by tenancy.

**Update 2026-12-06 (HR planning, step 2 of 3):** feature `hr.planning` (`.read`, `.write`, `.approve`; HR Manager all, HR
Employee read). Migration `hr/0004_planning.sql`: `hr.department_manager` (its own table: a `department.manager_id` FK would
close an FK cycle with `employee.department_id`, which `tenantTables` — export, hard delete — refuses), `hr.work_pattern`
(company-wide, `week` = 7 jsonb range lists Monday first), `hr.pattern_assignment` (pattern from a start date),
`hr.planning_override` (one day), `hr.planning_week` (a confirmed week = a **snapshot** of the 7 days + zone, per employee),
`hr.planning_log` (confirm / reopen / override; no UPDATE/DELETE for erp_app). Ranges are local 'HH:MM'; an end not after
its start runs into the next day. Rules: the manager of a department **heads** it and every department below (no permission
needed); nobody plans, confirms or reopens their own planning (a manager's own is confirmed one level up); a confirmed week is
locked, only a head overrides a day in it (logged), others reopen first; pattern and assignment changes never reach a
confirmed week. Naming a department manager needs tenant scope on `hr.department.write`. Routes `/hr/planning`: `patterns`
(write: tenant scope on `hr.planning.write`), `GET ?from&to&departmentId|employeeId` (≤ 62 days), `assignments`, `PUT days`,
`POST weeks/confirm|reopen` (per member; the rest are reported as skipped). shortcut: the head's subtree is computed from the
whole department tree in TypeScript. Portal: `pages/hr/planning/` (department week grid with Confirm / Reopen, click a name
for that employee's month, day dialog, pattern assignment, patterns dialog) and a Manager field in the department dialog.
Tests: `domain/planning.test.ts`, `src/hr/planning.e2e.test.ts`; 0004 applied and manifest synced locally. Not checked in the
browser; `hr.planning` was later added to Dev HR (v10, v11).

**Update 2026-12-06 (HR time report, step 3 of 3):** migration `hr/0005_report.sql`: `hr.holiday` (one per date) and
`hr.settings.late_grace_minutes` (default 5, 0–120; in the Attendance settings dialog). Holidays: `/hr/planning/holidays`
(read `hr.planning.read`, write tenant scope on `hr.planning.write`; a Holidays button on the Planning page); new leave
requests skip them when counting days (existing requests keep their count). Report `GET /hr/report?from&to&departmentId|employeeId`
(guard on `hr.attendance`, `hr.planning` checked in the application since the guard takes one feature): computed on read in
`domain/report.ts` — holiday/leave plan 0, overtime per day and per ISO week (worked − planned when positive), late / left
early beyond the grace counted in full, absent = planned past day with no punch. Rows: planning and attendance both readable,
or the department-manager relationship (`planning.ts` now exports `plannedDays`). Known limits: one entry over lunch counts
the break as worked; a week cut by the period counts only its days inside it. (Fixed 2026-12-13: the planning week grid
and month now mark holidays, `holiday` name on each `GET /hr/planning` day, `minutes` 0 like the report, ranges kept so a
confirmed snapshot is unchanged. Approved leave too: `leave: true`, 0 h, shown as "Leave" without its type; the
planning service now takes the leave repository.)
Portal: `pages/hr/report/` (department + week/month totals, a name opens the day-by-day detail), nav item "Time report"
(`hr.attendance.read`), `department-options.ts` shared by Planning and Report. Tests: `domain/report.test.ts`,
`src/hr/report.e2e.test.ts`; 0005 applied and manifest synced locally. Checked in the browser 2026-12-06 (holiday add,
grace setting, week and month report with the expected figures). **Gap found:** a tenant's system roles are copied from
`platform.system_role` only at tenant creation (`seedSystemRoles`), so permissions added to a manifest later
(`hr.attendance.manage`, `hr.planning.*`) never reach existing tenants, and the role dialog cannot add them by hand. Fixed in the
local dev DB by hand first, then in code: `seedSystemRoles` is now additive (missing roles and grants only; a custom role
that took a template's name is left alone) and `npm run catalog:sync` reruns it for every tenant in `tenant_directory`, one
transaction each under its own `app.tenant_id`, after all manifests synced. Additive only: a permission dropped from a
template stays granted. Test: rerun case in `access/infrastructure/role.repository.drizzle.test.ts`.

**Update 2026-12-01 (tenant users and access, branch `hr-module`):** design
`docs/superpowers/specs/2026-12-01-tenant-users-design.md`, plan `docs/superpowers/plans/2026-12-01-tenant-users.md`.
Migration `platform/0012_tenant_user.sql`: `platform.tenant_user` (id = Keycloak `sub`, email unique per tenant,
`status` active|disabled, FORCE RLS) and a composite FK `user_role (tenant_id, user_id) → tenant_user` **NOT VALID**
(older rows are not checked; run `VALIDATE CONSTRAINT` once every environment is backfilled). Tenancy owns the table
and the Keycloak calls; access reads it through a declared read-only mirror (`READ_ONLY_MIRRORS` in
`architecture.test.ts`). Routes, tenant-admin only: `GET/POST /users` (create = Keycloak user in `/tenants/<id>`,
no realm role, temporary password, then the row; if the row fails the Keycloak user is disabled and the orphan is
logged), `PUT /users/:id/status` (GET+PUT the full Keycloak user, logout on disable; 409 on your own id),
`PUT /users/:id/roles` (replace all, scope per role). A disabled user resolves to no permissions; status and role
changes bust `tenant:<id>:user:<uid>:perms` after commit. Provisioning also writes the first admin's row. Portal: an
Administration section for `tenant-admin` with `pages/admin/users.ts` and `roles.ts` (permission picker built from
the permissions existing roles hold — `/catalog` lists none; a grantable-permissions endpoint is a follow-up).
Suite: 284 tests passing. Checked against the real local Keycloak: create (409 on a duplicate email), first sign-in
forces a new password, disable/enable keep the names, roles and the Roles page work in the browser.
Known limits: a disabled tenant-admin keeps the `admin` flag until their access token expires (≤ 300 s); the 409 on
create reveals that an email exists anywhere in the realm; if the compensation itself fails, the email stays taken
until the Keycloak user is removed in the console (look for the "orphaned Keycloak user" error log). Local dev data:
`tenant_user` rows for acme-admin and acme-user were inserted by hand; test users `sami@acme.local` (HR Employee,
self) and `lina@acme.local` (HR Manager, department) and custom role "Leave clerk" exist in "Acme (dev)". The
`hr-module` worktree needs its own `app/dev/.env` (copied from the main checkout) for core to reach Keycloak.

**Update 2026-12-06 (subscription portal, frontend layout, dev data cleanup; on `main`):**
- **Subscription portal (staff, :4200):** menu Home, Tenants, New tenant, Packs, Staff. Home is a dashboard
  (tenant counts, packs on sale, newest tenants, role-based shortcuts). Tenants lists every tenant with search and
  a status filter; a row opens `tenants/:id` (header, subscription, assign/change pack). Staff (super-admin only)
  lists platform-role Keycloak users and creates them, changes their roles and disables them; your own account is
  read-only.
- **Tenant directory:** `platform.tenant` is FORCE RLS and no role bypasses it, so no query could list tenants.
  Migration `platform/0013_tenant_directory.sql` adds `platform.tenant_directory` (id, name, status, created_at;
  **no RLS** — any `erp_app` connection can read every tenant's name and status, the accepted cost), kept in step
  by an AFTER trigger on `platform.tenant` that runs in the caller's transaction, and backfilled with FORCE RLS
  lifted for that one statement. Read only by `GET /admin/tenants` (any staff role). **Other environments need
  `npm run migrate`.**
- **Staff API:** `GET/POST /admin/staff`, `PUT /admin/staff/:id/roles`, `PUT /admin/staff/:id/status`, all
  super-admin; 409 on your own id, 404 on a non-staff user, 503 without Keycloak. Keycloak is the only store (staff
  are users with a platform role and no tenant group). Removing a role logs the user out. Shortcut: `listStaff`
  reads at most 1000 users per platform role.
- **Frontend layout:** both portals are one folder per page; the page owns API calls, state and toasts, and
  presentational children take inputs and emit outputs (`.claude/skills/angular-structure`). Every page is split.
- **Known limit hit:** a tenant cannot change to a pack in another currency or billing cycle (409, `assertSameTerms`,
  waits on the Q13 period reset rule), and a tenant has exactly one subscription row, so there is no
  cancel-and-buy route either. Locally, Globex (dev) and both zied company tenants were moved from EUR test packs
  to Dev HR v2 by a direct DB edit (fresh period from 2026-12-05; their change history was deleted with the packs).
- **Dev data cleanup (local only):** test tenants, packs, modules and their rows deleted from Postgres in one
  transaction (the `frozen` triggers on `pack_feature`/`pack_version` disabled inside it and re-enabled); Dev HR v1
  and a v3 draft removed; test tenant groups and test users (`owner-db7bfe@example.test`, `test.support@erp.local`)
  removed from Keycloak. The realm-import group `/tenants/acme` stays: it holds `acme-admin` and `acme-user`.

**Update 2026-12-06 (Phase 6 module guarantees):** `architecture.test.ts` gains a "module contract" check for every module
that ships a `manifest.json`: each controller has a class-level `@RequireFeature` naming one of its own features, and module
code never imports `pg` or calls `dbOfPool` (tenant transaction only). Three fixtures break it on purpose. The two earlier
architecture failures are fixed: the tenant-directory pool provider moved into `tenancy/infrastructure/`, and
`tenant_directory` is listed as a tenancy table. `npm test`: 314 passed. HR approval chains parked as Q16; second module waits on Q3.

**Update 2026-12-06 (grantable permissions):** `GET /roles/permissions`, tenant-admin only, returns every active catalog
permission (`CatalogApi.activePermissions()` with no argument). The main portal's Roles dialog offers those instead of the
permissions existing roles happen to hold, plus the open role's own (it may hold a deprecated one). e2e in
`src/role/role.e2e.test.ts`; `ng build main` passes; not checked in the browser.

**Update 2026-12-06 (tenant-user polish):** the eight review leftovers are fixed (see Task_Plan Phase 7). `apiMessage` now
lives only in `portals/shared/api/api-message.ts` and adds plain sentences for `FEATURE_NOT_ENTITLED` / `PERMISSION_DENIED`
(the subscription portal gets them too). New architecture rule `mirror-write`. `npm test` 320 passed with
`--maxWorkers=2`; with default parallelism a few unrelated e2e tests hit vitest's 5 s timeout on this machine (different
ones each run). Both portals build; nothing browser-checked.

**Update 2026-12-06 (employee ↔ login link):** the employee dialog asked for the login's Keycloak id, which HR could not
find (`GET /users` is tenant-admin only and shows no id). Now: `GET /hr/logins` (`hr.employee.write`, 403 under self scope)
lists the tenant's sign-in accounts through `TenancyApi.logins`, and the dialog's "User account" field is a searchable
dropdown; a login already linked to another visible employee is greyed out with that employee's name. A link must name one
of the tenant's logins: create and update answer 400 "login not found" otherwise (`TenancyApi.hasLogin`; no FK can cross
into `platform.tenant_user` from the hr schema). One login per employee was already enforced by `UNIQUE (tenant_id,
user_id)` → 409 "this login is already linked to another employee"; a rehire must unlink the old record first. HR e2e tests
now link real logins through `insertLogin` in `@erp/testing` (SQL is allowed only there and in test files). Tests: HR e2e,
architecture and module tests, 64 passed; `ng build main` passes; checked in the browser with acme-admin (list, search,
existing link shown, greyed-out taken login, 409 toast). Known limit: a department-scoped writer may not see a login greyed
out when its employee is outside their scope; the save still answers 409. Commit `49bbacb`.

**Browser check 2026-12-06:** as acme-admin the Roles dialog lists every active permission (`GET /roles/permissions` 200),
scope chips read "Whole tenant / Self / Department", and a failed `/users` load shows the banner without "No users yet".
As acme-user, `/admin/users` and `/admin/roles` land on Access denied, and Home still works. Two loose ends: the Roles
dialog also lists permissions of the e2e tests' throwaway modules (`m0…`) left in the dev database, and Access denied
says "cannot use this application", which is wrong for a tenant user who only lacks tenant-admin.

**Update 2026-12-10 (approval workflow, branch `feature/approval-workflow`):** tenant-configurable multi-level approval engine,
module `services/platform-core/src/modules/workflow/`; leave is the first document type to use it. Design
`docs/superpowers/specs/2026-12-09-approval-workflow-design.md`, plan `docs/superpowers/plans/2026-12-09-approval-workflow.md`.
- **New schema `workflow`.** Migrations `workflow/0001_workflow.sql` (definitions, versions, assignments, requests, decisions;
  FORCE RLS) and `workflow/0002_leave_backfill.sql` (every existing leave request joins a per-tenant "Default" workflow;
  cancelled becomes a withdraw decision; idempotent; FORCE RLS on `hr.leave_request` is lifted for one SELECT inside the
  migration transaction and restored before commit). **An existing database needs a one-time step as superuser, before
  `npm run migrate`:** the `workflow` lines of `app/dev/initdb/01-roles.sql`:
  `CREATE SCHEMA IF NOT EXISTS workflow AUTHORIZATION erp_migrator;`
  `GRANT USAGE ON SCHEMA workflow TO erp_app;`
  `ALTER DEFAULT PRIVILEGES FOR ROLE erp_migrator IN SCHEMA workflow GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO erp_app;`
  `ALTER DEFAULT PRIVILEGES FOR ROLE erp_migrator IN SCHEMA workflow GRANT USAGE, SELECT ON SEQUENCES TO erp_app;`
  (run in database `erp`). `gitops/data/erp-postgres.yaml` `postInitSQL` carries the same lines, so **new** clusters get them; an
  existing cluster database needs the same one-time command, and `postInitSQL` does not rerun on it. Applied on the local dev database; not applied to the cluster.
- **Leave API change.** `POST hr/leave/requests/:id/approve` and `/reject` are **removed**; decisions go through
  `POST workflow/requests/:id/decide`. New `POST hr/leave/requests/:id/resubmit`. `LeaveView` has `workflow` (status, level, the
  choices the caller may make now, revision, canEdit/canWithdraw, stuck, history) instead of `canDecide`. Cancel stays
  `POST hr/leave/requests/:id/cancel`; on a pending request it withdraws through the engine.
- **New routes** (no controller feature guard; the engine checks the caller's entitlement per document type): `GET workflow/inbox` (items waiting on the caller),
  `workflow/admin/*` (definitions, publish, unit assignments, stuck requests and recovery), tenant-admin only.
- **Document types are registered in code**, not read from a module manifest as the spec proposed: leave registers itself with
  the workflow module (`WorkflowApi`). A new module adds its own registration; the manifest does not carry it.
- **Rules decided while building (owner should know):**
  - Whoever files a request for someone else cannot approve it (like the requester: nobody decides what they filed).
  - A manager who has left, or has no login, names nobody; the level's fallback or stuck handling applies (a left employee
    cannot approve either).
  - `GET workflow/admin/definitions` **creates** the tenant's Default workflow if it is missing, so the editor never opens empty.
  - Stale-revision decisions answer 409 before visibility; "refuse needs a comment" is 403; an assignment needs a published version.
- **Portal (main app):** "My approvals" inbox (`?view=decide` opens leave on To decide), Admin → Workflows (editor with
  levels/lines/states, unit assignments, stuck requests with return / move / cancel, comment required), and the leave page shows each request's workflow,
  decide / resubmit / history with level and state names.
- **Tests:** platform-core 298 passing at the last backend commit; the portal has no unit-test runner.
- **Browser check 2026-12-10** (acme-admin, dev): built "Browser check 2 levels" (Manager → HR) in the editor, adding a
  level rewired level 1's pass state to it; ticking role "HR Employee" shows the missing `hr.leave.approve` warning,
  "HR Manager" clears it; published v1–v3, assigned it to Engineering (Backend/web inherit), filed leave for zied
  (it landed on "Manager"; versions pinned per request). Admin, as filer, never sees it in "To decide". A level
  naming nobody with "Block" refuses the submission (409). With the escalation target's login disabled, both test
  requests showed in Stuck requests; Move to HR was refused (nobody there), Cancel worked, Return sent one back and
  admin (filer) edited and resubmitted it: history Submitted → Returned (comment) → Resubmitted. All test data was
  undone (requests cancelled, Engineering back to Inherit, Acme User re-enabled with its role); the unassigned
  "Browser check 2 levels" workflow stays, as there is no delete. A platform-core started before the last fixes
  serves stale code (no role permissions in the directory): restart it after pulling.
- **Follow-ups:** conditions on lines; authorization to leave as a further document type; notifications;
  an approver index (the inbox and the leave list resolve every in-flight request per call); deciding from the inbox itself;
  renaming or deleting a workflow; history shows the actor's login id, not a name; a portal unit test runner.

### Mission orders — first small form (2026-12-10)

- **What:** feature `hr.mission`, document type `hr.mission` on the workflow engine, table `hr.mission_order`
  (`migrations/hr/0006_mission.sql`): employee, destination, purpose, from/to dates, status. Routes `GET/POST /hr/missions`,
  `POST /hr/missions/:id/resubmit`, `POST /hr/missions/:id/cancel` (withdraw, while the workflow allows). Permissions
  `hr.mission.read/write/approve` (HR Manager all three, HR Employee read+write); menu "Mission orders" (`/hr/missions`).
  Same access rules as leave (scope, direct manager reads, approvers read); overlapping pending/approved missions of one
  employee are refused (409). An approved mission cannot be cancelled yet.
- **Transport and costs** (`migrations/hr/0007_mission_transport_costs.sql`): a required transport mode (company_car,
  personal_car, train, bus, plane, taxi, other; rows from before 0007 read `other`) and four optional estimates (transport,
  accommodation, meals, other) in one currency per mission (TND, EUR, USD; TND by default), 2 decimals, never negative.
  The table shows their total. They are estimates on the request only: no actual expenses, advance or reimbursement.
- **Still small:** no advance, printing, or link to attendance yet.
- **Deploy:** `npm run migrate` (hr/0006, hr/0007), `catalog:sync` of the HR manifest, then add `hr.mission` to a pack version.
  On dev, acme was moved to Dev HR v11 (v10's features + `hr.mission`).
- **Checked:** `src/hr/mission.e2e.test.ts` (guards, approve, correction + resubmit, withdraw, overlap, other tenant);
  in the browser as acme-admin: the menu item, the form, filing for zied (landed on the auto-created "Default · Mission
  order" workflow, history shown), withdraw. The test mission is cancelled.

### Dedicated-database tenants (2026-12-12)

- **What:** the super-admin chooses Shared or Dedicated when creating a tenant. A dedicated tenant gets its own database
  `erp_t_<uuid without dashes>` on the same CNPG Postgres cluster (server key `main` only). The tenant record holds
  `db_server`, `db_name`. A dedicated tenant is created in status `provisioning`; only `npm run tenant:provision-dbs`
  (run as `erp_migrator`) creates the database, applies every migration, sets roles/grants/FORCE RLS, copies the catalog and
  sets `active`. No API transition goes into or out of `provisioning` (409).
- **Routing:** `TenantConnectionProvider.run` looks up the location (cached) and uses a per-database pool (`max: 5`, idle
  timeout). Central rows (`platform.tenant`, `tenant_directory`, `subscription*`, `admin_access_log`, `retained_record`) stay
  in the shared database via `runCentral`. `migrate` and `catalog:sync` loop over every dedicated database and exit non-zero
  naming the database on failure.
- **Deploy order:** `migrate` -> `catalog:sync` -> `tenant:provision-dbs`. The provisioning command needs a DIRECT
  connection to Postgres, not the transaction-mode pooler: it takes a session advisory lock.
- **Cluster config (pushed to main; ArgoCD sync not checked, VPN down):** `gitops/data/erp-postgres.yaml` adds a `managed.roles` entry for `erp_migrator`
  with `createdb: true` (same secret `erp-migrator-credentials`) and pooler `max_db_connections: "20"`. ArgoCD applies it after
  a push. NOT CHECKED: no dry-run or YAML parse (VPN down, no yaml tooling on this host). After sync, check
  `SELECT rolcreatedb, rolbypassrls, rolsuper FROM pg_roles WHERE rolname='erp_migrator'` gives `t f f`, and that the managed
  role did not change the migrator's password (connect as it). If the operator objects to managing the bootstrap owner, fall
  back to a one-time `ALTER ROLE erp_migrator CREATEDB` as postgres (postInit SQL only runs on a fresh cluster).
- **Existing dev volumes (one-time):** `ALTER ROLE erp_migrator CREATEDB;` as `postgres`. Fresh dev volumes already have it
  (`app/dev/initdb/01-roles.sql`).
- **Behaviour to know:**
  - Hard delete of a dedicated tenant is refused ("not supported for dedicated tenants yet").
  - A dedicated tenant takes no admin email at creation (`adminEmail` optional for dedicated, required for shared -> 400).
    Its admin is added from the tenant page once it is Active (`POST /admin/tenants/:id/admin-user`, idempotent).
  - A tenant stuck in `provisioning` is resumed by re-running `tenant:provision-dbs` (idempotent).
  - Local dev: `npm run dev` also starts `tenant:provision-dbs --watch` as a separate process (as `erp_migrator`, direct
    connection; `ERP_MIGRATOR_URL` overrides, `ERP_PROVISION_WATCH=0` turns it off), so a new dedicated tenant turns
    Active within about 10 s. Cluster: not built (no app deployed there yet); it needs its own Deployment running the same
    command with the migrator secret, never inside platform-core.
  - The export of a dedicated tenant includes the FK-only copy of `platform.tenant` (status frozen at provisioning) and no
    subscription rows.
  - The gateway entitlement cache (about 45 s) may show a tenant as provisioning briefly after activation.
- **UNVERIFIED - pooler and new databases:** the CNPG 1.25 Pooler sets only the `*` fallback database in PgBouncer, so new
  names route through it, and `max_db_connections` is a supported parameter. The operator creates the auth function
  `user_search` (role `cnpg_pooler_pgbouncer`) in the `postgres` database only; the docs do not say whether auth works for
  databases created later. Check once the VPN is up: from a pod, `psql` through `erp-postgres-pooler-rw` to an `erp_t_*`
  database as `erp_app`; expect success. If it fails with an auth error, create `user_search` in each new database (needs
  superuser, so a postgres-run step, not `provisionTenantDb`). Also: `provisionTenantDb` runs `REVOKE CONNECT ... FROM PUBLIC`,
  so if PgBouncer's auth query runs inside the target database, `cnpg_pooler_pgbouncer` also lacks CONNECT; the fix then needs
  `GRANT CONNECT` to it as well as `user_search`.
- **Pooler capacity:** `max_db_connections: 20` is per database (all users): it caps the shared `erp` pool at 20 (below
  `default_pool_size` 25), and each dedicated database gets up to 20 more. 20 x (1 + N) exceeds Postgres `max_connections`
  (100) at N >= 4 dedicated tenants; values unchanged, revisit before that.
- **Known gaps:** pooler auth unverified (above); Keycloak unchanged (same realm for all tenants); moving an existing shared
  tenant to dedicated is not built; no separate Postgres server per tenant.

**Update 2026-12-13 (move subscribers to a new pack version):** publishing a version still moves nobody (Q1). Packs
page → **Subscribers** panel: tenants per version of the selected pack, and for super-admin **Move N to vX** (confirm
dialog). Routes: `GET /admin/packs/:id/subscribers` (any staff role), `POST /admin/pack-versions/:id/move-subscribers`
(super-admin; target must be the pack's latest published version, else 409). The move runs the existing per-tenant
`change` for every active tenant on another version of the pack — prorated, `subscription_change` row,
`admin_access_log` entry, cache bust each; non-active tenants are skipped, refusals (e.g. other billing cycle) are listed,
the rest still move. Counts come from migration `platform/0015_pack_subscriber.sql`: a global, non-RLS mirror of
`subscription` (`id` = tenant, `pack_version_id`) kept by a trigger in the same transaction, like `tenant_directory`;
commerce reads `tenant_directory` through a declared read-only mirror. Test: `src/subscription/subscription.e2e.test.ts`;
full suite 454 passing; checked in the browser (Dev HR: v11 3, v10 1, v9 1, v2 3 → "Move 5 to v11"; nobody moved yet).
shortcut: the move runs inside the request, one tenant after another; a background job once that takes minutes.
Local dev: 6,108 tenants (mostly e2e leftovers), so anything per-tenant from the browser is unusable here.
Keycloak dev: `superadmin` and `acme-admin` no longer accept `KC_DEV_USER_PASSWORD` (changed by hand in Keycloak at some
point before 2026-12-12); `product` and `pricing` still do.

**Update 2026-12-13 (planning: pattern for a period, and for a group):** `PUT /hr/planning/assignments` takes an
optional `endDate`. No schema change: a period is two assignments — the pattern from `startDate`, and on `endDate + 1`
whatever was in force that day before (unless an assignment already starts then); assignments starting inside the
period are removed. The assign dialog has a **To (optional)** date and shows each assignment as "From X to Y". The
department week has **Assign pattern**: the same dialog with an employee multi-select (every row the caller may edit,
preselected); failures are listed per name, the rest are assigned. Test: `src/hr/planning.e2e.test.ts` (3 passing);
both dialogs checked in the browser, nothing submitted on dev data.
shortcut: group assign is one request per employee from the browser; a bulk endpoint if groups reach hundreds.
