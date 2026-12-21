---
'@dmoove/cdk-gitlab-runner': minor
---

Single instance Docker executor: the runner is created at deploy time by
`GitLabRunnerRegistration`, like the Docker Autoscaler executor (#111). The
instance reads only the runner token from its own secret and no longer gets
the GitLab access token or `ec2:CreateTags`. A replaced instance keeps the
runner, and `cdk destroy` deletes it from GitLab. `DockerExecutor.registration`
and `DockerExecutorInstance.registration` expose it.

The registration Lambda runs outside the VPC, so GitLab must be reachable
from the internet, unless `registrationSubnets` places it in the VPC. Updating replaces the instance once; the runner it
created at boot stays in GitLab and must be deleted by hand.

The autoscaling Docker executor is unchanged: every instance creates its own
runner at boot and the drain state machine deletes it.
