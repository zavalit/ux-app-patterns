# Nextcloud file sharing

Alice and Bob have accounts on two separate Nextcloud applications. Alice has shared `report.pdf` with Bob across them. Bob signs in, accepts the share and has the report among his files.

Bob's part is the journey, performed in a browser as [model/](model/model.yamlld) states it. Alice's part is a fixture, made through the interfaces of Nextcloud before the journey starts.

| Prepared by                            | What it does                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------ |
| `applications` in `mesh.yaml`          | Starts both applications from `deployment/`, and removes them with all their data    |
| `applications` in `mesh.external.yaml` | Checks two applications that already run, and leaves them running                    |
| `accounts`, only in `mesh.yaml`        | Creates Alice's and Bob's accounts, and removes them afterwards                      |
| `fixture`                              | Creates Alice's document and the pending share, and removes exactly these afterwards |

The two suites differ in `applications`, in `accounts` and in where the passwords come from. Fixture, client, model and journey are the same.

[deployment/compose.yaml](deployment/compose.yaml) is the whole deployment: what runs, and the settings of Nextcloud. Whatever the journey needs beyond that is declared in `mesh.yaml`.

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
export ALICE_PASSWORD=… BOB_PASSWORD=…
export NEXTCLOUD_A_URL=https://… NEXTCLOUD_B_URL=https://…
pnpm mesh:nextcloud:external
```

They have to meet these conditions:

- The accounts `alice` and `bob` exist only for tests, use English, and have closed the first-run wizard.
- Bob has no pending share, and neither of them has a `report.pdf`. Otherwise the fixture refuses to start and changes nothing.
- Shares from the other application are not accepted automatically.
- Addresses contain no `index.php`, which is how the official image is set up.

If there are no such accounts yet, copy the entry `accounts` from `mesh.yaml`, with the password of an administrator. It refuses to start if one of them exists, and removes both with all their files afterwards.

`deployment/compose.yaml` can also be started by hand. It has no accounts but `admin`:

```sh
export NEXTCLOUD_ADMIN_PASSWORD=… NEXTCLOUD_A_PORT=8141 NEXTCLOUD_B_PORT=8142
docker compose -p my-nextcloud -f examples/nextcloud-filesharing/deployment/compose.yaml up --wait
export NEXTCLOUD_A_URL=http://host.docker.internal:8141 NEXTCLOUD_B_URL=http://host.docker.internal:8142
```

## What to know

**Use throwaway passwords only.** Mesh records what is typed: Bob's password appears on the console, in `outcome.json`, in `.materialisations/` and in traces. What is published under `prepare/` contains no passwords, neither the data nor the error messages.

**An interrupted run leaves its applications behind.** Ctrl-C ends Mesh without releasing anything. Every run has a Compose project of its own, whose name starts with `mesh-nextcloud-`:

```sh
docker compose ls --all --filter name=mesh-nextcloud
docker compose -p mesh-nextcloud-… down --volumes
```

**Browser and containers use the same addresses**, by default under `host.docker.internal`. Docker Desktop provides that name. On Linux it needs an entry in `/etc/hosts`, and the ports in `compose.yaml` have to be published on an address that the containers reach.

**Accepting the share has the standing `unverified`.** Nothing asks Bob's application whether it took the share over. The last Step shows it from the outside: the report is among his files.

### Nextcloud 34.0.6

- After Bob has accepted, _Shares_ still says "No shares", also when it is reloaded, while _All files_ lists the report. The journey therefore ends in _All files_.
- An application takes five federated shares in twenty minutes, then refuses. The fixture fails with `403, Failed to create share`.
- Between applications without HTTPS, a share that is withdrawn before it was accepted makes the next one from the same account unusable for fifteen minutes. After a failed run, wait that long or restart Bob's application.
