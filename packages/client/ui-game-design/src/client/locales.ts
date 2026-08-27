/** Localized labels and build diagnostics for the Godot Web preview. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'gameDesign'

/** Game-design dictionary key set. */
export type GameDesignKey =
  | 'view.game'
  | 'preview.title'
  | 'preview.project'
  | 'preview.example'
  | 'preview.status.building'
  | 'preview.status.loading'
  | 'preview.status.ready'
  | 'preview.status.error'
  | 'preview.empty.building'
  | 'preview.empty.error'
  | 'preview.rebuilding'
  | 'preview.keyboard'
  | 'control.rebuild'
  | 'capture.title'
  | 'capture.description'
  | 'capture.screenshot'
  | 'capture.record'
  | 'capture.stop'
  | 'capture.authorizing'
  | 'capture.recording'
  | 'capture.finishing'
  | 'capture.saving'
  | 'capture.saved.screenshot'
  | 'capture.saved.video'
  | 'capture.error'
  | 'telemetry.title'
  | 'telemetry.connected'
  | 'telemetry.waiting'
  | 'telemetry.state'
  | 'telemetry.performance'
  | 'telemetry.logs'
  | 'telemetry.empty'
  | 'telemetry.tick'
  | 'telemetry.hash'
  | 'feedback.title'
  | 'feedback.description'
  | 'feedback.outcome'
  | 'feedback.pass'
  | 'feedback.mixed'
  | 'feedback.fail'
  | 'feedback.note'
  | 'feedback.note.placeholder'
  | 'feedback.save'
  | 'feedback.saving'
  | 'feedback.saved'
  | 'feedback.error'
  | 'error.PROJECT_INVALID'
  | 'error.COMMAND_UNAVAILABLE'
  | 'error.EXPORT_TIMEOUT'
  | 'error.EXPORT_FAILED'
  | 'error.OUTPUT_INVALID'
  | 'error.HOST_ERROR'
  | 'error.NETWORK_ERROR'
  | 'error.PROTOCOL_ERROR'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Godot Web preview controls and build diagnostics. */
    'gameDesign': GameDesignKey
  }
}

/** Simplified Chinese dictionary. */
export const zh: Record<GameDesignKey, string> = {
  'view.game': 'Game',
  'preview.title': 'Godot Web 试玩',
  'preview.project': '当前项目',
  'preview.example': '随附示例',
  'preview.status.building': '正在导出当前项目',
  'preview.status.loading': '正在加载 Web 构建',
  'preview.status.ready': 'Godot Web 构建已加载',
  'preview.status.error': '构建失败',
  'preview.empty.building': '正在生成 index.html、.wasm 和 .pck…',
  'preview.empty.error': '修复下方构建错误后重新构建。',
  'preview.rebuilding': '正在重新构建',
  'preview.keyboard': '点击游戏画面后使用项目定义的输入',
  'control.rebuild': '重新构建当前项目',
  'capture.title': '画面证据',
  'capture.description': '浏览器会要求你明确选择要共享的 tab、窗口或屏幕。请只选择不含敏感内容的游戏画面。支持时会自动裁剪到 Game 区域。',
  'capture.screenshot': '采集截图',
  'capture.record': '开始录像',
  'capture.stop': '停止并保存',
  'capture.authorizing': '等待授权',
  'capture.recording': '正在录像；可从浏览器共享条或此面板停止。',
  'capture.finishing': '正在完成录像',
  'capture.saving': '正在保存媒体证据',
  'capture.saved.screenshot': '截图已保存',
  'capture.saved.video': '录像已保存',
  'capture.error': '采集失败',
  'telemetry.title': '试玩遥测',
  'telemetry.connected': '已连接当前构建',
  'telemetry.waiting': '等待游戏上报',
  'telemetry.state': '状态快照',
  'telemetry.performance': '性能',
  'telemetry.logs': '游戏日志',
  'telemetry.empty': '暂无数据',
  'telemetry.tick': 'Tick',
  'telemetry.hash': '状态哈希',
  'feedback.title': '保存试玩证据',
  'feedback.description': '将当前构建、遥测摘要与玩家判断保存到项目中，供 Harness 后续读取。',
  'feedback.outcome': '本轮结果',
  'feedback.pass': '通过',
  'feedback.mixed': '部分达到预期',
  'feedback.fail': '未通过',
  'feedback.note': '试玩反馈',
  'feedback.note.placeholder': '记录操作感受、问题复现步骤或下一轮修改建议（可选）',
  'feedback.save': '保存本轮试玩',
  'feedback.saving': '正在保存',
  'feedback.saved': '证据已保存',
  'feedback.error': '保存失败',
  'error.PROJECT_INVALID': '当前目录不是可导出的 Godot Web 项目',
  'error.COMMAND_UNAVAILABLE': '找不到 Godot 可执行文件',
  'error.EXPORT_TIMEOUT': 'Godot Web 导出超时',
  'error.EXPORT_FAILED': 'Godot Web 导出命令失败',
  'error.OUTPUT_INVALID': 'Godot 导出缺少必需的 Web 文件',
  'error.HOST_ERROR': '预览服务器发生错误',
  'error.NETWORK_ERROR': '无法请求 Web 构建',
  'error.PROTOCOL_ERROR': '预览服务器返回了无效响应',
}

