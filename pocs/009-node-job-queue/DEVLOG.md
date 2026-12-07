# Devlog · 009


## Mon
- Added Docker Compose Redis (AOF, `noeviction`, healthcheck), env config with validation, worker/producer connection profiles, a queue factory with retention defaults, a smoke script and tests (9 passing against a local Redis; the round trip skips when Redis is down).
- Learned: BullMQ workers need `maxRetriesPerRequest: null`, but producers are better off failing fast; one shared connection setting does not fit both.
- 2026-12-07 (W7 Mon): Add Docker Compose Redis and BullMQ setup for job queue POC
