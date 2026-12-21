import { join } from 'path';
import { Fn, Stack } from 'aws-cdk-lib';
import { AutoScalingGroup } from 'aws-cdk-lib/aws-autoscaling';
import {
  CloudFormationInit,
  InitCommand,
  InitConfig,
  InitFile,
  InitPackage,
  InitService,
  Instance,
  UserData,
} from 'aws-cdk-lib/aws-ec2';
import { IRole, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { ILogGroup, LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { GitLabConfig } from '../../config-generator/config-generator';
import {
  DEFAULT_RUNNER_VERSION,
  RunnerRegistration,
  buildRunnerTagList,
  toGitLabRunnerRequest,
} from '../../config-generator/registration';

/**
 * Bootstrap script shipped in `assets/scripts`. The path resolves from
 * `src/` and `lib/` alike; the file is inlined into the CloudFormation Init
 * metadata, so no S3 asset is needed.
 *
 * @internal
 */
export const START_RUNNER_SCRIPT = join(
  __dirname,
  '..',
  '..',
  '..',
  'assets',
  'scripts',
  'start-runner.sh',
);

/**
 * Host of the GitLab runner packages.
 *
 * @internal
 */
export const RUNNER_DOWNLOAD_BASE_URL =
  'https://gitlab-runner-downloads.s3.amazonaws.com';

/**
 * Architectures of the runner RPMs, as `uname -m` reports them.
 *
 * @internal
 */
export const RUNNER_RPM_ARCHITECTURES = ['x86_64', 'aarch64'];

/**
 * Package with the helper images; required by the runner RPM.
 *
 * @internal
 */
export const RUNNER_HELPER_IMAGES_RPM = 'gitlab-runner-helper-images.rpm';

/**
 * Directory of the RPMs of a runner version.
 *
 * @internal
 */
export function runnerRpmBaseUrl(runnerVersion: string): string {
  return `${RUNNER_DOWNLOAD_BASE_URL}/v${runnerVersion}/rpm`;
}

/**
 * File name of the runner RPM. The RPMs are named after `uname -m`
 * (`x86_64`, `aarch64`), unlike the binaries (`amd64`, `arm64`).
 *
 * @internal
 */
export function runnerRpmName(architecture: string): string {
  return `gitlab-runner_${architecture}.rpm`;
}

/**
 * Log files of the bootstrap shipped to CloudWatch Logs. The log streams
 * are named `<instance id>/<file name>`.
 *
 * @internal
 */
export const BOOTSTRAP_LOG_FILES = [
  '/var/log/cloud-init-output.log',
  '/var/log/cfn-init.log',
  '/var/log/cfn-init-cmd.log',
];

/**
 * Configuration file of the CloudWatch agent written by the user data.
 *
 * @internal
 */
export const BOOTSTRAP_LOG_AGENT_CONFIG =
  '/opt/aws/amazon-cloudwatch-agent/etc/bootstrap-logs.json';

/**
 * Runner created at deploy time, whose authentication token the instance
 * reads instead of creating a runner of its own.
 *
 * @internal
 */
export interface GlCfnInitRunnerToken {
  /** Secret with the runner authentication token as `token`. */
  readonly secret: ISecret;
  /** Id of the runner in GitLab. */
  readonly runnerId: string;
}

/**
 * Properties for {@link GlCfnInit.createInit}.
 *
 * @internal
 */
export interface GlCfnInitProps {
  /** Generated runner configuration written to `config.toml`. */
  readonly config: GitLabConfig;
  /** Runner tags added to the registration in addition to the defaults. */
  readonly tags?: string[];
  /** Secret holding the GitLab access token as `PrivateToken`. */
  readonly tokenSecret: ISecret;
  /** GitLab base URL. */
  readonly url: string;
  /** Registration request sent to `POST /api/v4/user/runners`. */
  readonly registration: RunnerRegistration;
  /**
   * Runner created at deploy time. When set, the instance writes its token
   * into `config.toml` and neither needs the access token nor creates a
   * runner.
   *
   * @default - every instance creates its own runner with the access token
   */
  readonly runnerToken?: GlCfnInitRunnerToken;
  /**
   * GitLab runner version to install.
   *
   * @default DEFAULT_RUNNER_VERSION
   */
  readonly runnerVersion?: string;
}

/**
 * Builds the CloudFormation Init that turns an Amazon Linux 2023 instance
 * into a registered GitLab runner with the Docker executor.
 *
 * @internal
 */
export class GlCfnInit {
  /**
   * Creates a CloudFormation Init to install and register a GitLab runner.
   *
   * Config sets run in this order: `base` (git, jq, AWS CLI config),
   * `docker` (Docker engine and the ECR credential helper), `gitlabrunner`
   * (pinned runner package for the instance architecture), `gitlabconfig`
   * (config.toml, registration payload and the bootstrap script) and
   * `startgitlab` (enable the service).
   *
   * @param scope - construct used to resolve account and region
   * @param props - runner configuration
   */
  public static createInit(
    scope: Construct,
    props: GlCfnInitProps,
  ): CloudFormationInit {
    const stack = Stack.of(scope);
    const runnerVersion = props.runnerVersion ?? DEFAULT_RUNNER_VERSION;

    const tags = buildRunnerTagList(stack, props.tags, props.registration);

    const registration: RunnerRegistration = {
      ...props.registration,
      tagList: tags,
    };

    return CloudFormationInit.fromConfigSets({
      configSets: {
        default: [
          'base',
          'docker',
          'gitlabrunner',
          'gitlabconfig',
          'startgitlab',
        ],
      },
      configs: {
        // Tools used by the bootstrap script and a default AWS region for
        // the CLI calls it makes.
        base: new InitConfig([
          InitCommand.shellCommand('command -v git || dnf install -y git'),
          InitCommand.shellCommand('command -v jq || dnf install -y jq'),
          GlCfnInit.setupAwsConfig(scope),
        ]),

        // Docker engine for the executor plus the ECR credential helper
        // referenced by DOCKER_AUTH_CONFIG in config.toml.
        docker: new InitConfig([
          InitPackage.yum('docker'),
          InitPackage.yum('amazon-ecr-credential-helper'),
          InitCommand.shellCommand('systemctl enable --now docker'),
          InitCommand.shellCommand(
            'id -u gitlab-runner || useradd -m gitlab-runner',
          ),
          InitCommand.shellCommand('usermod -a -G docker gitlab-runner'),
        ]),

        // Pinned runner package for the instance architecture. The runner
        // requires the helper images package of the same version.
        gitlabrunner: new InitConfig([
          InitCommand.shellCommand(
            [
              `RPM_URL="${runnerRpmBaseUrl(runnerVersion)}";`,
              'rpm -q gitlab-runner || {',
              `curl -sSfL "$RPM_URL/${RUNNER_HELPER_IMAGES_RPM}" --output /tmp/gitlab-runner-helper-images.rpm &&`,
              `curl -sSfL "$RPM_URL/${runnerRpmName('$(uname -m)')}" --output /tmp/gitlab-runner.rpm &&`,
              'dnf install -y /tmp/gitlab-runner-helper-images.rpm /tmp/gitlab-runner.rpm;',
              '}',
            ].join(' '),
          ),
        ]),

        // Runner configuration and its authentication token.
        gitlabconfig: new InitConfig([
          InitFile.fromString(
            '/etc/gitlab-runner/config.toml',
            props.config.generateToml(),
            { mode: '000600' },
          ),
          InitFile.fromFileInline(
            '/etc/gitlab-runner/start.sh',
            START_RUNNER_SCRIPT,
            { mode: '000755' },
          ),
          ...(props.runnerToken
            ? [
                InitCommand.shellCommand(
                  `/etc/gitlab-runner/start.sh --runner-token "${props.runnerToken.secret.secretArn}" "${props.runnerToken.runnerId}"`,
                ),
              ]
            : [
                InitFile.fromString(
                  '/etc/gitlab-runner/registration.json',
                  JSON.stringify(toGitLabRunnerRequest(registration)),
                  { mode: '000600' },
                ),
                InitCommand.shellCommand(
                  `/etc/gitlab-runner/start.sh "${props.tokenSecret.secretArn}" "${props.url}"`,
                ),
              ]),
        ]),

        // Start the runner with the registered configuration.
        startgitlab: new InitConfig([
          InitCommand.shellCommand('systemctl restart gitlab-runner'),
          InitService.enable('gitlab-runner', {
            enabled: true,
            ensureRunning: true,
          }),
        ]),
      },
    });
  }

  /**
   * Installs the CloudFormation helper scripts so cfn-init and cfn-signal
   * are available on Amazon Linux 2023.
   *
   * @param target - instance or autoscaling group whose user data is extended
   */
  public static addAwsCfnBootstrap(target: Instance | AutoScalingGroup) {
    target.addUserData('dnf install -y aws-cfn-bootstrap');
  }

  /**
   * Creates the log group that receives the bootstrap logs of the
   * instances. It is retained on deletion, so the logs of a failed and
   * rolled back deployment stay readable.
   *
   * @param scope - scope of the log group
   * @param id - id of the log group
   * @param retention - how long the logs are kept
   */
  public static createBootstrapLogGroup(
    scope: Construct,
    id: string,
    retention: RetentionDays = RetentionDays.ONE_MONTH,
  ): LogGroup {
    return new LogGroup(scope, id, { retention });
  }

  /**
   * Adds commands to the user data that install the CloudWatch agent and
   * ship the bootstrap logs to `logGroup`. They must run before cfn-init:
   * when the bootstrap fails, CloudFormation terminates the instance and its
   * logs are gone. A failure here does not stop the bootstrap.
   *
   * @param userData - user data that later runs cfn-init
   * @param logGroup - log group that receives the logs
   */
  public static addBootstrapLogging(userData: UserData, logGroup: ILogGroup) {
    const agentConfig = Fn.join('', [
      '{"logs":{"logs_collected":{"files":{"collect_list":[',
      Fn.join(
        ',',
        BOOTSTRAP_LOG_FILES.map((file) =>
          Fn.join('', [
            '{"file_path":"',
            file,
            '","log_group_name":"',
            logGroup.logGroupName,
            `","log_stream_name":"{instance_id}/${file.split('/').pop()}"}`,
          ]),
        ),
      ),
      ']}}}}',
    ]);
    userData.addCommands(
      '(',
      '  dnf install -y amazon-cloudwatch-agent &&',
      `  cat > ${BOOTSTRAP_LOG_AGENT_CONFIG} <<'EOF' &&`,
      agentConfig,
      'EOF',
      `  /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c file:${BOOTSTRAP_LOG_AGENT_CONFIG}`,
      ') || echo "Shipping the bootstrap logs to CloudWatch failed" >&2',
    );
  }

  /**
   * Allows the CloudWatch agent of the instances to write to the log group.
   *
   * @param logGroup - log group of the bootstrap logs
   * @param grantee - instance role
   */
  public static grantBootstrapLogging(logGroup: ILogGroup, grantee: IRole) {
    logGroup.grantWrite(grantee);
    grantee.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ['logs:DescribeLogStreams'],
        resources: [logGroup.logGroupArn],
      }),
    );
  }

  private static setupAwsConfig(scope: Construct): InitFile {
    return InitFile.fromString(
      '/root/.aws/config',
      `[default]\nregion = ${Stack.of(scope).region}\n`,
    );
  }
}
