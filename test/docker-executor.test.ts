import { App, CfnElement, Duration, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import {
  InstanceType,
  MachineImage,
  SubnetType,
  Vpc,
} from 'aws-cdk-lib/aws-ec2';
import { RetentionDays } from 'aws-cdk-lib/aws-logs';
import { ISecret, Secret } from 'aws-cdk-lib/aws-secretsmanager';
import {
  DockerExecutor,
  DockerExecutorProps,
  DockerExecutorType,
  GitLabConfig,
  RunnerType,
} from '../src';

describe('DockerExecutor', () => {
  let app: App;
  let stack: Stack;
  let template: Template;
  let vpc: Vpc;
  let tokenSecret: ISecret;
  let config: GitLabConfig;
  let baseProps: Omit<DockerExecutorProps, 'dockerExecutorType'>;

  beforeEach(() => {
    app = new App();
    stack = new Stack(app, 'TestStack');
    vpc = new Vpc(stack, 'VPC');
    tokenSecret = new Secret(stack, 'GitLabTokenSecret');
    config = new GitLabConfig({
      concurrent: 2,
      gitlabUrl: 'https://gitlab.com',
    });
    baseProps = {
      instanceType: new InstanceType('t3.micro'),
      machineImage: MachineImage.latestAmazonLinux2023(),
      vpcConfig: { vpc },
      tokenSecret,
      gitlabUrl: 'https://gitlab.com',
      config,
    };
  });

  test('creates an autoscaling executor from a launch template', () => {
    new DockerExecutor(stack, 'DockerExecutorASG', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.AUTOSCALING,
      autoscalingConfig: { minCapacity: 1, maxCapacity: 3 },
      volumeSize: 120,
    });

    template = Template.fromStack(stack);

    template.hasResourceProperties('AWS::AutoScaling::AutoScalingGroup', {
      MinSize: '1',
      MaxSize: '3',
      DesiredCapacity: Match.absent(),
      LaunchTemplate: Match.objectLike({
        LaunchTemplateId: Match.anyValue(),
      }),
    });
    template.resourceCountIs('AWS::AutoScaling::LaunchConfiguration', 0);
    template.hasResourceProperties('AWS::EC2::LaunchTemplate', {
      LaunchTemplateData: Match.objectLike({
        InstanceType: 't3.micro',
        MetadataOptions: { HttpTokens: 'required' },
        BlockDeviceMappings: [
          Match.objectLike({
            DeviceName: '/dev/xvda',
            Ebs: Match.objectLike({ VolumeSize: 120 }),
          }),
        ],
      }),
    });
    template.resourceCountIs('AWS::AutoScaling::LifecycleHook', 1);
    template.resourceCountIs('AWS::StepFunctions::StateMachine', 1);
  });

  test('creates single instance executor when specified', () => {
    new DockerExecutor(stack, 'DockerExecutorInstance', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
      volumeSize: 100,
    });

    template = Template.fromStack(stack);

    template.hasResourceProperties('AWS::EC2::Instance', {
      InstanceType: 't3.micro',
      ImageId: Match.objectLike({
        Ref: Match.anyValue(),
      }),
      BlockDeviceMappings: [
        Match.objectLike({ Ebs: Match.objectLike({ VolumeSize: 100 }) }),
      ],
    });
    template.hasResourceProperties('AWS::EC2::LaunchTemplate', {
      LaunchTemplateData: { MetadataOptions: { HttpTokens: 'required' } },
    });
    template.resourceCountIs('AWS::StepFunctions::StateMachine', 0);
  });

  test('resolves the latest Amazon Linux 2023 at launch by default', () => {
    new DockerExecutor(stack, 'Instance', {
      ...baseProps,
      machineImage: undefined,
      instanceType: new InstanceType('t4g.medium'),
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
    });
    new DockerExecutor(stack, 'Group', {
      ...baseProps,
      machineImage: undefined,
      dockerExecutorType: DockerExecutorType.AUTOSCALING,
      autoscalingConfig: { minCapacity: 1, maxCapacity: 2 },
    });

    template = Template.fromStack(stack);

    template.hasResourceProperties('AWS::EC2::Instance', {
      ImageId:
        'resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64',
    });
    template.hasResourceProperties('AWS::EC2::LaunchTemplate', {
      LaunchTemplateData: Match.objectLike({
        ImageId:
          'resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64',
      }),
    });
    // No deploy-time AMI parameter that would change with every release.
    const parameters = template.findParameters('*');
    expect(Object.keys(parameters)).toEqual(['BootstrapVersion']);
  });

  test('waits 15 minutes for the bootstrap signal by default', () => {
    new DockerExecutor(stack, 'Instance', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
    });
    new DockerExecutor(stack, 'Group', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.AUTOSCALING,
      autoscalingConfig: { minCapacity: 1, maxCapacity: 2 },
    });

    template = Template.fromStack(stack);

    template.hasResource('AWS::EC2::Instance', {
      CreationPolicy: { ResourceSignal: { Count: 1, Timeout: 'PT15M' } },
    });
    template.hasResource('AWS::AutoScaling::AutoScalingGroup', {
      CreationPolicy: {
        ResourceSignal: Match.objectLike({ Timeout: 'PT15M' }),
      },
    });
  });

  test('applies a custom signal timeout', () => {
    new DockerExecutor(stack, 'Instance', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
      signalTimeout: Duration.minutes(30),
    });
    new DockerExecutor(stack, 'Group', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.AUTOSCALING,
      autoscalingConfig: { minCapacity: 1, maxCapacity: 2 },
      signalTimeout: Duration.minutes(30),
    });

    template = Template.fromStack(stack);

    template.hasResource('AWS::EC2::Instance', {
      CreationPolicy: { ResourceSignal: { Count: 1, Timeout: 'PT30M' } },
    });
    template.hasResource('AWS::AutoScaling::AutoScalingGroup', {
      CreationPolicy: {
        ResourceSignal: Match.objectLike({ Timeout: 'PT30M' }),
      },
    });
  });

  test('associates a public IP address when requested', () => {
    const publicSubnets = { subnetType: SubnetType.PUBLIC };
    new DockerExecutor(stack, 'Instance', {
      ...baseProps,
      vpcConfig: { vpc, vpcSubnets: publicSubnets },
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
      associatePublicIpAddress: true,
    });
    new DockerExecutor(stack, 'Group', {
      ...baseProps,
      vpcConfig: { vpc, vpcSubnets: publicSubnets },
      dockerExecutorType: DockerExecutorType.AUTOSCALING,
      autoscalingConfig: { minCapacity: 1, maxCapacity: 2 },
      associatePublicIpAddress: true,
    });

    template = Template.fromStack(stack);

    template.hasResourceProperties('AWS::EC2::Instance', {
      NetworkInterfaces: [
        Match.objectLike({
          AssociatePublicIpAddress: true,
          DeviceIndex: '0',
          GroupSet: Match.anyValue(),
          SubnetId: Match.anyValue(),
        }),
      ],
      SubnetId: Match.absent(),
      SecurityGroupIds: Match.absent(),
    });
    template.hasResourceProperties('AWS::EC2::LaunchTemplate', {
      LaunchTemplateData: Match.objectLike({
        NetworkInterfaces: [{ AssociatePublicIpAddress: true, DeviceIndex: 0 }],
      }),
    });
  });

  test('leaves the public IP address to the subnet by default', () => {
    new DockerExecutor(stack, 'Instance', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
    });

    template = Template.fromStack(stack);

    template.hasResourceProperties('AWS::EC2::Instance', {
      NetworkInterfaces: Match.absent(),
      SubnetId: Match.anyValue(),
    });
  });

  test('creates the runner of a single instance at deploy time', () => {
    const executor = new DockerExecutor(stack, 'DockerExecutorInstance', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
      tags: ['build', ' '],
      registration: {
        runnerType: RunnerType.GROUP,
        groupId: 42,
        runUntagged: true,
        description: 'my runner',
      },
      runnerVersion: '18.0.0',
    });

    template = Template.fromStack(stack);
    expect(executor.registration).toBeDefined();

    const [resource] = Object.values(
      template.findResources('Custom::GitLabRunnerRegistration'),
    ) as { Properties: { Registration: unknown } }[];
    // The registration is an Fn::Join (account and region tokens); compare
    // on the unescaped text instead of parsing it.
    const registration = JSON.stringify(
      resource.Properties.Registration,
    ).replace(/\\+"/g, '"');
    expect(registration).toContain('"runner_type":"group_type"');
    expect(registration).toContain('"group_id":42');
    expect(registration).toContain('"run_untagged":true');
    expect(registration).toContain('"description":"my runner"');
    const tagList = /"tag_list":\[[^\]]*\]/.exec(registration)?.[0];
    expect(tagList).toContain('"build",');
    expect(tagList).toContain('"docker","runner"]');
    expect(tagList).not.toContain('" "');

    const [instance] = Object.values(
      template.findResources('AWS::EC2::Instance'),
    ) as {
      Metadata: { 'AWS::CloudFormation::Init': unknown };
      DependsOn: string[];
      Properties: { Tags: { Key: string; Value: unknown }[] };
    }[];
    const init = JSON.stringify(instance.Metadata['AWS::CloudFormation::Init']);

    expect(init).toContain('/etc/gitlab-runner/config.toml');
    expect(init).toContain('/etc/gitlab-runner/start.sh --runner-token \\"');
    // No registration request: the instance creates no runner.
    expect(init).not.toContain('"/etc/gitlab-runner/registration.json":');
    expect(init).toContain('v18.0.0/rpm');
    // RPMs are named after `uname -m`, and need the helper images package.
    expect(init).toContain('gitlab-runner_$(uname -m).rpm');
    expect(init).not.toMatch(/ARCH=(amd64|arm64)/);
    expect(init).toContain('gitlab-runner-helper-images.rpm');
    expect(init).toContain('amazon-ecr-credential-helper');

    // The custom resource fills the token secret before the instance boots.
    expect(instance.DependsOn.some((id) => id.includes('Registration'))).toBe(
      true,
    );
    const runnerIdTag = instance.Properties.Tags.find(
      (tag) => tag.Key === 'RunnerId',
    );
    expect(JSON.stringify(runnerIdTag?.Value)).toMatch(
      /"Fn::GetAtt":\[".*Registration.*","RunnerId"\]/,
    );
  });

  test('runs the registration Lambda in the given subnets of the VPC', () => {
    new DockerExecutor(stack, 'Instance', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
      registrationSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS },
    });

    template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::Lambda::Function', {
      Description: 'Creates and deletes a GitLab runner for CloudFormation',
      VpcConfig: Match.objectLike({
        SubnetIds: vpc.privateSubnets.map((subnet) => ({
          Ref: stack.getLogicalId(subnet.node.defaultChild as CfnElement),
        })),
      }),
    });
  });

  test('runs the registration Lambda outside the VPC by default', () => {
    new DockerExecutor(stack, 'Instance', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
    });

    template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::Lambda::Function', {
      Description: 'Creates and deletes a GitLab runner for CloudFormation',
      VpcConfig: Match.absent(),
    });
  });

  test('lets the autoscaling instances create their own runners', () => {
    const executor = new DockerExecutor(stack, 'Group', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.AUTOSCALING,
      autoscalingConfig: { minCapacity: 1, maxCapacity: 2 },
      registration: { runnerType: RunnerType.INSTANCE, description: 'asg' },
    });

    template = Template.fromStack(stack);
    expect(executor.registration).toBeUndefined();
    template.resourceCountIs('Custom::GitLabRunnerRegistration', 0);

    const [group] = Object.values(
      template.findResources('AWS::AutoScaling::AutoScalingGroup'),
    ) as { Metadata: { 'AWS::CloudFormation::Init': unknown } }[];
    const init = JSON.stringify(group.Metadata['AWS::CloudFormation::Init']);
    expect(init).toContain('"/etc/gitlab-runner/registration.json":');
    expect(init).not.toContain(
      '/etc/gitlab-runner/start.sh --runner-token \\"',
    );
    expect(init).toContain('PRIVATE-TOKEN');
    expect(init).toContain('user/runners');
  });

  test('throws error if autoscaling config is missing for autoscaling executor', () => {
    expect(() => {
      new DockerExecutor(stack, 'DockerExecutorError', {
        ...baseProps,
        dockerExecutorType: DockerExecutorType.AUTOSCALING,
      });
    }).toThrow('Autoscaling config is required for autoscaling executor');
  });

  test('validates the autoscaling capacities', () => {
    expect(() => {
      new DockerExecutor(stack, 'DockerExecutorError', {
        ...baseProps,
        dockerExecutorType: DockerExecutorType.AUTOSCALING,
        autoscalingConfig: {
          minCapacity: 1,
          maxCapacity: 2,
          desiredCapacity: 5,
        },
      });
    }).toThrow(
      'autoscalingConfig.desiredCapacity should never exceed maxCapacity',
    );
    expect(() => {
      new DockerExecutor(stack, 'DockerExecutorError2', {
        ...baseProps,
        dockerExecutorType: DockerExecutorType.AUTOSCALING,
        autoscalingConfig: {
          minCapacity: 5,
          maxCapacity: 8,
          desiredCapacity: 1,
        },
      });
    }).toThrow(
      'autoscalingConfig.desiredCapacity should never be lower than minCapacity',
    );
    expect(() => {
      new DockerExecutor(stack, 'DockerExecutorError3', {
        ...baseProps,
        dockerExecutorType: DockerExecutorType.AUTOSCALING,
        autoscalingConfig: { minCapacity: 5, maxCapacity: 2 },
      });
    }).toThrow('autoscalingConfig.minCapacity must not exceed maxCapacity');
  });

  test('validates the runner registration', () => {
    expect(() => {
      new DockerExecutor(stack, 'DockerExecutorError', {
        ...baseProps,
        dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
        registration: { runnerType: RunnerType.PROJECT },
      });
    }).toThrow('A project runner requires projectId');
  });

  test('gives a single instance only the runner token', () => {
    const executor = new DockerExecutor(stack, 'Instance', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
    });

    template = Template.fromStack(stack);
    const policies = JSON.stringify(
      template.findResources('AWS::IAM::Policy', {
        Properties: {
          Roles: [{ Ref: stack.getLogicalId(roleOf(executor)) }],
        },
      }),
    );

    expect(policies).toContain(
      stack.getLogicalId(
        executor.registration!.runnerTokenSecret.node
          .defaultChild as CfnElement,
      ),
    );
    expect(policies).not.toContain(
      stack.getLogicalId(tokenSecret.node.defaultChild as CfnElement),
    );
    expect(policies).not.toContain('ec2:CreateTags');
  });

  test('adds tagging permissions and access to the token for autoscaling instances', () => {
    new DockerExecutor(stack, 'DockerExecutorASG', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.AUTOSCALING,
      autoscalingConfig: { minCapacity: 1, maxCapacity: 2 },
    });

    template = Template.fromStack(stack);

    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          {
            Action: Match.arrayWith([
              'ec2:CreateTags',
              'ec2:DescribeInstances',
            ]),
            Resource: '*',
            Effect: 'Allow',
            Condition: {
              StringEquals: {
                'aws:ResourceTag/aws:cloudformation:stack-name':
                  Match.anyValue(),
              },
            },
          },
          {
            Action: Match.arrayWith([
              'secretsmanager:GetSecretValue',
              'secretsmanager:DescribeSecret',
            ]),
            Effect: 'Allow',
            Resource: {
              Ref: Match.stringLikeRegexp('GitLabTokenSecret'),
            },
          },
        ]),
      },
    });
  });

  test('ships the bootstrap logs to a retained log group before cfn-init', () => {
    const instance = new DockerExecutor(stack, 'Instance', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
    });
    const group = new DockerExecutor(stack, 'Group', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.AUTOSCALING,
      autoscalingConfig: { minCapacity: 1, maxCapacity: 2 },
      logRetention: RetentionDays.ONE_WEEK,
    });

    template = Template.fromStack(stack);
    expect(instance.bootstrapLogGroup).toBeDefined();
    expect(group.bootstrapLogGroup).toBeDefined();

    // The drain state machine of the group has a log group of its own.
    const logGroups = template.findResources('AWS::Logs::LogGroup', {
      DeletionPolicy: 'Retain',
    });
    expect(Object.keys(logGroups)).toEqual(
      expect.arrayContaining([
        stack.getLogicalId(
          instance.bootstrapLogGroup!.node.defaultChild as CfnElement,
        ),
        stack.getLogicalId(
          group.bootstrapLogGroup!.node.defaultChild as CfnElement,
        ),
      ]),
    );
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      RetentionInDays: 30,
    });
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      RetentionInDays: 7,
    });

    const [ec2] = Object.values(
      template.findResources('AWS::EC2::Instance'),
    ) as { Properties: { UserData: unknown } }[];
    const [launchTemplate] = Object.values(
      template.findResources('AWS::EC2::LaunchTemplate', {
        Properties: {
          LaunchTemplateData: { UserData: Match.anyValue() },
        },
      }),
    ) as { Properties: { LaunchTemplateData: { UserData: unknown } } }[];

    for (const userData of [
      JSON.stringify(ec2.Properties.UserData),
      JSON.stringify(launchTemplate.Properties.LaunchTemplateData.UserData),
    ]) {
      const agent = userData.indexOf('amazon-cloudwatch-agent-ctl');
      expect(agent).toBeGreaterThan(-1);
      expect(agent).toBeLessThan(userData.indexOf('cfn-init -v'));
      expect(userData).toContain('/var/log/cfn-init.log');
      expect(userData).toContain('/var/log/cfn-init-cmd.log');
      expect(userData).toContain('{instance_id}/cfn-init.log');
    }

    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
          }),
        ]),
      },
    });
  });

  test('ships no bootstrap logs when disabled', () => {
    const executor = new DockerExecutor(stack, 'Instance', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
      bootstrapLogs: false,
    });

    template = Template.fromStack(stack);
    expect(executor.bootstrapLogGroup).toBeUndefined();
    template.resourceCountIs('AWS::Logs::LogGroup', 0);
    expect(
      JSON.stringify(template.findResources('AWS::EC2::Instance')),
    ).not.toContain('amazon-cloudwatch-agent');
  });
});

function roleOf(executor: DockerExecutor): CfnElement {
  return executor.role.node.defaultChild as CfnElement;
}
