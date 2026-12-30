# Nextcloud file sharing

Alice and Bob have accounts on two separate Nextcloud applications. Alice signs in and shares `report.pdf` with Bob, who may only view it. Then Bob signs in at his Nextcloud, accepts the share and has the report among his files.

One Scenario of the [model](model/modules/scenario.yamlld), `shared-report`, states what both do and in which order. Each of its Steps belongs to a Touchpoint, which is one of the two applications. `mesh.yaml` states for each Touchpoint where it is and what is typed there. Alice and Bob each have a browser session of their own, and Bob's starts once Alice's has succeeded.

What the two need beforehand is prepared, in the order that the suite declares:

| Preparation       | In `mesh.yaml`                                                                | In `mesh.external.yaml`                            |
| ----------------- | ----------------------------------------------------------------------------- | -------------------------------------------------- |
| `applications`    | Both applications, started from `deployment/` and removed with all their data | Two applications that already run and keep running |
| `alice` and `bob` | Their accounts, created for the run, with the first-run wizard closed         | Their accounts, which already exist and are kept   |
| `report`          | `report.pdf` among Alice's files                                              | The same                                           |
| `share`           | None, because Alice shares the report herself                                 | Alice's share with Bob, not accepted yet           |

Each of them is stated once, and the others refer to it: the report to its owner, the share to the report and its recipient, and what is typed to the accounts: their names and passwords, and the federated ID that Alice shares with. Afterwards everything that was created is removed, the last one first.

`mesh.external.yaml` performs only Bob's part, the Scenario `accepted-share`. A share that Alice makes in the browser disappears only with Bob's account, and there the accounts are kept.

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

# Only Alice's part. Bob's needs hers, so "--touchpoint nextcloud-b" performs both
pnpm mesh:nextcloud --touchpoint nextcloud-a
```

To record both parts and to replay them, run Mesh twice, with the same ports. A single run with both options fails, because Alice has already shared the report when the replay starts. The ports have to be the same, because Alice types Bob's address and the recording contains it:

```sh
export NEXTCLOUD_A_PORT=8141 NEXTCLOUD_B_PORT=8142
pnpm mesh:nextcloud --materialise
pnpm mesh:nextcloud --replay
```

### On pull requests

GitHub runs `mesh.yaml` on every pull request, as [nextcloud-filesharing.yml](../../.github/workflows/nextcloud-filesharing.yml) states. The evidence, with the browser trace, is the artifact `mesh-evidence` of the run.

### Against applications that already run

```sh
export NEXTCLOUD_A_URL=https://… NEXTCLOUD_B_URL=https://…
export ALICE_PASSWORD=… BOB_PASSWORD=…
pnpm mesh:nextcloud:external
```

No administrator is needed. The applications and accounts have to meet these conditions:

- The accounts `alice` and `bob` exist only for tests, use English, and Bob has closed the first-run wizard.
- Alice has no `report.pdf`. If she has one, it is kept and the run fails.
- Bob has no pending share and no `report.pdf`. Nothing checks this beforehand. With another pending share the run fails. With a `report.pdf` of his own it passes, but shows nothing, because the last Step already holds.
- Bob's application does not accept shares from Alice's automatically, which it does if it trusts that server. Otherwise the preparation `share` fails.
- Addresses contain no `index.php`, which is how the official image is set up. With it, Nextcloud would open all files instead of the pending shares.

An administrator can have the accounts created for the run instead: use the entries `alice` and `bob` of `mesh.yaml`, with the administrator's password. Accounts that already exist are then refused. Afterwards both are removed by their names, with everything in them, so nobody else may use them meanwhile.

`deployment/compose.yaml` can also be started by hand, which also shows Docker's own messages. It has no accounts but `admin`, so use the entries of `mesh.yaml` for `alice` and `bob`, as described above:

```sh
NEXTCLOUD_ADMIN_PASSWORD=… NEXTCLOUD_A_PORT=8141 NEXTCLOUD_B_PORT=8142 \
  docker compose -p my-nextcloud -f examples/nextcloud-filesharing/deployment/compose.yaml up --wait
export NEXTCLOUD_A_URL=http://host.docker.internal:8141 NEXTCLOUD_B_URL=http://host.docker.internal:8142

# Afterwards
docker compose -p my-nextcloud down --volumes
```

## What to know

**Use throwaway passwords only.** Mesh records what is typed: the passwords of Alice and Bob appear on the console, in `outcome.json`, in `.materialisations/` and in traces. What the preparations publish and print contains none.

**Errors of a preparation name the operation and a code, not the reason.** What Docker or Nextcloud wrote is left out, because it may repeat a password. `400 (OCS 107)` for an account, for example, usually means that Nextcloud's password policy did not accept the password. If a start fails, start the deployment by hand as above.

**An interrupted run leaves its applications behind.** Ctrl-C ends Mesh without releasing anything. Every run has a Compose project of its own, whose name starts with `mesh-nextcloud-`. The name is enough to remove it:

```sh
docker compose ls --all --filter name=mesh-nextcloud
docker compose -p mesh-nextcloud-… down --volumes
```

Applications that already ran keep the share and the report then, and the next run fails. As Alice, first withdraw the share and then delete the report. Accounts that were created for the run have to be deleted too.

**Browser and containers use the same addresses**, by default under `host.docker.internal`, a name that Docker Desktop provides. Docker on Linux does not have it. Its own address, usually `172.17.0.1`, serves the same purpose there:

```sh
NEXTCLOUD_HOST=172.17.0.1 NEXTCLOUD_BIND_ADDRESS=172.17.0.1 pnpm mesh:nextcloud
```

**Sharing and accepting have the standing `unverified`.** Nothing asks the applications whether they did it. Bob's part shows it from the outside: the share reaches him, and at the end the report is among his files.

**The evidence does not say that Bob's part needed Alice's.** It contains two runs of `shared-report`, each with its Touchpoint. If hers fails, his scope is `skipped`.

### Nextcloud 34.0.6

- After Bob has accepted, _Shares_ still says "No shares", also when it is reloaded, while _All files_ lists the report. The journey therefore ends in _All files_.
- An application takes five federated shares in twenty minutes, then refuses. Sharing then fails with `403`.
- Between applications without HTTPS, a share that is withdrawn before it was accepted makes the next one from the same account unusable for fifteen minutes. After a failed run, wait that long or restart Bob's application.
