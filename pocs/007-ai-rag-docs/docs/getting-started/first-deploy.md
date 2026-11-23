# Your first deploy

## Create a service

Run `harbor init` in the repository root. It writes a `harbor.yaml` with the service name,
the owning team and a default health check path of `/healthz`.

## Deploy to staging

`harbor deploy --env staging` builds the container, pushes it and rolls it out.
Staging deploys need no approval and usually finish in under four minutes.

## Promote to production

Production deploys go through `harbor promote`, which copies the exact image that passed staging.
A promote requires one approval from a member of the owning team.
Deploys to production are blocked on Fridays after 15:00 local time unless an incident commander overrides the freeze.
