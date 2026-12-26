# Devlog · 011

- 2026-12-21 (W9 Mon): Scaffold Expo offline sync app with NetInfo connectivity and MMKV storage
- 2026-12-22 (W9 Tue): Add persistent mutation queue stored in MMKV with one key per write
- 2026-12-23 (W9 Wed): Replay queued writes in order on reconnect and detect version conflicts
- 2026-12-24 (W9 Thu): Add offline banner and per-item sync status list
- 2026-12-25 (W9 Fri): Add queue tests for ordering, retry and dedupe with random failures
- 2026-12-26 (W9 Sat): Document conflict strategies and compare last write wins with server wins
