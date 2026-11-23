# Configuration reference

## harbor.yaml keys

| Key | Default | Description |
|---|---|---|
| `service` | required | Unique service name, lowercase letters and dashes |
| `team` | required | Owning team slug, used for approvals and paging |
| `replicas` | `2` | Number of instances per environment |
| `healthCheck` | `/healthz` | HTTP path polled every 10 seconds |
| `memory` | `512Mi` | Memory limit per instance |

## Limits

A single service may run at most 50 replicas and 8Gi of memory per instance.
Requests above those limits need a capacity review.
