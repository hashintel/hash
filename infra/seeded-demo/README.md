# Seeded SAP demo

Run HASH locally with the synthetic SAP data, saved embeddings and Atlas graph layout. The snapshot is included in this branch. Setup requires no OpenAI API key or embedding calls.

## Start

Install Docker with Docker Compose v2 and Python 3.10 or later. Start Docker and allow at least 8 GB of memory. The first run downloads container images and builds the small PostgreSQL and Kratos images from this repository. Ports 3000 and 5001 must be free.

From the repository root on this branch:

```sh
python3 infra/seeded-demo/demo.py up
```

Open <http://localhost:3000/entities>. Sign in with **alice@example.com** and **password**, then select **Graph view**. Click a node to inspect its properties and connections. The Example organization and Alice's personal web are both available in the account.

The command checks snapshot checksums, restores empty databases, extracts the Atlas layout, starts the services and checks the restored counts. Running it again retains your local changes. It refuses to overwrite a populated database that lacks this snapshot's restore marker.

## Included data

| Item | Contents |
| --- | --- |
| SAP import | 5,120 entities and links from the synthetic SAP generator. |
| Other records | 49 built-in HASH and demo records, including the demo account, organizations, example pages, flow definitions, shipment S-184, two deliveries and notifications. |
| Embeddings | 1,627 whole-entity vectors from `text-embedding-3-large`, each with 3,072 dimensions. |
| Atlas | The published CPU baseline layout with 1,627 nodes and 3,493 relationships. Some nodes share coordinates. |
| Authentication | The synthetic demo account and its password hash. Login sessions, verification codes and recovery tokens are excluded. |

The import supplies null for missing EKPO `LOEKZ` and MATDOC `KUNNR` fields. Missing customer references create no customer links. The snapshot preserves the resulting entities, links, types and history.

`manifest.json` records counts, checksums and the source commit. HASH application images are pinned to that commit's published image digests. The data files use gzip compression and are tracked directly in Git; Git LFS is unnecessary.

## Share the branch

Publish the prepared branch from this checkout:

```sh
git push -u origin codex/seeded-sap-demo
```

Your teammate can then fetch and check it out in their HASH clone:

```sh
git fetch origin codex/seeded-sap-demo
git switch --track origin/codex/seeded-sap-demo
python3 infra/seeded-demo/demo.py up
```

A Git bundle can carry the same branch without a remote push. The teammate needs source commit `022def1801db2638748d69a7758e0109a3bcc36e` in their HASH clone. Fetch the normal repository first if that commit is missing, then run:

```sh
git fetch /path/to/hash-seeded-demo.bundle codex/seeded-sap-demo:codex/seeded-sap-demo
git switch codex/seeded-sap-demo
python3 infra/seeded-demo/demo.py up
```

## Stop, check or reset

```sh
# Check the saved files, restored counts, fresh login and Atlas tile requests.
python3 infra/seeded-demo/demo.py verify

# Stop containers while retaining local data.
python3 infra/seeded-demo/demo.py stop

# Delete this demo project's local database, uploads and Atlas files.
python3 infra/seeded-demo/demo.py reset --confirm-reset
```

After a reset, run `up` to restore the packaged snapshot again. The project name is `hash-sap-demo`. Its Docker volumes are separate from the repository's normal development stack. Application ports bind to localhost; the database and service admin ports stay inside the Docker network.

## Scope

This package supports browsing the seeded entities, relationships and saved graph layout. New entities appear in the table; adding them to the saved Atlas layout requires generating embeddings and publishing another layout. AI assistants, new semantic-search embeddings and AI workflows require separate provider configuration. The package starts no AI worker and supplies no provider credentials.

The restore uses the embedded snapshot rather than rerunning database migrations or the SAP importer. Keep the pinned images with this snapshot. An application upgrade may require a migration and a new snapshot.

## Troubleshooting

- If Docker reports a port conflict, stop the other application using port 3000 or 5001 before starting this demo. The published frontend uses those browser-facing addresses.
- If startup fails, inspect the affected service with `docker compose -p hash-sap-demo -f infra/seeded-demo/compose.json logs --tail 100 SERVICE`.
- If a restore was interrupted, use another project name with `--project hash-sap-demo-retry`, or explicitly reset the incomplete demo project. Stop its containers first to release the application ports.
- If a checksum fails, restore the affected `data/` file from Git. A clone should contain the compressed snapshot files, not Git LFS pointer files.
- If your registry requires authentication to pull the HASH images, sign in to GHCR with an account that can read HASH packages. An OpenAI key is unnecessary.

## Validation

The package was restored into empty Docker volumes on an Apple Silicon Mac. The checks passed for all 5,169 entities, 5,197 editions, 1,627 embeddings, a fresh demo login, the published Atlas generation and an authenticated 6,641-byte graph tile. Repeated startup retained the restored data. The restore ran with no provider API keys. AMD64 is included in the pinned HASH image manifests; it was not tested on an AMD64 machine.
