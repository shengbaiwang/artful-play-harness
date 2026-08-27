# Agent Note: 显式浏览器采集证据

Status: implemented

[English](2026-08-27-explicit-browser-capture-evidence.md) | 中文

## Problem

Game 面板能保留玩家判断和有界遥测，却不能持久化玩家实际看到的内容。让不透明游戏 iframe 直接获得同源上传权限会削弱其沙箱，而自动屏幕采集会绕过浏览器同意，并可能收集无关敏感内容。

## Decision

受信任的 Game Client 每次截图或录像都从 `getDisplayMedia` 开始。浏览器的显示表面选择器就是授权步骤。Region Capture 可用时会把已授权标签页收窄到 Game 舞台；拒绝或缺失时保留用户选择的标签页、窗口或屏幕。Client 生成 PNG 截图或仅含画面的 WebM，执行 Host 公布的字节与时长限制，并在重建和销毁时取消或忽略过期采集后续结果。

Godot 预览 Host 暴露同源二进制采集路由。它把元数据绑定到仍活跃的不可变预览 generation，校验尺寸、时长、完整请求体限制以及 PNG 或 WebM 签名，再把不可变媒体和经过校验的版本 1 sidecar 写入规范化的项目相对目录。串行写入使 `latest.json` 顺序与已接受保存一致。不完整媒体对会被清理，而仅 latest 指针失败时保留完整不可变媒体对。

`playtest-evidence` 拥有与引擎无关的 sidecar 类型和完整校验。`game_capture_read` 再次校验 sidecar，验证其引用的普通媒体文件和报告大小，并返回进入 Session 日志的模型可见路径。截图像素只有通过另行组合、具图像能力的 `read_image` 调用才会进入模型。

## Alternatives considered

**直接读取或插桩 iframe 帧缓冲。** iframe 被刻意设为不透明，不能仅为简化采集而赋予同源权限。

**每次构建或输入后自动采集。** 屏幕采集可能包含其他应用或标签页，因此每次会话都要求显式浏览器授权和可见控件。

**把二进制媒体存入 Session event 或工具结果。** 项目文件能保存大型证据而不膨胀每份 Session 日志；有日志的 sidecar 读取与图像工具结果可以重建模型实际看到的内容。

**强制要求 Region Capture。** 浏览器支持和有效的用户选择表面并不一致。保留用户显式选择的完整表面既维持授权也保证可用性，同时 UI 会警告敏感内容风险。

## Consequences

通用预览层现在能记录视觉证据，而不削弱 iframe 隔离，也不假设所有模拟都严格确定。采集与预览 generation 绑定，并作为项目产物供人类、视觉工具和 QA 角色检查。玩家必须选择正确表面，WebM 可用性仍取决于浏览器，视觉录像不包含音频和输入，有效 sidecar 只证明文件完整性事实，不证明视觉正确性。
