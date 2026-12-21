/**
 * GitLab runner version installed on the executor instances.
 *
 * Pinned so deployments are reproducible. Override it with
 * `RunnerConfig.runnerVersion`.
 */
export const DEFAULT_RUNNER_VERSION = '19.7.0';

/**
 * Scope of a runner created through `POST /api/v4/user/runners`.
 */
export enum RunnerType {
  /** Available to every project of the GitLab instance (admin token). */
  INSTANCE = 'instance_type',
  /** Available to all projects of a group. Requires `groupId`. */
  GROUP = 'group_type',
  /** Available to a single project. Requires `projectId`. */
  PROJECT = 'project_type',
}

/**
 * Whether a runner may pick up jobs from unprotected branches and tags.
 */
export enum RunnerAccessLevel {
  NOT_PROTECTED = 'not_protected',
  REF_PROTECTED = 'ref_protected',
}

/**
 * Runner created through `POST /api/v4/user/runners`.
 *
 * Every property maps to the request attribute of the same name in
 * snake_case (`runnerType` → `runner_type`). The bootstrap script appends
 * the EC2 instance id to `description`.
 *
 * @see https://docs.gitlab.com/api/users/#create-a-runner-linked-to-a-user
 */
export interface RunnerRegistration {
  /** Scope of the runner. */
  readonly runnerType: RunnerType;
  /**
   * Group the runner belongs to. Required for `RunnerType.GROUP`.
   *
   * @default - none
   */
  readonly groupId?: number;
  /**
   * Project the runner belongs to. Required for `RunnerType.PROJECT`.
   *
   * @default - none
   */
  readonly projectId?: number;
  /**
   * Description of the runner.
   *
   * @default - none
   */
  readonly description?: string;
  /**
   * Whether the runner starts paused.
   *
   * @default false
   */
  readonly paused?: boolean;
  /**
   * Whether the runner is locked to its current projects.
   *
   * @default - GitLab default
   */
  readonly locked?: boolean;
  /**
   * Whether the runner picks up jobs without tags.
   *
   * @default - GitLab default
   */
  readonly runUntagged?: boolean;
  /**
   * Tags of the runner.
   *
   * @default - none
   */
  readonly tagList?: string[];
  /**
   * Whether the runner only runs jobs of protected refs.
   *
   * @default - GitLab default
   */
  readonly accessLevel?: RunnerAccessLevel;
  /**
   * Maximum job timeout in seconds, at least 600.
   *
   * @default - no runner specific limit
   */
  readonly maximumTimeout?: number;
  /**
   * Free-form maintenance note.
   *
   * @default - none
   */
  readonly maintenanceNote?: string;
}

/**
 * Converts a registration into the `POST /api/v4/user/runners` request body.
 *
 * @internal
 */
export function toGitLabRunnerRequest(
  registration: RunnerRegistration,
): Record<string, unknown> {
  return {
    runner_type: registration.runnerType,
    group_id: registration.groupId,
    project_id: registration.projectId,
    description: registration.description,
    paused: registration.paused,
    locked: registration.locked,
    run_untagged: registration.runUntagged,
    tag_list: registration.tagList,
    access_level: registration.accessLevel,
    maximum_timeout: registration.maximumTimeout,
    maintenance_note: registration.maintenanceNote,
  };
}

/**
 * Builds the tag list of a runner: the executor tags, the tags already on
 * the registration and the defaults (account, region, `docker`, `runner`),
 * trimmed and without duplicates.
 *
 * @param defaults - account id and region of the stack
 * @param tags - GitLab runner tags of the executor
 * @param registration - registration whose `tagList` is merged
 *
 * @internal
 */
export function buildRunnerTagList(
  defaults: { readonly account: string; readonly region: string },
  tags: string[] | undefined,
  registration: RunnerRegistration,
): string[] {
  return [
    ...(tags ?? []),
    ...(registration.tagList ?? []),
    defaults.account,
    defaults.region,
    'docker',
    'runner',
  ]
    .map((tag) => tag.trim())
    .filter((tag, index, all) => tag.length > 0 && all.indexOf(tag) === index);
}

/**
 * Validates that the registration names the group or project it needs.
 *
 * @internal
 */
export function validateRunnerRegistration(
  registration: RunnerRegistration,
): void {
  if (
    registration.runnerType === RunnerType.GROUP &&
    registration.groupId === undefined
  ) {
    throw new Error('A group runner requires groupId');
  }
  if (
    registration.runnerType === RunnerType.PROJECT &&
    registration.projectId === undefined
  ) {
    throw new Error('A project runner requires projectId');
  }
  if (
    registration.maximumTimeout !== undefined &&
    registration.maximumTimeout < 600
  ) {
    throw new Error('maximumTimeout must be at least 10 minutes');
  }
}
