# @deepseek-ai/dsh-experimental-tool-game-team

[English](README.md) | 中文

建立在现有持久 Agent Teams seam 之上的私有模型 intake 与启动工具。它先把原始创意转为设计师所有的规格任务，只有在产出的设计通过校验后，才创建或恢复完整的设计、玩法、美术、QA 与发布 roster。

## 配置

```yaml
- id: tool-game-team
  name: '@deepseek-ai/dsh-experimental-tool-game-team'
  config:
    provider: spawn
    context: fresh
    maxDesignBytes: 1048576
    maxEvidenceBytes: 131072
    maxIdeaChars: 16384
    maxReleaseEntries: 64
    maxReleaseTextChars: 16384
    maxReleaseManifestBytes: 1048576
```

`provider` 选择 continuable-subagent provider。`context` 选择全新 teammate 上下文或已完成 Lead 历史的 fork。可选的完整 `template` 配置为五个角色 profile 及其工作流任务提供部署默认值；浏览器 Team 工作台是日常编辑界面。角色 profile 包含通用主/备 `provider`/`model` 路由、`maxTokens`、`permissionPreset`、`requiresVision` 和 `enabled`。工作流任务包含 `blockedBy` 角色 key 与建议 `writeScopes`。设计与发布不可禁用；循环、重复 blocker、对已禁用角色的依赖及无法解析的权限预设都会在 Team 变更前失败。其余字段分别限制完整设计读取、试玩读取、原始创意输入、发布条目数、发布文本和已有发布 manifest 读取。

组合可选 Settings 服务后，本插件把实时 `game-team` 命名空间注册为一个原子当前模板与最多 20 个不可变浏览器版本。缺失角色会在创建后采样完整 profile 并记录到 Lead Session。冷恢复重新应用已采样 token 预算与权限预设；主 provider/model 由 subagent descriptor 保留。后续模板修改不会静默迁移已有成员。Lead 是当前 root Session，通过普通 Session 模型 API 选择，而不写入本区段。

## 原始创意 intake

`game_idea_start` 只对具有项目工作目录的精确 Team Lead 可用。它接受有界且非空的产品意图，以及可选的 workspace 相对设计路径。工具创建或恢复一个稳定的 `game-intake/v1` 任务，只启动 `game-designer`，分配 ready 任务，并要求该角色编写完整版本 1 规格、运行 `game_design_validate`，且仅在校验通过后通知 Lead。

规范化创意作为 JSON 编码的产品内容保留在持久任务描述中。使用相同创意和路径重复调用会恢复任务与设计师；对已有路径更换创意则失败，而不是静默替换项目意图。冲突或持久失败的设计师会在任务创建前被拒绝。如果 teammate provider 在任务 flush 后失败，创建过程仍可从持久前缀恢复。

## 启动行为

`game_team_start` 只对具有项目工作目录的精确 Team Lead Session 可用。它接受 workspace 相对设计路径，通过 `ctx.fs` 读取，要求完整版本 1 设计校验通过，并在改变 Team 状态前记录成功的文件系统观测。绝对或逃出路径，以及无效、缺失、超限、非文件或格式错误的设计，都不会创建成员或任务。

默认模板创建五个不可变 roster name：`game-designer`、`gameplay-engineer`、`art-director`、`qa-playtester` 与 `release-integrator`。编辑后的模板可省略已禁用的玩法、美术或 QA 角色，并在保留设计与发布角色时修改依赖和写入范围。默认主任务形成以下 DAG：

```text
design and acceptance
        |
        +------> simulation and gameplay ----+
        |                                    |
        +------> art and presentation -------+--> automated and browser playtest --> feedback correction and delivery
```

任务描述要求检查项目、遵守建议写入 scope、运行 focused check、提供证据报告且不得削弱验收。首个 ready 任务分配给设计师。每个角色的提示要求等待任务 ready、认领任务、在 scope 内工作、仅凭证据完成并向 Lead 报告。QA 角色让失败任务保持未完成并把问题发给负责角色；发布集成人员读取持久反馈、协调修正、检查待交付版本并记录回滚点。

## 重试与恢复

