# API reference

## Authentication

The Harbor API accepts bearer tokens issued by `harbor login` or by a service account.
Service account tokens are rotated every 30 days.

## Rate limits

Each token may make 600 requests per minute. Responses over the limit return HTTP 429
with a `Retry-After` header in seconds.

## Endpoints

- `GET /v1/services`: list services the caller can see
- `POST /v1/services/{name}/deploys`: start a deploy
- `POST /v1/services/{name}/rollback`: roll back to the previous healthy release
