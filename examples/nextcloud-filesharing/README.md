# Nextcloud file sharing

Alice and Bob have accounts on two separate Nextcloud applications. Alice signs in and shares `report.pdf` with Bob, who may only view it. Then Bob signs in at his Nextcloud, accepts the share and has the report among his files.

One Scenario of the [model](model/modules/scenario.yamlld), `shared-report`, states what both do and in which order. Each of its Steps belongs to a Touchpoint, which is one of the two applications. `mesh.yaml` states for each Touchpoint where it is and what is typed there. Alice and Bob each have a browser session of their own, and Bob's starts once Alice has done her part.

What the two need beforehand is prepared, in the order that the suite declares:

| Preparation       | What it provides                                                              |
| ----------------- | ----------------------------------------------------------------------------- |
| `applications`    | Both applications, started from `deployment/` and removed with all their data |
| `alice` and `bob` | Their accounts, created for the run, with the first-run wizard closed         |
| `report`          | `report.pdf` among Alice's files                                              |
| `sharing`         | What verifies the share, see below                                            |

Each of them is stated once, and the others refer to it: the report to its owner, the verification to the recipient, and what is typed to the accounts: their names and passwords, and the federated ID that Alice shares with. Afterwards everything that was created is removed, the last one first.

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

## Whether it really was shared

The browser shows that Nextcloud says so. The preparation `sharing` asks Bob's Nextcloud as Bob, and changes nothing there.

In the [model](model/modules/effect.yamlld), the share is one Artifact. Alice's Effect produces it, Bob's consumes it. `sharing` names this Artifact and nothing else of the model, so it is asked after each of the two, live and on replay:

| The Artifact is | Verified if                                                        |
| --------------- | ------------------------------------------------------------------ |
| produced        | exactly one share of `report.pdf` has reached Bob                  |
| consumed        | exactly one has, Bob has accepted it, and he can read the document |

The console and `outcome.json` state the result. `federated-share.<occurrence>.json` next to it contains what was observed: owner, origin, both ids and the state of the share. If the verification fails, the command fails, but Bob's part is performed nevertheless. Without the entry, both are `unverified`.

Bob's account is needed because nobody else can tell. An administrator of Nextcloud 34.0.6 sees neither the received shares of an account nor its files, only how many shares there are.

## What to know

**Use throwaway passwords only.** Mesh records what is typed: the passwords of Alice and Bob appear on the console, in `outcome.json`, in `.materialisations/` and in traces. What the preparations publish and print contains none.

**Errors of a preparation name the operation and a code, not the reason.** What Docker or Nextcloud wrote is left out, because it may repeat a password. `400 (OCS 107)` for an account, for example, usually means that Nextcloud's password policy did not accept the password. If a start fails, start the deployment by hand, which also shows Docker's own messages:

```sh
NEXTCLOUD_ADMIN_PASSWORD=… docker compose -p my-nextcloud -f examples/nextcloud-filesharing/deployment/compose.yaml up --wait

# Afterwards
docker compose -p my-nextcloud down --volumes
```

**An interrupted run leaves its applications behind.** Ctrl-C ends Mesh without releasing anything. Every run has a Compose project of its own, whose name starts with `mesh-nextcloud-`. The name is enough to remove it:

```sh
docker compose ls --all --filter name=mesh-nextcloud
docker compose -p mesh-nextcloud-… down --volumes
```

**Browser and containers use the same addresses**, by default under `host.docker.internal`, a name that Docker Desktop provides. Docker on Linux does not have it. Its own address, usually `172.17.0.1`, serves the same purpose there:

```sh
NEXTCLOUD_HOST=172.17.0.1 NEXTCLOUD_BIND_ADDRESS=172.17.0.1 pnpm mesh:nextcloud
```

**The verification does not show who caused the share.** It finds the share by the name of the file, so one that existed before would look the same. Here Bob's account is new in every run. For the same reason, the name of the Artifact in the model has to be the name of the file.

**Accepting and declining are the same to the model.** Both consume the share. The verification takes it for accepting.

**The evidence does not say that Bob's part needed Alice's.** It contains two runs of `shared-report`, each with its Touchpoint. If hers fails, his scope is `skipped`.

### Nextcloud 34.0.6

- After Bob has accepted, _Shares_ still says "No shares", also when it is reloaded, while _All files_ lists the report. The journey therefore ends in _All files_.
- An application takes five federated shares in twenty minutes, then refuses. Sharing then fails with `403`.
