import {
  AutoScalingGroup,
  Signals,
  UpdatePolicy,
} from 'aws-cdk-lib/aws-autoscaling';
import { LaunchTemplate, UserData } from 'aws-cdk-lib/aws-ec2';
import { Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { ILogGroup } from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { DrainStateMachine } from '../../drain-runner';
import { GlCfnInit } from './cfn-init';
import {
  BaseDockerExecutorProps,
  DEFAULT_SIGNAL_TIMEOUT,
  defaultMachineImage,
  getAsg2BlockDevices,
  setupCfnInit,
} from './docker-executor';

export type DockerExecutorAutoscalingProps = BaseDockerExecutorProps;

/**
 * AutoScaling group of Docker executor instances for GitLab CI/CD.
 *
 * Instances are launched from an explicit launch template (IMDSv2 required,
 * root volume sized by `volumeSize`) and registered through CloudFormation
 * Init. A {@link DrainStateMachine} pauses and unregisters runners before
 * instances are terminated.
 *
 * The desired capacity is intentionally not managed: it is set by scaling
 * policies or manually and would otherwise be reset on every deployment.
 *
 * Example:
 * ```
 * const asgExecutor = new DockerExecutorAutoscaling(this, 'DockerExecutor', {
 *   instanceType: new InstanceType('t3.medium'),
 *   machineImage: MachineImage.latestAmazonLinux2023(),
 *   autoscalingConfig: { minCapacity: 1, maxCapacity: 5 },
 *   vpcConfig: { vpc },
 *   gitlabUrl: 'https://gitlab.example.com/',
 *   tokenSecret: secret,
 *   config,
 * });
 * ```
 */
export class DockerExecutorAutoscaling extends AutoScalingGroup {
  /** State machine that drains runners before termination. */
  readonly drainStateMachine: DrainStateMachine;
  /** Log group with the bootstrap logs, unless disabled. */
  readonly bootstrapLogGroup?: ILogGroup;

  constructor(
    scope: Construct,
    id: string,
    props: DockerExecutorAutoscalingProps,
  ) {
    const minCapacity = props.autoscalingConfig?.minCapacity ?? 1;
    const maxCapacity = props.autoscalingConfig?.maxCapacity ?? 5;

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

    const launchTemplate = new LaunchTemplate(scope, `${id}LaunchTemplate`, {
      instanceType: props.instanceType,
      machineImage:
        props.machineImage ?? defaultMachineImage(props.instanceType),
      role: new Role(scope, `${id}InstanceRole`, {
        assumedBy: new ServicePrincipal('ec2.amazonaws.com'),
        description: 'Instance role of the GitLab runner executor',
      }),
      userData,
      blockDevices: getAsg2BlockDevices(props.volumeSize),
      requireImdsv2: true,
      associatePublicIpAddress: props.associatePublicIpAddress,
    });

    super(scope, id, {
      launchTemplate,
      minCapacity,
      maxCapacity,
      vpc: props.vpcConfig.vpc,
      vpcSubnets: props.vpcConfig.vpcSubnets,
      signals: Signals.waitForMinCapacity({
        timeout: props.signalTimeout ?? DEFAULT_SIGNAL_TIMEOUT,
      }),
      newInstancesProtectedFromScaleIn: false,
      updatePolicy: UpdatePolicy.rollingUpdate({
        minInstancesInService: Math.min(
          minCapacity,
          Math.max(maxCapacity - 1, 0),
        ),
      }),
    });

    GlCfnInit.addAwsCfnBootstrap(this);
    this.applyCloudFormationInit(setupCfnInit(scope, props));

    this.bootstrapLogGroup = bootstrapLogGroup;
    if (bootstrapLogGroup) {
      GlCfnInit.grantBootstrapLogging(bootstrapLogGroup, this.role);
    }

    this.drainStateMachine = new DrainStateMachine(this, 'DrainStateMachine', {
      autoScalingGroup: this,
      maxDrainDuration: props.maxDrainDuration,
      functionProps: {
        gitEndpoint: props.gitlabUrl,
        secret: props.tokenSecret,
        autoScalingGroup: this,
      },
    });
  }
}
