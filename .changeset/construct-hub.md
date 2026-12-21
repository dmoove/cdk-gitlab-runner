---
'@dmoove/cdk-gitlab-runner': minor
---

Publish the library as a jsii module so it is listed on Construct Hub.

Breaking changes to make the API jsii-compatible:

- `RunnerRegistration` properties are camelCase (`runnerType`, `groupId`,
  `projectId`, `runUntagged`, `tagList`, `accessLevel`, `maximumTimeout`,
  `maintenanceNote`). The request sent to GitLab still uses the snake_case
  API names.
- `GitLabConfig.addDockerAutoscaler(autoscaler, docker?)` takes the
  autoscaler settings first.
