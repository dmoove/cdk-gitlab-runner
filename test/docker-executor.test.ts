import { App, Duration, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import {
  InstanceType,
  MachineImage,
  SubnetType,
  Vpc,
} from 'aws-cdk-lib/aws-ec2';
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

  test('writes config, registration and bootstrap script into cfn-init', () => {
    new DockerExecutor(stack, 'DockerExecutorInstance', {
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
    const [instance] = Object.values(
      template.findResources('AWS::EC2::Instance'),
    ) as { Metadata: { 'AWS::CloudFormation::Init': unknown } }[];
    const init = JSON.stringify(instance.Metadata['AWS::CloudFormation::Init']);

    expect(init).toContain('/etc/gitlab-runner/config.toml');
    expect(init).toContain('/etc/gitlab-runner/registration.json');
    expect(init).toContain('/etc/gitlab-runner/start.sh');
    expect(init).toContain('PRIVATE-TOKEN');
    expect(init).toContain('user/runners');
    expect(init).toContain('v18.0.0/rpm');
    // RPMs are named after `uname -m`, and need the helper images package.
    expect(init).toContain('gitlab-runner_$(uname -m).rpm');
    expect(init).not.toMatch(/ARCH=(amd64|arm64)/);
    expect(init).toContain('gitlab-runner-helper-images.rpm');
    expect(init).toContain('dnf install -y');
    expect(init).toContain('amazon-ecr-credential-helper');
    expect(init).not.toContain('api/v4/runners"');

    // registration.json is an Fn::Join (account and region tokens); compare
    // on the unescaped text instead of parsing it.
    const registration = init.replace(/\\+"/g, '"');
    expect(registration).toContain('"runner_type":"group_type"');
    expect(registration).toContain('"group_id":42');
    expect(registration).toContain('"run_untagged":true');
    expect(registration).toContain('"description":"my runner"');
    const tagList = /"tag_list":\[[^\]]*\]/.exec(registration)?.[0];
    expect(tagList).toContain('"build",');
    expect(tagList).toContain('"docker","runner"]');
    expect(tagList).not.toContain('" "');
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

  test('adds tagging permissions and permissions to use and decrypt the secret', () => {
    new DockerExecutor(stack, 'DockerExecutorASG', {
      ...baseProps,
      dockerExecutorType: DockerExecutorType.SINGLE_INSTANCE,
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
              Ref: Match.anyValue(),
            },
          },
        ]),
      },
    });
  });
});
