---
'@dmoove/cdk-gitlab-runner': minor
---

Docker executor: `machineImage` is optional. The default is the latest
Amazon Linux 2023 for the architecture of `instanceType`, resolved by EC2 at
launch, so a new AMI no longer replaces the instances on the next
deployment (#112). The Docker Autoscaler executor resolves its default
image at launch as well, so every job instance starts from the latest
image.
