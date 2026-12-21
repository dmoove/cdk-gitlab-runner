---
'@dmoove/cdk-gitlab-runner': minor
---

`registrationSubnets` runs the Lambda that creates and deletes the runner in
the executor's VPC, for a GitLab that is only reachable from inside the VPC.
Available for the single instance Docker executor and the Docker Autoscaler
executor; `GitLabRunnerRegistration` takes `vpc` and `vpcSubnets`.
