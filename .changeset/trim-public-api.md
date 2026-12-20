---
'@dmoove/cdk-gitlab-runner': patch
---

Mark internal helpers as `@internal` so they are no longer part of the
typed public API: `buildRunnerTagList`, `validateRunnerRegistration`,
`validateAutoScalingConfig`, `validateDockerAutoscalerProps`,
`getAsg2BlockDevices`, `getEc2BlockDevices`, `setupCfnInit`, `GlCfnInit`,
`GlCfnInitProps`, `START_RUNNER_SCRIPT`, `MANAGER_START_SCRIPT`,
`MANAGER_ENTRY_POINT`, `DRAIN_LAMBDA_DIR`, `PENDING_JOBS_LAMBDA_DIR` and
`RUNNER_REGISTRATION_LAMBDA_DIR`. The package metadata now includes a
description, homepage and issue tracker, and releases are published with
npm provenance.
