import { Duration } from 'aws-cdk-lib';
import {
  IMachineImage,
  InstanceType,
  SubnetSelection,
} from 'aws-cdk-lib/aws-ec2';
import { IKey, Key } from 'aws-cdk-lib/aws-kms';
import { RetentionDays } from 'aws-cdk-lib/aws-logs';
import { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { GitLabCacheBucket } from '../cache/cache-bucket';
import {
  DockerRunnerConfig,
  GitLabConfig,
} from '../config-generator/config-generator';
import {
  DEFAULT_RUNNER_VERSION,
  RunnerAccessLevel,
  RunnerRegistration,
  RunnerType,
} from '../config-generator/registration';
import {
  AutoScalingConfig,
  DockerAutoscalerExecutor,
  DockerAutoscalerExecutorAttributes,
  DockerExecutor,
  VpcConfig,
} from '../executor';
import { DockerExecutorType } from '../executor/docker/enums';

export interface GitLabRunnerProps {
  /**
   * KMS key used to encrypt the cache bucket.
   *
   * @default - a new customer managed key per GitLabRunner
   */
  readonly encryptionKey?: IKey;

  /**
   * Basic runner configuration.
   */
  readonly runnerConfig: RunnerConfig;

  /**
   * Cache configuration.
   *
   * @default - no cache
   */
  readonly cacheConfig?: CacheConfig;
}

export interface CacheConfig {
  /**
   * Whether an S3 cache bucket is created and configured for the runners.
   */
  readonly enabled: boolean;
  /**
   * Prefix of the bucket name.
   *
   * @default - {account}-{region}-gitlab-cache
   */
  readonly bucketPrefix?: string;
  /**
   * How long cached objects are kept.
   *
   * @default Duration.days(7)
   */
  readonly cacheDuration?: Duration;
}

export interface RunnerConfig {
  /**
   * Maximum number of jobs one runner instance executes at the same time.
   * For the Docker Autoscaler executor the limit applies to the runner
   * manager, that is to all instances together.
   *
   * @default - 2, for the Docker Autoscaler executor
   * maxInstances * capacityPerInstance
   */
  readonly concurrent?: number;
  /**
   * Secret with the GitLab access token used to create, pause and delete
   * runners. The secret must be a JSON document of the form
   * `{"PrivateToken": "<token>"}`. The token needs the scopes
   * `create_runner`, `manage_runner` and `read_api`.
   */
  readonly token: ISecret;
  /**
   * The GitLab URL.
   *
   * @default https://gitlab.com/
   */
  readonly url?: string;
  /**
   * Scope of the runners.
   *
   * @default RunnerType.INSTANCE
   */
  readonly runnerType?: RunnerType;
  /**
   * Group the runners belong to. Required for `RunnerType.GROUP`.
   */
  readonly groupId?: number;
  /**
   * Project the runners belong to. Required for `RunnerType.PROJECT`.
   */
  readonly projectId?: number;
  /**
   * Whether the runners pick up jobs without tags.
   *
   * @default false
   */
  readonly runUntagged?: boolean;
  /**
   * Whether the runners are locked to their project.
   *
   * @default false
   */
  readonly locked?: boolean;
  /**
   * Whether the runners may run jobs of unprotected refs.
   *
   * @default RunnerAccessLevel.NOT_PROTECTED
   */
  readonly accessLevel?: RunnerAccessLevel;
  /**
   * Maximum job duration enforced by the runner. At least 10 minutes.
   *
   * @default - GitLab default
   */
  readonly maximumTimeout?: Duration;
  /**
   * Description shown in GitLab. The instances of an autoscaling Docker
   * executor append their instance id.
   *
   * @default - "<stack>/<executor>"
   */
  readonly description?: string;
  /**
   * GitLab runner version installed on the instances and used for the
   * runner manager image of the Docker Autoscaler executor.
   *
   * @default DEFAULT_RUNNER_VERSION
   */
  readonly runnerVersion?: string;
}

export interface DockerExecutorAttributes {
  /**
   * Construct id of the executor. Must be unique per GitLabRunner.
   *
   * @default DockerExecutor
   */
  readonly id?: string;
  /**
   * The instance type of the executor.
   */
  readonly instanceType: InstanceType;
  /**
   * The machine image of the executor. Amazon Linux 2023 is expected.
   *
   * @default - latest Amazon Linux 2023 for the architecture of
   * `instanceType`, resolved at launch so a new image does not replace the
   * instances on the next deployment
   */
  readonly machineImage?: IMachineImage;
  /**
   * The VPC configuration of the executor.
   */
  readonly vpcConfig: VpcConfig;
  /**
   * The autoscaling configuration. Required for
   * `DockerExecutorType.AUTOSCALING`.
   */
  readonly autoscalingConfig?: AutoScalingConfig;
  /**
   * GitLab runner tags of this executor.
   */
  readonly tags?: string[];
  /**
   * Settings of the `[runners.docker]` section.
   */
  readonly configProp?: DockerRunnerConfig;
  /**
   * Size of the root EBS volume in GiB.
   *
   * @default DEFAULT_VOLUME_SIZE
   */
  readonly volumeSize?: number;
  /**
   * How long a terminating autoscaling instance waits for running jobs.
   *
   * @default Duration.minutes(60)
   */
  readonly maxDrainDuration?: Duration;
  /**
   * How long CloudFormation waits for the bootstrap of an instance to
   * signal success before it fails the deployment.
   *
   * @default DEFAULT_SIGNAL_TIMEOUT (15 minutes)
   */
  readonly signalTimeout?: Duration;
  /**
   * Give the instances a public IPv4 address, for public subnets whose
   * `mapPublicIpOnLaunch` is disabled. Requires public subnets in
   * `vpcConfig`.
   *
   * @default - the subnet's `mapPublicIpOnLaunch` setting
   */
  readonly associatePublicIpAddress?: boolean;
  /**
   * Run the Lambda that creates and deletes the runner in the VPC of the
   * executor, in these subnets. Needed when GitLab is only reachable from
   * inside the VPC. The subnets need a route to GitLab and to Secrets
   * Manager (NAT gateway or VPC endpoints); public subnets do not work,
   * because a Lambda function gets no public IP.
   * Only used by the single instance executor.
   *
   * @default - the Lambda runs outside the VPC and reaches GitLab over the
   * internet
   */
  readonly registrationSubnets?: SubnetSelection;

  /**
   * Ship the bootstrap logs of the instances to a CloudWatch log group that
   * outlives a failed deployment.
   *
   * @default true
   */
  readonly bootstrapLogs?: boolean;
  /**
   * How long the bootstrap logs are kept.
   *
   * @default RetentionDays.ONE_MONTH
   */
  readonly logRetention?: RetentionDays;
}

export interface IGitLabRunner {
  /**
   * The AWS KMS key used for encrypting the cache bucket.
   */
  readonly encryptionKey: IKey;

  /**
   * The secret holding the GitLab access token.
   */
  readonly tokenSecret: ISecret;

  /**
   * The URL of the GitLab instance.
   */
  readonly gitlabUrl: string;

  /**
   * The cache bucket, when caching is enabled.
   */
  readonly cacheBucket?: GitLabCacheBucket;

  /**
   * The executors added so far.
   */
  readonly executors: DockerExecutor[];

  /**
   * The Docker Autoscaler executors added so far.
   */
  readonly autoscalerExecutors: DockerAutoscalerExecutor[];

  /**
   * Adds a Docker executor to the GitLab Runner.
   *
   * @param executorType - the type of Docker executor.
   * @param props - properties for the Docker executor.
   * @returns the created executor.
   * @example
   * runner.addDockerExecutor(DockerExecutorType.SINGLE_INSTANCE, {
   *   instanceType: InstanceType.of(InstanceClass.T3A, InstanceSize.MEDIUM),
   *   machineImage: MachineImage.latestAmazonLinux2023(),
   *   vpcConfig: { vpc },
   *   configProp: { privileged: true },
   * });
   */
  addDockerExecutor(
    executorType: DockerExecutorType,
    props: DockerExecutorAttributes,
  ): DockerExecutor;

  /**
   * Adds a Docker Autoscaler executor: a runner manager on ECS Fargate that
   * scales EC2 instances for the jobs.
   *
   * @param props - properties for the executor.
   * @returns the created executor.
   * @example
   * runner.addDockerAutoscalerExecutor({
   *   instanceType: InstanceType.of(InstanceClass.T4G, InstanceSize.LARGE),
   *   vpcConfig: { vpc },
   *   maxInstances: 5,
   *   configProp: { image: 'alpine:3' },
   * });
   */
  addDockerAutoscalerExecutor(
    props: DockerAutoscalerExecutorAttributes,
  ): DockerAutoscalerExecutor;
}

/**
 * CDK construct that configures a GitLab runner.
 *
 * The construct holds the shared settings (GitLab URL, token secret,
 * registration options, optional cache bucket) and creates one
 * `config.toml` and one executor per {@link addDockerExecutor} call.
 */
export class GitLabRunner extends Construct implements IGitLabRunner {
  readonly encryptionKey: IKey;
  readonly tokenSecret: ISecret;
  readonly gitlabUrl: string;
  readonly cacheBucket?: GitLabCacheBucket;
  readonly executors: DockerExecutor[] = [];
  readonly autoscalerExecutors: DockerAutoscalerExecutor[] = [];
  private readonly runnerConfig: RunnerConfig;

  /**
   * Creates a new {@link GitLabRunner} construct.
   *
   * @param scope - construct scope
   * @param id - id of the construct
   * @param props - runner configuration properties
   */
  constructor(scope: Construct, id: string, props: GitLabRunnerProps) {
    super(scope, id);

    this.runnerConfig = props.runnerConfig;
    this.tokenSecret = props.runnerConfig.token;
    this.gitlabUrl = props.runnerConfig.url ?? 'https://gitlab.com/';

    this.encryptionKey =
      props.encryptionKey ?? new Key(this, 'GitLabRunnerKey');

    if (props.cacheConfig?.enabled) {
      this.cacheBucket = new GitLabCacheBucket(this, 'GitLabCacheBucket', {
        encryptionKey: this.encryptionKey,
        bucketNamePrefix: props.cacheConfig.bucketPrefix,
        cacheDuration: props.cacheConfig.cacheDuration,
      });
    }
  }

  /**
   * Adds a Docker executor to the GitLab Runner.
   *
   * Every executor gets its own runner configuration, so different
   * executors can use different images, tags and instance types.
   *
   * @param executorType - single instance or autoscaling
   * @param props - executor properties
   * @returns the created executor
   */
  addDockerExecutor(
    executorType: DockerExecutorType,
    props: DockerExecutorAttributes,
  ): DockerExecutor {
    const id = props.id ?? 'DockerExecutor';
    this.assertUniqueExecutorId(id);

    const config = new GitLabConfig({
      concurrent: this.runnerConfig.concurrent ?? 2,
      gitlabUrl: this.gitlabUrl,
    });
    config.addDockerExecutor(props.configProp);
    if (this.cacheBucket) {
      config.addCache(this, this.cacheBucket);
    }

    const executor = new DockerExecutor(this, id, {
      config,
      dockerExecutorType: executorType,
      instanceType: props.instanceType,
      machineImage: props.machineImage,
      vpcConfig: props.vpcConfig,
      autoscalingConfig: props.autoscalingConfig,
      tags: props.tags,
      volumeSize: props.volumeSize,
      maxDrainDuration: props.maxDrainDuration,
      signalTimeout: props.signalTimeout,
      associatePublicIpAddress: props.associatePublicIpAddress,
      registrationSubnets: props.registrationSubnets,
      bootstrapLogs: props.bootstrapLogs,
      logRetention: props.logRetention,
      tokenSecret: this.tokenSecret,
      gitlabUrl: this.gitlabUrl,
      cacheBucket: this.cacheBucket,
      registration: this.createRegistration(id),
      runnerVersion: this.runnerConfig.runnerVersion ?? DEFAULT_RUNNER_VERSION,
    });

    this.executors.push(executor);
    return executor;
  }

  /**
   * Adds a Docker Autoscaler executor to the GitLab Runner.
   *
   * The runner manager runs as an ECS Fargate service and scales an EC2
   * AutoScaling group through the AWS fleeting plugin. Jobs run with Docker
   * on the instances, so `image:` and `services:` work.
   *
   * @param props - executor properties
   * @returns the created executor
   */
  addDockerAutoscalerExecutor(
    props: DockerAutoscalerExecutorAttributes,
  ): DockerAutoscalerExecutor {
    const id = props.id ?? 'DockerAutoscalerExecutor';
    this.assertUniqueExecutorId(id);

    const executor = new DockerAutoscalerExecutor(this, id, {
      ...props,
      tokenSecret: this.tokenSecret,
      gitlabUrl: this.gitlabUrl,
      registration: this.createRegistration(id),
      runnerVersion: this.runnerConfig.runnerVersion ?? DEFAULT_RUNNER_VERSION,
      concurrent: this.runnerConfig.concurrent,
      cacheBucket: this.cacheBucket,
    });

    this.autoscalerExecutors.push(executor);
    return executor;
  }

  private assertUniqueExecutorId(id: string) {
    if (this.node.tryFindChild(id)) {
      throw new Error(
        `GitLabRunner already has an executor with id "${id}". Set a unique "id" per executor.`,
      );
    }
  }

  /**
   * Builds the `POST /user/runners` request body for an executor.
   */
  private createRegistration(executorId: string): RunnerRegistration {
    const config = this.runnerConfig;
    return {
      runnerType: config.runnerType ?? RunnerType.INSTANCE,
      groupId: config.groupId,
      projectId: config.projectId,
      description: config.description ?? `${this.node.path}/${executorId}`,
      runUntagged: config.runUntagged ?? false,
      locked: config.locked ?? false,
      accessLevel: config.accessLevel ?? RunnerAccessLevel.NOT_PROTECTED,
      maximumTimeout: config.maximumTimeout?.toSeconds(),
    };
  }
}
