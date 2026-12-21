---
'@dmoove/cdk-gitlab-runner': minor
---

Docker executor: `DockerRunnerConfig.ecrCredentialHelper: false` leaves
`DOCKER_AUTH_CONFIG={"credsStore":"ecr-login"}` out of `config.toml`, for
jobs that authenticate to ECR themselves (#116).
