/**
 * Checks that every artifact the constructs download at deploy or boot time
 * exists for the pinned versions:
 *
 * - the runner RPMs of the Docker executor for every architecture,
 * - the helper images RPM they depend on,
 * - the runner manager image of the Docker Autoscaler on Docker Hub,
 * - the default fleeting plugin on the GitLab container registry.
 *
 * The URLs are built by the same functions the constructs use, read from
 * the compiled `lib/`, so run `npm run compile` first. Exits non-zero when
 * an artifact is missing.
 */
/* global fetch */
import { createRequire } from 'node:module';
import process from 'node:process';

const require = createRequire(import.meta.url);
const {
  DEFAULT_RUNNER_VERSION,
} = require('../lib/config-generator/registration.js');
const {
  RUNNER_HELPER_IMAGES_RPM,
  RUNNER_RPM_ARCHITECTURES,
  runnerRpmBaseUrl,
  runnerRpmName,
} = require('../lib/executor/docker/cfn-init.js');
const {
  DEFAULT_FLEETING_PLUGIN,
  defaultManagerImage,
} = require('../lib/executor/docker-autoscaler/docker-autoscaler-executor.js');

const MANIFEST_TYPES = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

/** Splits `repo:tag` at the last colon that is not part of a host port. */
function splitReference(reference) {
  const index = reference.lastIndexOf(':');
  if (index <= reference.lastIndexOf('/')) {
    return { repository: reference, tag: 'latest' };
  }
  return {
    repository: reference.slice(0, index),
    tag: reference.slice(index + 1),
  };
}

async function checkUrl(url) {
  const response = await fetch(url, { method: 'HEAD' });
  return response.status;
}

/** HEAD request for a manifest with an anonymous pull token. */
async function checkManifest({ registry, tokenUrl, repository, tag }) {
  const tokenResponse = await fetch(tokenUrl(repository));
  if (!tokenResponse.ok) {
    return tokenResponse.status;
  }
  const { token } = await tokenResponse.json();
  const response = await fetch(
    `https://${registry}/v2/${repository}/manifests/${tag}`,
    {
      method: 'HEAD',
      headers: { Authorization: `Bearer ${token}`, Accept: MANIFEST_TYPES },
    },
  );
  return response.status;
}

/** Docker Hub image; official images without a namespace live in `library/`. */
function dockerHubImage(reference) {
  const { repository, tag } = splitReference(reference);
  const fullRepository = repository.includes('/')
    ? repository
    : `library/${repository}`;
  return {
    label: `docker.io/${fullRepository}:${tag}`,
    check: () =>
      checkManifest({
        registry: 'registry-1.docker.io',
        tokenUrl: (repo) =>
          `https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`,
        repository: fullRepository,
        tag,
      }),
  };
}

/**
 * Fleeting plugin reference as `gitlab-runner fleeting install` resolves it:
 * a bare name like `aws:1` means `registry.gitlab.com/gitlab-org/fleeting/plugins/aws:1`.
 */
function fleetingPlugin(reference) {
  const { repository, tag } = splitReference(reference);
  if (repository.includes('/')) {
    throw new Error(
      `Only short plugin names are supported by this check: ${reference}`,
    );
  }
  const fullRepository = `gitlab-org/fleeting/plugins/${repository}`;
  return {
    label: `registry.gitlab.com/${fullRepository}:${tag}`,
    check: () =>
      checkManifest({
        registry: 'registry.gitlab.com',
        tokenUrl: (repo) =>
          `https://gitlab.com/jwt/auth?service=container_registry&scope=repository:${repo}:pull`,
        repository: fullRepository,
        tag,
      }),
  };
}

const rpmBase = runnerRpmBaseUrl(DEFAULT_RUNNER_VERSION);
const checks = [
  ...[
    RUNNER_HELPER_IMAGES_RPM,
    ...RUNNER_RPM_ARCHITECTURES.map(runnerRpmName),
  ].map((file) => {
    const url = `${rpmBase}/${file}`;
    return { label: url, check: () => checkUrl(url) };
  }),
  dockerHubImage(defaultManagerImage(DEFAULT_RUNNER_VERSION)),
  fleetingPlugin(DEFAULT_FLEETING_PLUGIN),
];

const results = await Promise.all(
  checks.map(async ({ label, check }) => {
    try {
      return { label, status: await check() };
    } catch (error) {
      return { label, status: error.message };
    }
  }),
);

let failed = false;
for (const { label, status } of results) {
  const ok = status === 200;
  failed ||= !ok;
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${status} ${label}\n`);
}
process.exit(failed ? 1 : 0);
