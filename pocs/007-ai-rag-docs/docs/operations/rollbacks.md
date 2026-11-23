# Rollbacks

## When to roll back

Roll back first and debug second when error rate or latency breaches the service SLO after a deploy.

## How to roll back

`harbor rollback <service>` restores the previous healthy release. It skips the build step,
so a rollback normally completes in about 90 seconds.

Harbor keeps the last 10 releases per environment. Older releases cannot be rolled back to
and must be redeployed from source.

## Database migrations

Rollbacks do not revert database migrations. Migrations must be backward compatible with
the previous release for at least one deploy cycle (expand, then contract).
