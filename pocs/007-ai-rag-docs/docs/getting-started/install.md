# Installing the Harbor CLI

## Requirements

The Harbor CLI supports macOS 13+, Ubuntu 22.04+ and Windows 11 through WSL2.
It needs Git 2.40 or newer on the PATH.

## Install

Install with the package manager for your platform, then confirm the version:

```bash
brew install harbor-cli
harbor --version
```

The CLI checks for updates once every 24 hours and prints a notice when a newer version exists.

## Authenticate

Run `harbor login`. It opens the browser for single sign-on and stores a short-lived token
in the OS keychain. Tokens expire after 12 hours of inactivity.
