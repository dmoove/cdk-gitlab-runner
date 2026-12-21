---
'@dmoove/cdk-gitlab-runner': minor
---

Docker executor: ship the bootstrap logs (`cloud-init-output.log`,
`cfn-init.log`, `cfn-init-cmd.log`) to a retained CloudWatch log group, so a
failed and rolled back bootstrap can be diagnosed (#110). On by default;
`bootstrapLogs: false` turns it off and `logRetention` sets the retention
(default one month). The log group is exposed as `bootstrapLogGroup`.
