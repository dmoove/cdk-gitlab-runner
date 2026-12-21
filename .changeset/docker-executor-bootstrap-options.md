---
'@dmoove/cdk-gitlab-runner': minor
---

Docker executor: wait 15 minutes instead of 5 for the bootstrap signal of a
single instance, and make the timeout configurable with `signalTimeout`.
Add `associatePublicIpAddress` for public subnets whose
`mapPublicIpOnLaunch` is disabled.
