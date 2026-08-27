// Keyless assembled-browser coverage for the opt-in game-development console.
import { chmod, copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden,
  launchWebScaffold, seedSession, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { createChatScrollFixture } from './chat-scroll-fixture.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('./snapshots/game-design', import.meta.url))
const CONSOLE_EXPECTED = join(SNAPSHOT_DIR, 'console.expected.md')
const TEAM_EXPECTED = join(SNAPSHOT_DIR, 'team.expected.md')
const OVERLAY = fileURLToPath(new URL('./game-design.overlay.yml', import.meta.url))
const FAKE_EXPORTER = fileURLToPath(new URL('./fixtures/fake-godot-web-export.mjs', import.meta.url))
const MODE = webSnapshotMode()
const SESSION_ID = 'game-design-web-e2e'
const FIXTURE = createChatScrollFixture({
  markerPrefix: 'GAME_DESIGN',
  title: 'Game design console',
  turns: 1,
})

async function openSeed(page: Page): Promise<void> {
  const searchButton = page.getByRole('button', { name: 'Search sessions' })
  if (await searchButton.getAttribute('aria-expanded') !== 'true') await searchButton.click()
  const search = page.getByRole('textbox', { name: 'Search sessions...', exact: true })
  await search.fill(FIXTURE.markers.user(1))
  const result = page.getByRole('tree', { name: 'Search results' }).getByRole('treeitem')
  await result.first().waitFor({ timeout: 60_000 })
  await result.first().click()
  await page.getByRole('tab', { name: 'Game' }).waitFor({ timeout: 30_000 })
}

describe('web e2e: game-development console', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let exporterRoot: string | undefined
  let originalExporterCommand: string | undefined

  beforeAll(async () => {
    exporterRoot = await mkdtemp(join(tmpdir(), 'dsh-game-preview-exporter-'))
    const exporter = join(exporterRoot, 'godot-fixture')
    await copyFile(FAKE_EXPORTER, exporter)
    await chmod(exporter, 0o755)
    originalExporterCommand = process.env.DSH_GAME_PREVIEW_TEST_COMMAND
    process.env.DSH_GAME_PREVIEW_TEST_COMMAND = exporter
    scaffold = await launchWebScaffold({ extraOverlayPath: OVERLAY, examplesModuleFallback: true })
    await writeFile(join(scaffold.workspaceCwd, 'project.godot'), '[application]\nconfig/name="Web fixture"\n')
    await writeFile(join(scaffold.workspaceCwd, 'export_presets.cfg'), '[preset.0]\nname="Web"\nplatform="Web"\n')
    await seedSession(scaffold, FIXTURE.log, SESSION_ID)
    const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.baseUrl, { waitUntil: 'load' })
    await openSeed(page)
    await page.getByRole('tab', { name: 'Game' }).click()
    await page.getByText('Godot Web build loaded', { exact: true }).waitFor({ timeout: 10_000 })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
    if (originalExporterCommand === undefined) delete process.env.DSH_GAME_PREVIEW_TEST_COMMAND
    else process.env.DSH_GAME_PREVIEW_TEST_COMMAND = originalExporterCommand
    if (exporterRoot !== undefined) await rm(exporterRoot, { recursive: true, force: true })
  })

  it('loads the exported project and replaces it only after a successful rebuild', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-game-design'))
    const view = page.locator('[data-game-design-view]')
    const frame = view.locator('iframe')
    expect(await frame.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock')

    const snapshot = await captureStableAria(page, '[data-game-design-view]', scaffold.workspaceCwd)
    await compareOrRefreshGolden(CONSOLE_EXPECTED, snapshot, MODE)

    const game = page.frameLocator('[data-game-design-view] iframe')
    await game.getByRole('heading', { name: 'GODOT WEB BUILD 1' }).waitFor()
    const telemetry = view.locator('[data-game-preview-telemetry]')
    await telemetry.getByText('Connected to current build', { exact: true }).waitFor()
    await telemetry.getByText('"generation": 1', { exact: false }).waitFor()
    await telemetry.getByText('60.0 FPS · 16.67 ms', { exact: true }).waitFor()
    await game.getByRole('button', { name: 'Advance deterministic tick' }).click()
    await game.getByText('Tick 1', { exact: true }).waitFor()
    await telemetry.getByText('Tick: 1', { exact: true }).waitFor()
    await telemetry.getByText('[info] advanced to tick 1', { exact: true }).waitFor()
    await view.getByRole('combobox', { name: 'Outcome' }).selectOption('fail')
    await view.getByRole('textbox', { name: 'Player feedback' }).fill('Jump input dropped during the first encounter.')
    await view.getByRole('button', { name: 'Save this playtest' }).click()
    await view.getByText(/^Evidence saved: evidence\/playtests\//u).waitFor()
    const evidence = JSON.parse(await readFile(
      join(scaffold.workspaceCwd, 'evidence', 'playtests', 'latest.json'),
      'utf8',
    )) as Record<string, unknown>
    expect(evidence).toMatchObject({
      version: 1,
      adapter: 'godot-web',
      generation: '1',
      previewUrl: '/game-preview/assets/1/index.html',
      outcome: 'fail',
      note: 'Jump input dropped during the first encounter.',
      telemetry: {
        sequence: 4,
        state: { sequence: 4, tick: 1, stateHash: 'tick:1', snapshot: { tick: 1, generation: 1 } },
        performance: { sequence: 1, fps: 60, frameTimeMs: 16.67 },
        logs: [
          { sequence: 0, level: 'info', message: 'fixture build 1 started' },
          { sequence: 3, level: 'info', message: 'advanced to tick 1' },
        ],
      },
    })
    expect(evidence.id).toEqual(expect.any(String))
    expect(evidence.createdAt).toEqual(expect.any(Number))
    expect(evidence.startedAt).toEqual(expect.any(Number))
    expect(evidence.endedAt).toEqual(expect.any(Number))
    const firstSrc = await frame.getAttribute('src')
    expect(firstSrc).toMatch(/^\/game-preview\/assets\/1\/index\.html$/)
    expect((await fetch(`${scaffold.baseUrl}/game-preview/assets/1/index.wasm`)).headers.get('content-type')).toBe('application/wasm')
    expect(await (await fetch(`${scaffold.baseUrl}/game-preview/assets/1/index.pck`)).text()).toBe('fixture-pack')

    await view.getByRole('button', { name: 'Rebuild current project' }).click()
    await view.getByText('Rebuilding', { exact: true }).waitFor()
    expect(await frame.getAttribute('src')).toBe(firstSrc)
    await game.getByRole('heading', { name: 'GODOT WEB BUILD 2' }).waitFor()
    await expect.poll(() => frame.getAttribute('src')).not.toBe(firstSrc)
    await telemetry.getByText('"generation": 2', { exact: false }).waitFor()
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 60_000)

  it('configures a versioned game-development role and workflow through the Team workbench', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-game-team'))
    await page.getByRole('tab', { name: 'Team' }).click()
    const view = page.locator('[data-game-team-view]')
    await view.getByRole('heading', { name: 'Agent team workbench' }).waitFor()
    const snapshot = await captureStableAria(page, '[data-game-team-view]', scaffold.workspaceCwd)
    await compareOrRefreshGolden(TEAM_EXPECTED, snapshot, MODE)

    await view.getByRole('button', { name: /Gameplay engineer/u }).click()
    await view.getByRole('combobox', { name: 'Primary model' }).selectOption({ index: 1 })
    await view.getByRole('combobox', { name: 'Fallback model' }).selectOption({ index: 1 })
    await view.getByRole('spinbutton', { name: 'Output budget / request' }).fill('8192')
    await view.getByRole('button', { name: /Workflow/u }).click()
    await view.getByRole('textbox', { name: 'Advisory write scopes' }).fill('scripts, scenes, addons')
    await view.getByRole('button', { name: 'Save team configuration' }).click()
    await view.getByText('Team configuration and version saved', { exact: true }).waitFor()
    await expect.poll(
      async () => readFile(join(scaffold.harnessHome, 'settings.yaml'), 'utf8'),
      { timeout: 10_000 },
    ).toContain('game-team:')
    const document = await readFile(join(scaffold.harnessHome, 'settings.yaml'), 'utf8')
    expect(document).toContain('state:')
    expect(document).toContain('template:')
    expect(document).toContain('roles:')
    expect(document).toContain('gameplay:')
    expect(document).toContain('provider:')
    expect(document).toContain('model:')
    expect(document).toContain('maxTokens: 8192')
    expect(document).toContain('workflow:')
    expect(document).toContain('addons')
    expect(document).toContain('versions:')
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 60_000)

  it.skipIf(MODE === 'record')('keeps the fixture inventory closed', async () => {
    await assertFixtureInventory(SNAPSHOT_DIR, ['console.expected.md', 'team.expected.md'])
  })
})