固定任务 subject 与 roster name 是重试键。重复调用复用匹配的未删除任务与 active roster 记录，只创建缺失条目，并重新指派 ready 且无 owner 的任务。已有 inactive 角色如仍有未完成工作，会收到持久 wakeup。冲突 roster name 在变更前失败；持久失败的角色因 Team name 不可变而要求新 root Session。

整个 roster 与 DAG 的创建不是单一事务。Agent Teams 会单独 flush 每次持久变更，因此取消或 provider 失败可能留下有效前缀；重复同一调用会从该前缀继续。工具不会删除或静默改写用户编辑过的任务。

可选 `/game-team-start [path]` Host command 为浏览器启动执行 `game_team_start`，而不复制其校验或变更逻辑。`/game-team-fallback <role>` 记录手动路由覆盖，并以该路由唤醒所选活跃或冷状态成员。模型请求失败会自动记录同一备用事件，并使用已采样备用路由重试。`gameTeam` Session projection 为浏览器工作台折叠已配置游戏 roster、`game-dev/v1` 任务、ready 状态、owner 与最新备用激活。

## 失败反馈路由

`game_feedback_route` 只对 Lead 可用，默认读取 `evidence/playtests/latest.json`。它在 Team 变更前校验完整持久记录。`pass` 结果只记录文件系统观测而不创建工作。`fail` 或 `mixed` 结果要求固定开发 roster，并使用带 brand 的证据 ID 作为重试键，为玩法修正和依赖该修正的独立 QA 复测各创建一个任务。

Ready 修正会分配给 `gameplay-engineer` 并通过持久 wakeup 交付。复测在修正完成前保持 blocked。修正完成后重复调用会分配并唤醒 `qa-playtester`；QA 描述要求重建浏览器预览并提供新的试玩与采集证据。任务对首次创建时，`release-integrator` 会收到持久交付冻结通知。重复调用复用相同 subject，不会为一条证据重复创建任务。

## 版本化交付

`game_release_prepare` 在设计、玩法、美术与 QA 任务完成后对 Team Lead 和 `release-integrator` 可用。它校验当前版本 1 设计以及每个项目相对交付物与证据文件，记录各文件的文件系统 version 和可用 size，并写入不可变版本 1 JSON manifest，其中含发布标签、回滚 ref、具体回滚指令与可选备注。

默认 `game-release-<version>.json` 路径是项目相对的。首次调用以 create-if-absent 发布；相同重试会读取并返回已有 manifest，而已变更文件或元数据不能覆盖该版本。工具把所有文件观测记录在调用者 Session 中。它清点已构建交付物，但不虚构或运行平台打包命令。

## 模型体验

### 游戏开发团队启动

#### 模型看到什么

一个稳定提示区段要求已获授权的 Lead 为原始意图调用 `game_idea_start`、等待经校验规格、调用 `game_team_start`、把重复调用视为恢复、用 `game_feedback_route` 路由未通过的浏览器证据，并通过 `game_release_prepare` 发布已验收交付物。四个 schema 公开有界创意文本、设计路径、可使用默认值的试玩路径，以及显式发布清单和回滚字段。结果指明当前持久阶段与其恢复动作。

#### Token 影响

插件可见时，每次请求都包含固定策略与四个工具 schema。Intake、路由与发布追加紧凑结果，每次启动追加一份包含五个 roster name 与五份任务摘要的有界结果。角色提示及后续协作消息属于各自 Session。

#### KV Cache 影响

当 provider、context 模式、schema 与策略不变时，前缀稳定。启动调用与持久 Team event 追加在可复用请求前缀之后。

## 已知限制与暂缓工作

- 可用角色词汇固定；模板可以启用角色并编辑 DAG，但不能定义新的角色类型。
- 团队模板面向整个 Harness 且只影响后续创建；它不会迁移已有队友，也不会按项目区分。
- 一名设计师在持久任务中解决原始创意的模糊性；intake 不会另行进行用户访谈或比较多份竞争设计。
- Task readiness 本身不会启动 inactive 角色；角色活跃时通过提示等待，重复启动会唤醒 inactive 且未完成的角色。
- Team 记录与发布 manifest 协调共享工作，但不替代 Git 审查、权限批准、构建、测试、签名或分发机制。
- 路由为每条未通过记录创建一个修正/复测任务对；它不推断负责子系统、不合并相关失败，也不判定新的 pass 足以发布。