/** English dictionary. */
export const en: Record<GameDesignKey, string> = {
  'view.game': 'Game',
  'preview.title': 'Godot Web preview',
  'preview.project': 'Current project',
  'preview.example': 'Bundled example',
  'preview.status.building': 'Exporting the current project',
  'preview.status.loading': 'Loading the Web build',
  'preview.status.ready': 'Godot Web build loaded',
  'preview.status.error': 'Build failed',
  'preview.empty.building': 'Generating index.html, .wasm, and .pck…',
  'preview.empty.error': 'Fix the build error below, then rebuild.',
  'preview.rebuilding': 'Rebuilding',
  'preview.keyboard': 'Click the game, then use the inputs defined by the project',
  'control.rebuild': 'Rebuild current project',
  'capture.title': 'Visual evidence',
  'capture.description': 'The browser explicitly asks you to choose a tab, window, or screen. Select only a game surface without sensitive content. When supported, capture is cropped to the Game stage.',
  'capture.screenshot': 'Capture screenshot',
  'capture.record': 'Start recording',
  'capture.stop': 'Stop and save',
  'capture.authorizing': 'Awaiting permission',
  'capture.recording': 'Recording; stop from the browser sharing bar or this panel.',
  'capture.finishing': 'Finishing recording',
  'capture.saving': 'Saving media evidence',
  'capture.saved.screenshot': 'Screenshot saved',
  'capture.saved.video': 'Recording saved',
  'capture.error': 'Capture failed',
  'telemetry.title': 'Playtest telemetry',
  'telemetry.connected': 'Connected to current build',
  'telemetry.waiting': 'Waiting for game instrumentation',
  'telemetry.state': 'State snapshot',
  'telemetry.performance': 'Performance',
  'telemetry.logs': 'Game log',
  'telemetry.empty': 'No data',
  'telemetry.tick': 'Tick',
  'telemetry.hash': 'State hash',
  'feedback.title': 'Save playtest evidence',
  'feedback.description': 'Save this build, its telemetry summary, and the player judgment in the project for Harness follow-up.',
  'feedback.outcome': 'Outcome',
  'feedback.pass': 'Pass',
  'feedback.mixed': 'Mixed',
  'feedback.fail': 'Fail',
  'feedback.note': 'Player feedback',
  'feedback.note.placeholder': 'Optional feel notes, reproduction steps, or requested changes',
  'feedback.save': 'Save this playtest',
  'feedback.saving': 'Saving',
  'feedback.saved': 'Evidence saved',
  'feedback.error': 'Save failed',
  'error.PROJECT_INVALID': 'The current directory is not an exportable Godot Web project',
  'error.COMMAND_UNAVAILABLE': 'The Godot executable is unavailable',
  'error.EXPORT_TIMEOUT': 'The Godot Web export timed out',
  'error.EXPORT_FAILED': 'The Godot Web export command failed',
  'error.OUTPUT_INVALID': 'The Godot export is missing required Web files',
  'error.HOST_ERROR': 'The preview server failed',
  'error.NETWORK_ERROR': 'The Web build request failed',
  'error.PROTOCOL_ERROR': 'The preview server returned an invalid response',
}
