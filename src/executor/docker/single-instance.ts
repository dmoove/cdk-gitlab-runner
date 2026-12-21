import { Stack, Tags } from 'aws-cdk-lib';
import { Instance, UserData } from 'aws-cdk-lib/aws-ec2';
import { ILogGroup } from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import {
  RunnerType,
  buildRunnerTagList,
} from '../../config-generator/registration';
import { GitLabRunnerRegistration } from '../../runner-registration/runner-registration';
import { GlCfnInit } from './cfn-init';
import {
  BaseDockerExecutorProps,
  DEFAULT_SIGNAL_TIMEOUT,
  defaultMachineImage,
  getEc2BlockDevices,
  setupCfnInit,
} from './docker-executor';

export type DockerExecutorInstanceProps = BaseDockerExecutorProps;

/** Tag that links an instance to its GitLab runner. */
const RUNNER_ID_TAG = 'RunnerId';

/**
 * Single EC2 instance running the GitLab Docker executor.
 *
 * The runner is created at deploy time through a
 * {@link GitLabRunnerRegistration}: the instance only reads the runner's
 * authentication token, so it needs no GitLab access token. A replaced
 * instance (new instance type, image or configuration) keeps the runner,
 * and deleting the stack deletes it from GitLab.
 *
 * The instance requires IMDSv2, sizes its root volume by `volumeSize` and
 * is configured through CloudFormation Init. Unless `bootstrapLogs` is
 * disabled, the bootstrap logs are shipped to {@link bootstrapLogGroup}.
 */
export class DockerExecutorInstance extends Instance {
  /** Runner of the instance in GitLab. */
  readonly registration: GitLabRunnerRegistration;
  /** Log group with the bootstrap logs, unless disabled. */
  readonly bootstrapLogGroup?: ILogGroup;

  constructor(
    scope: Construct,
    id: string,
    props: DockerExecutorInstanceProps,
  ) {
    const registration = props.registration ?? {
      runnerType: RunnerType.INSTANCE,
    };
    const runner = new GitLabRunnerRegistration(scope, `${id}Registration`, {
      accessTokenSecret: props.tokenSecret,
      gitlabUrl: props.gitlabUrl,
      vpc: props.registrationSubnets ? props.vpcConfig.vpc : undefined,
      vpcSubnets: props.registrationSubnets,
      registration: {
        ...registration,
        tagList: buildRunnerTagList(Stack.of(scope), props.tags, registration),
      },
    });

    const userData = UserData.forLinux();
    const bootstrapLogGroup =
      props.bootstrapLogs === false
        ? undefined
        : GlCfnInit.createBootstrapLogGroup(
            scope,
            `${id}BootstrapLogs`,
            props.logRetention,
          );
    if (bootstrapLogGroup) {
      GlCfnInit.addBootstrapLogging(userData, bootstrapLogGroup);
    }

    super(scope, id, {
      instanceType: props.instanceType,
      machineImage:
        props.machineImage ?? defaultMachineImage(props.instanceType),
      blockDevices: getEc2BlockDevices(props.volumeSize),
      vpc: props.vpcConfig.vpc,
      vpcSubnets: props.vpcConfig.vpcSubnets,
      userData,
      init: setupCfnInit(scope, props, {
        secret: runner.runnerTokenSecret,
        runnerId: runner.runnerId,
      }),
      initOptions: {
        timeout: props.signalTimeout ?? DEFAULT_SIGNAL_TIMEOUT,
      },
      associatePublicIpAddress: props.associatePublicIpAddress,
      requireImdsv2: true,
    });

    this.registration = runner;
    this.bootstrapLogGroup = bootstrapLogGroup;

    // The custom resource fills the token secret; the instance must start
    // after it.
    this.node.addDependency(runner);
    Tags.of(this).add(RUNNER_ID_TAG, runner.runnerId);

    runner.runnerTokenSecret.grantRead(this.role);
    if (bootstrapLogGroup) {
      GlCfnInit.grantBootstrapLogging(bootstrapLogGroup, this.role);
    }
  }
}
