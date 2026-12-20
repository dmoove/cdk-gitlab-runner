---
'@dmoove/cdk-gitlab-runner': patch
---

Fix the runner installation of the Docker executor on EC2: download the RPM
named after `uname -m` (`aarch64`, `x86_64`) instead of `arm64`/`amd64`, which
does not exist (403), and install it together with the required
`gitlab-runner-helper-images` package through `dnf`.
