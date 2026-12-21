# @dmoove/cdk-gitlab-runner

## 0.4.0

### Minor Changes

- [#123](https://github.com/dmoove/cdk-gitlab-runner/pull/123) [`449c857`](https://github.com/dmoove/cdk-gitlab-runner/commit/449c8572d508368ec8162c26facb04999674916c) Thanks [@yanu23](https://github.com/yanu23)! - Docker executor: ship the bootstrap logs (`cloud-init-output.log`,
  `cfn-init.log`, `cfn-init-cmd.log`) to a retained CloudWatch log group, so a
  failed and rolled back bootstrap can be diagnosed (#110). On by default;
  `bootstrapLogs: false` turns it off and `logRetention` sets the retention
  (default one month). The log group is exposed as `bootstrapLogGroup`.

- [#123](https://github.com/dmoove/cdk-gitlab-runner/pull/123) [`eac5756`](https://github.com/dmoove/cdk-gitlab-runner/commit/eac575638ffa771893937e9b5073b8f848e2c528) Thanks [@yanu23](https://github.com/yanu23)! - Docker executor: `machineImage` is optional. The default is the latest
  Amazon Linux 2023 for the architecture of `instanceType`, resolved by EC2 at
  launch, so a new AMI no longer replaces the instances on the next
  deployment (#112). The Docker Autoscaler executor resolves its default
  image at launch as well, so every job instance starts from the latest
  image.

- [#123](https://github.com/dmoove/cdk-gitlab-runner/pull/123) [`449c857`](https://github.com/dmoove/cdk-gitlab-runner/commit/449c8572d508368ec8162c26facb04999674916c) Thanks [@yanu23](https://github.com/yanu23)! - Single instance Docker executor: the runner is created at deploy time by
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

- [#123](https://github.com/dmoove/cdk-gitlab-runner/pull/123) [`5fb3fc4`](https://github.com/dmoove/cdk-gitlab-runner/commit/5fb3fc4db7322da3da0f608c4fe04ec644ad8d40) Thanks [@yanu23](https://github.com/yanu23)! - Docker executor: `DockerRunnerConfig.ecrCredentialHelper: false` leaves
  `DOCKER_AUTH_CONFIG={"credsStore":"ecr-login"}` out of `config.toml`, for
  jobs that authenticate to ECR themselves (#116).

- [#123](https://github.com/dmoove/cdk-gitlab-runner/pull/123) [`71dd282`](https://github.com/dmoove/cdk-gitlab-runner/commit/71dd28286f3a9aac50d0c4774a1caca526571704) Thanks [@yanu23](https://github.com/yanu23)! - `registrationSubnets` runs the Lambda that creates and deletes the runner in
  the executor's VPC, for a GitLab that is only reachable from inside the VPC.
  Available for the single instance Docker executor and the Docker Autoscaler
  executor; `GitLabRunnerRegistration` takes `vpc` and `vpcSubnets`.

## 0.3.0

### Minor Changes

- [#121](https://github.com/dmoove/cdk-gitlab-runner/pull/121) [`d7dcc01`](https://github.com/dmoove/cdk-gitlab-runner/commit/d7dcc0173b6171855cb27ecd4ca803e27645677d) Thanks [@yanu23](https://github.com/yanu23)! - Publish the library as a jsii module so it is listed on Construct Hub.

  Breaking changes to make the API jsii-compatible:

  - `RunnerRegistration` properties are camelCase (`runnerType`, `groupId`,
    `projectId`, `runUntagged`, `tagList`, `accessLevel`, `maximumTimeout`,
    `maintenanceNote`). The request sent to GitLab still uses the snake_case
    API names.
  - `GitLabConfig.addDockerAutoscaler(autoscaler, docker?)` takes the
    autoscaler settings first.

## 0.2.0

### Minor Changes

- [#119](https://github.com/dmoove/cdk-gitlab-runner/pull/119) [`7dff243`](https://github.com/dmoove/cdk-gitlab-runner/commit/7dff243ede734931a03b7263b5902c17f966eacc) Thanks [@yanu23](https://github.com/yanu23)! - Docker executor: wait 15 minutes instead of 5 for the bootstrap signal of a
  single instance, and make the timeout configurable with `signalTimeout`.
  Add `associatePublicIpAddress` for public subnets whose
  `mapPublicIpOnLaunch` is disabled.

### Patch Changes

- [#119](https://github.com/dmoove/cdk-gitlab-runner/pull/119) [`cb17a95`](https://github.com/dmoove/cdk-gitlab-runner/commit/cb17a958026fe7b214595f3cceb772bbf5805cac) Thanks [@yanu23](https://github.com/yanu23)! - Install GitLab Runner 19.7.0 by default (was 19.3.1).

## 0.1.1

### Patch Changes

- [#105](https://github.com/dmoove/cdk-gitlab-runner/pull/105) [`9bbc5ba`](https://github.com/dmoove/cdk-gitlab-runner/commit/9bbc5ba08d830e8cb9f68e102dff884dd6c4a251) Thanks [@yanu23](https://github.com/yanu23)! - Fix the runner installation of the Docker executor on EC2: download the RPM
  named after `uname -m` (`aarch64`, `x86_64`) instead of `arm64`/`amd64`, which
  does not exist (403), and install it together with the required
  `gitlab-runner-helper-images` package through `dnf`.

## 0.1.0

### Minor Changes

- [#101](https://github.com/dmoove/cdk-gitlab-runner/pull/101) [`fddae60`](https://github.com/dmoove/cdk-gitlab-runner/commit/fddae60ecc9981c4ff1ee8df828351c8371d5b4e) Thanks [@yanu23](https://github.com/yanu23)! - Add the Docker Autoscaler executor: `GitLabRunner.addDockerAutoscalerExecutor()`
  runs the runner manager as an ECS Fargate service and scales an EC2
  AutoScaling group through GitLab's fleeting plugin for AWS. Jobs run with
  Docker on the instances, so `image:` and `services:` work, and the group
  scales to zero without an EKS cluster. The runner is created and deleted by
  the new `GitLabRunnerRegistration` construct, which stores the runner token
  in Secrets Manager.

- [#100](https://github.com/dmoove/cdk-gitlab-runner/pull/100) [`4913d59`](https://github.com/dmoove/cdk-gitlab-runner/commit/4913d5966db328e37414561120066818cf992023) Thanks [@yanu23](https://github.com/yanu23)! - Migrate off removed APIs and fix the public API. This release contains
  breaking changes:

  - **Secret format.** The secret must be `{"PrivateToken": "<token>"}` with
    the scopes `create_runner`, `manage_runner` and `read_api`. The
    registration token field `Token` is no longer used; GitLab 18 removed
    registration tokens. Runners are created per instance through
    `POST /api/v4/user/runners`.
  - **Peer dependency.** `aws-cdk-lib >= 2.169.0` (Node.js 22 Lambda runtime).
  - **`GitLabRunner`.** `glConfig` was removed; every executor gets its own
    configuration. `encryptionKey` is an `IKey`. `cacheConfig.enabled: false`
    no longer creates a bucket. `addDockerExecutor()` returns the executor and
    accepts `id`, `volumeSize` and `maxDrainDuration`; call it several times
    with distinct ids for multiple executors.
  - **`DockerExecutorConfigProps`** was replaced by `DockerRunnerConfig`
    (`image`, `privileged`, `volumes`, `disableCache`, `env`). `image` is now
    applied; the default image is `ubuntu:24.04`. `disableIpv4` was removed.
    The default volumes no longer mount `/home/gitlab-runner/.aws/credentials`.
  - **`VpcConfig`** on `DockerExecutorAttributes` is the executor's own type
    (`vpc`, `vpcSubnets`); the previous type came from
    `aws-stepfunctions-tasks` and its `subnets` were ignored.
  - **AutoScaling.** Instances launch from a launch template instead of a
    launch configuration and require IMDSv2. `desiredCapacity` is no longer
    applied. The drain state machine deletes the runner from GitLab and gives
    up after `maxDrainDuration` (default 60 minutes).
  - **`PendingJobsMetric`** requires `projectIds` or `groupId` and publishes
    the metric with an `Executor` dimension.

  Fixes: the npm package now ships the bootstrap script and the Lambda
  bundles; Lambdas run on Node.js 22 with AWS SDK v3; the pending jobs
  handler name and its `cloudwatch:PutMetricData` permission are correct; the
  cache bucket and key are granted to the instance role; `volumeSize` is
  applied to autoscaling executors.

### Patch Changes

- [#102](https://github.com/dmoove/cdk-gitlab-runner/pull/102) [`41776fe`](https://github.com/dmoove/cdk-gitlab-runner/commit/41776feb8433601a206b837cee38ecbf19fa9b4d) Thanks [@yanu23](https://github.com/yanu23)! - Mark internal helpers as `@internal` so they are no longer part of the
  typed public API: `buildRunnerTagList`, `validateRunnerRegistration`,
  `validateAutoScalingConfig`, `validateDockerAutoscalerProps`,
  `getAsg2BlockDevices`, `getEc2BlockDevices`, `setupCfnInit`, `GlCfnInit`,
  `GlCfnInitProps`, `START_RUNNER_SCRIPT`, `MANAGER_START_SCRIPT`,
  `MANAGER_ENTRY_POINT`, `DRAIN_LAMBDA_DIR`, `PENDING_JOBS_LAMBDA_DIR` and
  `RUNNER_REGISTRATION_LAMBDA_DIR`. The package metadata now includes a
  description, homepage and issue tracker, and releases are published with
  npm provenance.
