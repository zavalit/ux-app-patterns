# Nextcloud file sharing

Alice and Bob have accounts on two separate Nextcloud applications. Alice has shared `report.pdf` with Bob across them. Bob signs in, accepts the share and has the report among his files.

Bob's part is the journey, performed in a browser as [model/](model/model.yamlld) states it. Everything before it is prepared, in the order that `mesh.yaml` declares:

| Preparation                            | What exists while the journey runs                                            |
| -------------------------------------- | ----------------------------------------------------------------------------- |
| `applications` in `mesh.yaml`          | Both applications, started from `deployment/` and removed with all their data |
| `applications` in `mesh.external.yaml` | Two applications that already run and keep running                            |
| `alice` and `bob`                      | Their accounts, where Bob has already closed the first-run wizard             |
| `report`                               | `report.pdf` among Alice's files                                              |
| `share`                                | Alice's share of it with Bob, which he has not accepted                       |

Each of them is stated once, and the others refer to it: the report to its owner, the share to the report and its recipient, and the browser to the account that signs in. Afterwards each is removed, the last one first.

The two suites differ in `applications` and in where the passwords come from. The rest is the same.

[deployment/compose.yaml](deployment/compose.yaml) is the whole deployment: what runs, and the settings of Nextcloud.

## Run it

From the repository root, with Docker running:

```sh
# Lists what would run, and starts nothing
pnpm mesh:nextcloud --list

# Takes about a minute
pnpm mesh:nextcloud

# In a visible browser, or with a Playwright trace
pnpm mesh:nextcloud --headed
TRACE=true pnpm mesh:nextcloud
```

To record the journey and to replay it, run Mesh twice. A single run with both options fails, because the share is already accepted when the replay starts:

```sh
pnpm mesh:nextcloud --materialise
pnpm mesh:nextcloud --replay
```

### Against applications that already run

```sh
export NEXTCLOUD_A_URL=https://… NEXTCLOUD_B_URL=https://…
export NEXTCLOUD_A_ADMIN_PASSWORD=… NEXTCLOUD_B_ADMIN_PASSWORD=…
export ALICE_PASSWORD=… BOB_PASSWORD=…
pnpm mesh:nextcloud:external
```

The run creates the accounts `alice` and `bob` as the administrator `admin`, and removes them by their names with everything in them. If one of them already exists, it is kept and the run fails. Nobody else may use them meanwhile, so choose other names in the suite if they are in use.

The applications have to meet these conditions:

- They show the English interface.
- Shares from the other application are not accepted automatically.
- Addresses contain no `index.php`, which is how the official image is set up. With it, Nextcloud would open all files instead of the pending shares.

`deployment/compose.yaml` can also be started by hand, which also shows Docker's own messages. It has no accounts but `admin`:

```sh
NEXTCLOUD_ADMIN_PASSWORD=… NEXTCLOUD_A_PORT=8141 NEXTCLOUD_B_PORT=8142 \
  docker compose -p my-nextcloud -f examples/nextcloud-filesharing/deployment/compose.yaml up --wait
export NEXTCLOUD_A_URL=http://host.docker.internal:8141 NEXTCLOUD_B_URL=http://host.docker.internal:8142
export NEXTCLOUD_A_ADMIN_PASSWORD=… NEXTCLOUD_B_ADMIN_PASSWORD=…

# Afterwards
docker compose -p my-nextcloud down --volumes
```

## What to know

**Use throwaway passwords only.** Mesh records what is typed: Bob's password appears on the console, in `outcome.json`, in `.materialisations/` and in traces. What the preparations publish and print contains none.

**Errors of a preparation name the operation and a code, not the reason.** What Docker or Nextcloud wrote is left out, because it may repeat a password. `400 (OCS 107)` for an account, for example, usually means that Nextcloud's password policy did not accept the password. If a start fails, start the deployment by hand as above.

**An interrupted run leaves its applications behind.** Ctrl-C ends Mesh without releasing anything. Every run has a Compose project of its own, whose name starts with `mesh-nextcloud-`. The name is enough to remove it:

```sh
docker compose ls --all --filter name=mesh-nextcloud
docker compose -p mesh-nextcloud-… down --volumes
```

Applications that already ran keep the accounts `alice` and `bob` then, and the next run refuses them. Delete them there first.

**Browser and containers use the same addresses**, by default under `host.docker.internal`. Docker Desktop provides that name. On Linux it needs an entry in `/etc/hosts`, and the ports in `compose.yaml` have to be published on an address that the containers reach.

**Accepting the share has the standing `unverified`.** Nothing asks Bob's application whether it took the share over. The last Step shows it from the outside: the report is among his files.

### Nextcloud 34.0.6

- After Bob has accepted, _Shares_ still says "No shares", also when it is reloaded, while _All files_ lists the report. The journey therefore ends in _All files_.
- An application takes five federated shares in twenty minutes, then refuses. Sharing then fails with `403`.
- Between applications without HTTPS, a share that is withdrawn before it was accepted makes the next one from the same account unusable for fifteen minutes. After a failed run, wait that long or restart Bob's application.
