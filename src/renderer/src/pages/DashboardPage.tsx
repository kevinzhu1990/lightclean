import { useEffect, useState, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  HardDrive,
  Sparkles,
  FileStack,
  Search,
  Database,
  Trash2,
  Zap,
  Shield,
  Wifi,
  Loader2,
  Cpu,
  Check,
  Download,
  Server,
  Gamepad2,
  BarChart3,
  MemoryStick
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { StatCard } from '@/components/shared/StatCard'
import { HealthScore } from '@/components/shared/HealthScore'
import { cn, formatBytes, formatDate, formatNumber } from '@/lib/utils'
import { useStatsStore } from '@/stores/stats-store'
import { useHistoryStore } from '@/stores/history-store'
import { useScanStore } from '@/stores/scan-store'
import { useUpdaterStore } from '@/stores/updater-store'
import { useServiceStore } from '@/stores/service-store'
import { useStartupStore } from '@/stores/startup-store'
import { useGameModeStore } from '@/stores/game-mode-store'
import type { DriveInfo, ScanResult, ScanItem, CleanResult, PerfQuickStats } from '@shared/types'
import { CleanerType } from '@shared/enums'
import { usePlatform } from '@/hooks/usePlatform'
import { summarizeCleanResults, toggleSelectionGroup, deduplicatePaths, dashboardPreviewItems } from '@/lib/dashboard-clean'

type OneClickPhase = 'idle' | 'scanning' | 'cleaning' | 'done'

interface OneClickResult {
  spaceRecovered: number
  recycled: number
  permanent: number
  unknownSize: number
  filesCleaned: number
  skipped: number
  failures: string[]
}
interface PreviewGroup {
  key: string
  type: CleanerType
  subcategory: string
  items: ScanItem[]
}

const CLEANER_SCAN_FNS: { type: CleanerType; scan: () => Promise<ScanResult[]>; clean: (ids: string[]) => Promise<CleanResult> }[] = [
  { type: CleanerType.System, scan: () => window.lightclean.systemScan(), clean: (ids) => window.lightclean.systemClean(ids) },
  { type: CleanerType.Browser, scan: () => window.lightclean.browserScan(), clean: (ids) => window.lightclean.browserClean(ids) },
  { type: CleanerType.App, scan: () => window.lightclean.appScan(), clean: (ids) => window.lightclean.appClean(ids) },
  { type: CleanerType.Gaming, scan: () => window.lightclean.gamingScan(), clean: (ids) => window.lightclean.gamingClean(ids) },
  { type: CleanerType.Environment, scan: () => window.lightclean.environmentScan(), clean: (ids) => window.lightclean.environmentClean(ids) },
]

// ── Gauge colors ─────────────────────────────────────────────

function gaugeColor(pct: number): string {
  if (pct >= 85) return '#ef4444'
  if (pct >= 60) return '#f59e0b'
  return '#22c55e'
}

// ── Component ────────────────────────────────────────────────

export function DashboardPage() {
  const { t } = useTranslation('dashboard')
  const { features, platform } = usePlatform()
  const stats = useStatsStore((s) => s.stats)
  const recomputeStats = useStatsStore((s) => s.recompute)
  const historyStore = useHistoryStore()
  const scanStore = useScanStore()
  const updaterHasChecked = useUpdaterStore((s) => s.hasChecked)
  const serviceHasScanned = useServiceStore((s) => s.hasScanned)
  const startupItems = useStartupStore((s) => s.items)
  const gameModeActive = useGameModeStore((s) => s.active)
  const gameModeActivatedAt = useGameModeStore((s) => s.activatedAt)
  const cleanStartRef = useRef<number>(0)
  const navigate = useNavigate()
  const [drives, setDrives] = useState<DriveInfo[]>([])
  const [phase, setPhase] = useState<OneClickPhase>('idle')
  const [phaseLabel, setPhaseLabel] = useState('')
  const [result, setResult] = useState<OneClickResult | null>(null)
  const [preview, setPreview] = useState<PreviewGroup[] | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [scanFailures, setScanFailures] = useState<string[]>([])
  const [stepProgress, setStepProgress] = useState({ current: 0, total: 0 })

  // ── Lightweight system metrics (no heavy process polling) ──
  const [perf, setPerf] = useState<PerfQuickStats | null>(null)

  useEffect(() => {
    let cancelled = false
    // Initial sample seeds the CPU diff; first result will read 0%
    window.lightclean?.perfQuickStats?.().catch(() => {})
    const poll = async () => {
      try {
        const data = await window.lightclean?.perfQuickStats?.()
        if (!cancelled && data) setPerf(data)
      } catch { /* best effort */ }
    }
    // Poll every 3s — uses only os.cpus()/os.freemem(), near-zero cost
    const iv = setInterval(poll, 3000)
    // First real read after 1s (gives CPU diff time to accumulate)
    const initial = setTimeout(poll, 1000)
    return () => { cancelled = true; clearInterval(iv); clearTimeout(initial) }
  }, [])

  // ── Game Mode elapsed timer ────────────────────────────────
  const [gmElapsed, setGmElapsed] = useState(0)
  useEffect(() => {
    if (!gameModeActive || !gameModeActivatedAt) { setGmElapsed(0); return }
    const start = new Date(gameModeActivatedAt).getTime()
    const tick = () => setGmElapsed(Date.now() - start)
    tick()
    const iv = setInterval(tick, 1000)
    return () => clearInterval(iv)
  }, [gameModeActive, gameModeActivatedAt])

  const refreshDrives = useCallback(() => {
    window.lightclean?.diskDrives?.().then(setDrives).catch(() => {})
  }, [])

  useEffect(() => { refreshDrives() }, [refreshDrives])

  // ── Health score ───────────────────────────────────────────

  const toolCoverage = (() => {
    const entries = historyStore.entries
    const twoWeeksAgo = Date.now() - 14 * 24 * 60 * 60 * 1000
    const recentEntries = entries.filter((e) => new Date(e.timestamp).getTime() > twoWeeksAgo)
    const recentTypes = new Set(recentEntries.map((e) => e.type))
    const allTypes = new Set(entries.map((e) => e.type))

    const historyTools = [
      { key: 'cleaner' as const, label: t('toolLabelCleaner'), icon: Search, color: '#f59e0b' },
      ...(features.registry ? [{ key: 'registry' as const, label: t('toolLabelRegistry'), icon: Database, color: '#3b82f6' }] : []),
      ...(features.drivers ? [{ key: 'drivers' as const, label: t('toolLabelDrivers'), icon: Cpu, color: '#a855f7' }] : [])
    ]

    const historyResults = historyTools.map((t) => ({
      ...t,
      usedRecently: recentTypes.has(t.key),
      usedEver: allTypes.has(t.key)
    }))

    const sessionTools = [
      { key: 'updater', label: t('toolLabelUpdater'), icon: Download, color: '#06b6d4', active: updaterHasChecked },
      { key: 'services', label: t('toolLabelServices'), icon: Server, color: '#ec4899', active: serviceHasScanned },
      { key: 'startup', label: t('toolLabelStartup'), icon: Zap, color: '#22c55e', active: startupItems.length > 0 }
    ]

    const sessionResults = sessionTools.map((t) => ({
      key: t.key,
      label: t.label,
      icon: t.icon,
      color: t.color,
      usedRecently: t.active,
      usedEver: t.active
    }))

    return [...historyResults, ...sessionResults]
  })()

  const toolRoutes: Record<string, string> = {
    cleaner: '/cleaner',
    registry: '/registry',
    drivers: '/drivers',
    updater: '/updates',
    services: '/services',
    startup: '/startup'
  }

  const healthScore = (() => {
    const totalTools = toolCoverage.length
    const doneTools = toolCoverage.filter((t) => t.usedRecently).length
    let score = Math.round((doneTools / totalTools) * 60)

    if (drives.length > 0) {
      const worstUsage = Math.max(...drives.map((d) => d.usedSpace / d.totalSize))
      if (worstUsage > 0.7) {
        score -= Math.min(20, Math.round((worstUsage - 0.7) / 0.3 * 20))
      }
    }

    if (stats.lastScanDate) {
      const daysSinceScan = (Date.now() - new Date(stats.lastScanDate).getTime()) / (1000 * 60 * 60 * 24)
      score -= Math.min(20, Math.round(daysSinceScan * (20 / 7)))
    } else {
      score -= 10
    }

    if (stats.lastScanDate) score += 40
    return Math.max(0, Math.min(100, score))
  })()

  // Scan first. Only individually selectable, recommended items enter the preview.
  // The recycle bin is excluded: its API empties the whole bin rather than selected items.
  const startPreview = useCallback(async () => {
    if (phase === 'scanning' || phase === 'cleaning') return
    cleanStartRef.current = Date.now()
    setPhase('scanning')
    setResult(null)
    setPreview(null)
    const groups: PreviewGroup[] = []
    const failures: string[] = []
    const ids = new Set<string>()
    const seenPaths = new Set<string>()
    setStepProgress({ current: 0, total: CLEANER_SCAN_FNS.length })
    try {
      await window.lightclean.cleanerScanStart()
      for (const [index, { type, scan }] of CLEANER_SCAN_FNS.entries()) {
        setPhaseLabel(t('phaseLabelScanningType', { type }))
        try {
          const results = await scan()
          for (const [groupIndex, entry] of results.entries()) {
            for (const warning of entry.scanWarnings || []) failures.push(`${warning.path}: ${warning.reason}`)
            if (entry.subcategory === '__elevation_required') failures.push(entry.group || 'Administrator privileges required')
            if (scanStore.excludedSubcategories.has(entry.subcategory)) continue
            const items = deduplicatePaths(dashboardPreviewItems(entry), seenPaths, platform === 'win32')
            if (!items.length) continue
            groups.push({ key: `${type}:${groupIndex}`, type, subcategory: entry.subcategory, items })
            for (const item of items) ids.add(`${type}:${item.id}`)
          }
        } catch (error) {
          failures.push(`${type}: ${error instanceof Error ? error.message : String(error)}`)
        }
        setStepProgress({ current: index + 1, total: CLEANER_SCAN_FNS.length })
      }
      setPreview(groups)
      setSelected(ids)
      setScanFailures(failures)
      setPhase('idle')
    } catch (error) {
      setScanFailures([error instanceof Error ? error.message : String(error)])
      setPreview([])
      setPhase('idle')
    } finally {
      setPhaseLabel('')
    }
  }, [phase, scanStore.excludedSubcategories, t, platform])

  const handlePreviewClean = useCallback(async () => {
    if (!preview || selected.size === 0 || phase === 'cleaning') return
    setPhase('cleaning')
    const responses: CleanResult[] = []
    const failures = [...scanFailures]
    const planned = new Set(selected)
    for (const [index, { type, clean }] of CLEANER_SCAN_FNS.entries()) {
      const ids = [...new Set(preview.filter((group) => group.type === type)
        .flatMap((group) => group.items.filter((item) => planned.has(`${type}:${item.id}`)).map((item) => item.id)))]
      if (!ids.length) continue
      setStepProgress({ current: index + 1, total: CLEANER_SCAN_FNS.length })
      setPhaseLabel(t('phaseLabelCleaningType', { type }))
      try {
        const response = await clean(ids)
        responses.push(response)
        const missing = Math.max(0, ids.length - response.filesDeleted - response.filesSkipped)
        if (missing > 0) {
          responses.push({ totalCleaned: 0, filesDeleted: 0, filesSkipped: missing, errors: [], needsElevation: false })
          failures.push(`${type}: ${missing} items have no reported outcome`)
        }
      } catch (error) {
        responses.push({ totalCleaned: 0, filesDeleted: 0, filesSkipped: ids.length, errors: [], needsElevation: false })
        failures.push(`${type}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const summary = summarizeCleanResults(responses, failures)
    const notSelected = new Set(preview.flatMap((group) => group.items.map((item) => `${group.type}:${item.id}`))).size - planned.size
    const skipped = summary.skipped + notSelected
    await historyStore.addEntry({
      id: Date.now().toString(), type: 'cleaner', timestamp: new Date().toISOString(),
      duration: Date.now() - cleanStartRef.current,
      totalItemsFound: planned.size + notSelected,
      totalItemsCleaned: summary.files, totalItemsSkipped: skipped,
      // Historical fields store processed logical bytes, not verified free space.
      totalSpaceSaved: summary.space,
      categories: [{ name: 'Reviewed file cleanup', itemsFound: planned.size + notSelected, itemsCleaned: summary.files, spaceSaved: summary.space }],
      errorCount: summary.failures.length
    })
    recomputeStats()
    setResult({ spaceRecovered: summary.space, recycled: summary.recycled, permanent: summary.permanent, unknownSize: summary.unknownSize, filesCleaned: summary.files, skipped, failures: summary.failures })
    setPreview(null)
    setSelected(new Set())
    setPhase('done')
    setPhaseLabel('')
    refreshDrives()
  }, [preview, selected, phase, scanFailures, historyStore, recomputeStats, refreshDrives, t])

  const toggleItem = (key: string) => setSelected((current) => {
    const next = new Set(current)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })

  const toggleGroup = (group: PreviewGroup) => setSelected((current) =>
    toggleSelectionGroup(current, group.items.map((item) => `${group.type}:${item.id}`)))

  const isRunning = phase === 'scanning' || phase === 'cleaning'

  // ── Helpers ────────────────────────────────────────────────

  const cpuPct = perf?.cpuPercent ?? 0
  const ramPct = perf?.memPercent ?? 0
  const diskPct = drives.length > 0
    ? Math.round((drives.reduce((s, d) => s + d.usedSpace, 0) / drives.reduce((s, d) => s + d.totalSize, 0)) * 100)
    : 0

  function formatGmElapsed(ms: number): string {
    const s = Math.floor(ms / 1000)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = s % 60
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  }

  // ── Render ─────────────────────────────────────────────────

  return (
    <div className="animate-fade-in flex h-full flex-col overflow-y-auto">
      <PageHeader title={t('pageTitle')} description={t('pageDescription')} />

      <div className="flex-1 space-y-5 px-0 pb-8">
        <nav aria-label={t('commonTools')} className="glass-card flex flex-wrap items-center gap-2 rounded-2xl p-3">
          <span className="mr-2 text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>{t('commonTools')}</span>
          <button disabled={isRunning} onClick={() => navigate('/disk-cleanup')} className="rounded-lg px-3 py-2 text-xs disabled:opacity-40" style={{ background: 'var(--bg-hover)', color: 'var(--text-primary)' }}>{t('commonCleaner')}</button>
          <button disabled={isRunning} onClick={() => navigate('/duplicates')} className="rounded-lg px-3 py-2 text-xs disabled:opacity-40" style={{ background: 'var(--bg-hover)', color: 'var(--text-primary)' }}>{t('commonDuplicates')}</button>
          <button disabled={isRunning} onClick={() => navigate('/wechat-cleaner')} className="rounded-lg px-3 py-2 text-xs disabled:opacity-40" style={{ background: 'var(--bg-hover)', color: 'var(--text-primary)' }}>{t('commonWeChat')}</button>
        </nav>
        {/* ── System Gauges Row ────────────────────────── */}
        <div className="grid grid-cols-4 gap-3">
          <MiniGauge icon={Cpu} label={t('gaugeCpu')} percent={Math.round(cpuPct)} detail={`${Math.round(cpuPct)}%`} />
          <MiniGauge icon={MemoryStick} label={t('gaugeRam')} percent={Math.round(ramPct)} detail={perf ? `${formatBytes(perf.memUsedBytes)} / ${formatBytes(perf.memTotalBytes)}` : '—'} />
          <MiniGauge icon={HardDrive} label={t('gaugeDisk')} percent={diskPct} detail={`${diskPct}% ${t('gaugeDiskUsed')}`} />
          <MiniGauge icon={BarChart3} label={t('gaugeScans')} percent={Math.min(100, stats.totalScans * 10)} detail={`${stats.totalScans} ${t('gaugeScansRun')}`} />
        </div>

        {/* ── Hero Row: Health + Game Mode ─────────────── */}
        <div className="grid grid-cols-2 gap-4">
          {/* Health Score Card */}
          <div
            className="glass-card flex flex-col items-center justify-center rounded-2xl px-6 py-6"
          >
            <HealthScore score={healthScore} size="md" />
            <p className="mt-2 max-w-xs text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>{t('healthScoreExplanation')}</p>
            <div className="mt-4 flex items-center gap-2">
              {toolCoverage.map((tool) => {
                const Icon = tool.icon
                const route = toolRoutes[tool.key]
                return (
                  <div
                    key={tool.key}
                    className="relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition-colors hover:brightness-110"
                    style={{
                      background: tool.usedRecently ? tool.color + '18' : 'var(--bg-subtle)',
                      border: `1px solid ${tool.usedRecently ? tool.color + '30' : 'var(--border-subtle)'}`
                    }}
                    title={`${tool.label}: ${tool.usedRecently ? t('toolTipUsedRecently') : tool.usedEver ? t('toolTipNotUsedRecently') : t('toolTipNeverUsed')}`}
                    onClick={() => route && navigate(route)}
                  >
                    <Icon
                      className="h-3.5 w-3.5"
                      style={{ color: tool.usedRecently ? tool.color : 'var(--text-faint)' }}
                      strokeWidth={1.8}
                    />
                    {tool.usedRecently && (
                      <div
                        className="absolute -top-0.5 -right-0.5 flex h-3 w-3 items-center justify-center rounded-full"
                        style={{ background: '#22c55e' }}
                      >
                        <Check className="h-2 w-2 text-white" strokeWidth={3} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          {/* Game Mode Card */}
          {features.gameMode ? (
            <button
              onClick={() => navigate('/game-mode')}
              className={cn(
                'glass-card glass-card-hover group relative flex flex-col items-center justify-center rounded-2xl px-6 py-6 text-center transition-all',
              )}
              style={{
                background: gameModeActive
                  ? 'linear-gradient(180deg, rgba(6,182,212,0.08) 0%, rgba(139,92,246,0.04) 100%)'
                  : undefined,
                borderColor: gameModeActive ? 'rgba(6,182,212,0.2)' : undefined,
                animation: gameModeActive ? 'game-mode-pulse 2.5s ease-in-out infinite' : undefined,
              }}
            >
              <div
                className="flex h-14 w-14 items-center justify-center rounded-full transition-all"
                style={{
                  background: gameModeActive
                    ? 'linear-gradient(135deg, #06b6d4, #8b5cf6)'
                    : 'var(--bg-hover)',
                  border: `2px solid ${gameModeActive ? '#06b6d4' : 'var(--border-strong)'}`,
                }}
              >
                <Gamepad2
                  className="h-6 w-6"
                  style={{ color: gameModeActive ? '#fff' : 'var(--text-muted)' }}
                  strokeWidth={2}
                />
              </div>
              <span
                className="mt-3 text-xs font-bold tracking-[0.2em]"
                style={{ color: gameModeActive ? '#06b6d4' : 'var(--text-muted)' }}
              >
                {gameModeActive ? t('gameModeActive') : t('gameModeReady')}
              </span>
              {gameModeActive && gameModeActivatedAt && (
                <span className="mt-1 font-mono text-lg font-semibold tabular-nums" style={{ color: '#06b6d4' }}>
                  {formatGmElapsed(gmElapsed)}
                </span>
              )}
              {!gameModeActive && (
                <span className="mt-1 text-[11px] text-zinc-600 group-hover:text-zinc-400 transition-colors">
                  {t('gameModeClickToOpen')}
                </span>
              )}
            </button>
          ) : (
            /* Non-Windows: Status block instead of Game Mode */
            <div
              className="glass-card flex flex-col justify-center rounded-2xl px-5 py-4"
            >
              <h3 className="mb-3 text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                {t('statusHeading')}
              </h3>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>{t('statusLastScan')}</span>
                  <span className="text-[12px] font-medium text-zinc-300">
                    {stats.lastScanDate ? formatDate(stats.lastScanDate) : t('statusLastScanNever')}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>{t('statusTotalScans')}</span>
                  <span className="text-[12px] font-medium text-zinc-300">{formatNumber(stats.totalScans)}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ── Stats Row ───────────────────────────────── */}
        <div className="grid grid-cols-3 gap-4">
          <StatCard icon={HardDrive} label={t('statSpaceRecovered')} value={stats.totalSpaceSaved} displayValue={formatBytes(stats.totalSpaceSaved)} variant="accent" />
          <StatCard icon={FileStack} label={t('statFilesCleaned')} value={stats.totalFilesCleaned} variant="success" />
          <StatCard icon={BarChart3} label={t('statTotalScans')} value={stats.totalScans} />
        </div>

        {/* ── Action Buttons ──────────────────────────── */}
        <div className="grid grid-cols-2 gap-4">
          {/* Quick Clean */}
          <button
            onClick={() => void startPreview()}
            disabled={isRunning}
            className={cn(
              'glass-card glass-card-hover glow-amber group relative flex items-center gap-4 rounded-2xl p-5 text-left transition-all disabled:opacity-60',
            )}
          >
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
              style={{
                background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                boxShadow: '0 0 20px rgba(245,158,11,0.2)'
              }}
            >
              <Sparkles className="h-5 w-5" style={{ color: 'var(--text-on-accent)' }} strokeWidth={2.2} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-semibold text-zinc-200">{t('quickCleanTitle')}</p>
              <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                {t('reviewCleanDescription')}
              </p>
            </div>
          </button>

          {/* Full Clean */}
          <button
            onClick={() => navigate('/cleaner')}
            disabled={isRunning}
            className={cn(
              'glass-card glass-card-hover glow-blue group relative flex items-center gap-4 rounded-2xl p-5 text-left transition-all disabled:opacity-60',
            )}
          >
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
              style={{
                background: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)',
                boxShadow: '0 0 20px rgba(59,130,246,0.2)'
              }}
            >
              <Shield className="h-5 w-5 text-white" strokeWidth={2.2} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-semibold text-zinc-200">{t('advancedToolsTitle')}</p>
              <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                {t('advancedToolsDescription')}
              </p>
            </div>
          </button>
        </div>

        {/* ── Progress / result banner ─────────────────── */}
        {isRunning && (
          <div
            className="glass-card rounded-2xl px-5 py-4"
            style={{ borderColor: 'rgba(245,158,11,0.15)' }}
          >
            <div className="flex items-center gap-3">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" strokeWidth={2} />
              <span className="flex-1 text-[13px] text-zinc-400">{phaseLabel || t('progressWorking')}</span>
              {stepProgress.total > 0 && (
                <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                  {stepProgress.current}/{stepProgress.total}
                </span>
              )}
            </div>
            {stepProgress.total > 0 && (
              <div className="mt-2.5 h-[3px] overflow-hidden rounded-full" style={{ background: 'var(--bg-subtle-2)' }}>
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{ width: `${(stepProgress.current / stepProgress.total) * 100}%`, background: 'var(--accent)' }}
                />
              </div>
            )}
          </div>
        )}

        {preview && (
          <section className="glass-card rounded-2xl p-5" aria-label={t('previewTitle')}>
            <h3 className="text-sm font-semibold text-zinc-200">{t('previewTitle')}</h3>
            <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>{t('previewDescription')}</p>
            <p className="mt-2 text-xs text-amber-400">{t('previewSelected', { count: selected.size })}</p>
            {scanFailures.length > 0 && <div className="mt-2 text-xs text-amber-400">{t('scanIncomplete')}<ul>{scanFailures.slice(0, 20).map((error, i) => <li key={i}>{error}</li>)}</ul></div>}
            <div className="mt-3 max-h-96 space-y-2 overflow-y-auto">
              {preview.map((group) => (
                <PreviewGroupView key={group.key} group={group} selected={selected} toggleItem={toggleItem} toggleGroup={toggleGroup} disabled={isRunning} />
              ))}
              {preview.length === 0 && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('previewEmpty')}</p>}
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <button className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50" disabled={selected.size === 0 || isRunning} onClick={() => void handlePreviewClean()}>{t('previewClean')}</button>
              <button className="rounded-xl px-4 py-2 text-sm text-zinc-300" disabled={isRunning} onClick={() => setPreview(null)}>{t('previewCancel')}</button>
              {features.registry && <button className="rounded-xl px-4 py-2 text-sm text-zinc-300" disabled={isRunning} onClick={() => navigate('/registry')}>{t('toolLabelRegistry')}</button>}
              {features.drivers && <button className="rounded-xl px-4 py-2 text-sm text-zinc-300" disabled={isRunning} onClick={() => navigate('/drivers')}>{t('toolLabelDrivers')}</button>}
              <button className="rounded-xl px-4 py-2 text-sm text-zinc-300" disabled={isRunning} onClick={() => navigate('/malware')}>{t('previewThreats')}</button>
            </div>
          </section>
        )}

        {phase === 'done' && result && (
          <div className="glass-card rounded-2xl p-4">
            <p className="text-sm font-medium text-zinc-200">{result.failures.length ? t('resultCompletedWithErrors') : t('resultCleanupComplete')}</p>
            <p className="mt-1 text-xs text-zinc-300">{t('resultFilesCleaned', { count: formatNumber(result.filesCleaned) })} · {t('resultSkipped', { count: result.skipped })} · {t('resultErrors', { count: result.failures.length })}</p>
            <p className="mt-1 text-xs text-zinc-400">{t('resultProcessedSize', { size: formatBytes(result.spaceRecovered) })}</p>
            {result.recycled > 0 && <p className="mt-1 text-xs text-zinc-400">{t('resultRecycledSize', { size: formatBytes(result.recycled) })}</p>}
            {result.permanent > 0 && <p className="mt-1 text-xs text-zinc-400">{t('resultPermanentSize', { size: formatBytes(result.permanent) })}</p>}
            {result.unknownSize > 0 && <p className="mt-1 text-xs text-zinc-400">{t('resultOtherSize', { size: formatBytes(result.unknownSize) })}</p>}
            {result.failures.length > 0 && <ul className="mt-2 max-h-40 overflow-auto text-xs text-amber-400">{result.failures.map((failure, i) => <li key={i}>{failure}</li>)}</ul>}
          </div>
        )}

        {/* ── Storage Overview ─────────────────────────── */}
        <div
          className="glass-card rounded-2xl p-5"
        >
          <h3 className="mb-5 text-[12px] font-medium uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            {t('storageOverviewHeading')}
          </h3>
          <div className="space-y-5">
            {drives.length === 0 && (
              <p className="py-4 text-center text-[13px]" style={{ color: 'var(--text-muted)' }}>
                {t('storageOverviewEmpty')}
              </p>
            )}
            {drives.map((drive) => (
              <DriveBar key={drive.letter} drive={drive} platform={platform} />
            ))}
          </div>
        </div>
      </div>

    </div>
  )
}

function PreviewGroupView({ group, selected, toggleItem, toggleGroup, disabled }: {
  group: PreviewGroup
  selected: Set<string>
  toggleItem: (key: string) => void
  toggleGroup: (group: PreviewGroup) => void
  disabled: boolean
}) {
  const { t } = useTranslation('dashboard')
  const [shown, setShown] = useState(100)
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="rounded-xl border border-zinc-700 p-3">
      <div className="flex items-center gap-2">
        <input type="checkbox" disabled={disabled} aria-label={t('previewSelectGroup', { name: group.subcategory })}
          checked={group.items.every((item) => selected.has(`${group.type}:${item.id}`))} onChange={() => toggleGroup(group)} />
        <button className="flex-1 text-left text-xs text-zinc-200" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
          {group.subcategory} · {t('previewGroupCount', {selected: group.items.filter((item) => selected.has(`${group.type}:${item.id}`)).length, total: group.items.length})} · {formatBytes(group.items.reduce((sum, item) => sum + item.size, 0))}
        </button>
      </div>
      {expanded && <div className="mt-2 space-y-1">
        {group.items.slice(0, shown).map((item) => {
          const key = `${group.type}:${item.id}`
          return <label key={key} className="flex items-start gap-2 text-xs text-zinc-300">
            <input type="checkbox" disabled={disabled} checked={selected.has(key)} onChange={() => toggleItem(key)} />
            <span className="min-w-0 break-all">{item.path} · {formatBytes(item.size)}{item.cleanupReason && <span className="block text-zinc-500">{item.cleanupReason}</span>}</span>
          </label>
        })}
        {shown < group.items.length && <button className="text-xs text-amber-400" onClick={() => setShown(shown + 100)}>{t('previewMore')}</button>}
      </div>}
    </div>
  )
}

// ── Mini Gauge (inline, no separate file) ────────────────────

function MiniGauge({ icon: Icon, label, percent, detail }: {
  icon: typeof Cpu
  label: string
  percent: number
  detail: string
}) {
  const clamped = Math.max(0, Math.min(100, percent))
  const color = gaugeColor(clamped)
  const SIZE = 52
  const STROKE = 3.5
  const R = (SIZE - STROKE * 2) / 2
  const C = 2 * Math.PI * R
  const offset = C - (clamped / 100) * C
  const gradientId = `mini-gauge-${label.replace(/\s+/g, '-')}`

  return (
    <div
      className="glass-card glass-card-hover flex items-center gap-3.5 rounded-xl px-4 py-3.5"
    >
      <div className="relative inline-flex shrink-0 items-center justify-center">
        <svg width={SIZE} height={SIZE} className="-rotate-90">
          <defs>
            <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={color} stopOpacity="1" />
              <stop offset="100%" stopColor={color} stopOpacity="0.5" />
            </linearGradient>
          </defs>
          <circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" stroke="var(--gauge-track)" strokeWidth={STROKE} />
          <circle
            cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" stroke={`url(#${gradientId})`} strokeWidth={STROKE}
            strokeLinecap="round" strokeDasharray={C} strokeDashoffset={offset}
            style={{ transition: 'stroke-dashoffset 0.6s cubic-bezier(0.16,1,0.3,1)' }}
          />
        </svg>
        <Icon className="absolute h-4 w-4" style={{ color }} strokeWidth={1.8} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-zinc-200">{label}</p>
        <p className="truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>{detail}</p>
      </div>
    </div>
  )
}

// ── Cloud Status Card ────────────────────────────────────────

// ── Drive Bar ────────────────────────────────────────────────

function DriveBar({ drive, platform }: { drive: DriveInfo; platform: string }) {
  const usedPercent = (drive.usedSpace / drive.totalSize) * 100
  const barColor = usedPercent > 90 ? '#ef4444' : usedPercent > 75 ? '#f59e0b' : '#22c55e'

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <HardDrive className="h-4 w-4" style={{ color: 'var(--text-muted)' }} strokeWidth={1.6} />
          <span className="text-[13px] font-medium text-zinc-300">
            {platform === 'win32' ? `${drive.letter}: ${drive.label}` : `${drive.letter} ${drive.label}`}
          </span>
        </div>
        <span className="font-mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          {formatBytes(drive.usedSpace)} / {formatBytes(drive.totalSize)}
        </span>
      </div>
      <div className="h-[5px] overflow-hidden rounded-full" style={{ background: 'var(--bg-subtle-2)' }}>
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{
            width: `${usedPercent}%`,
            background: `linear-gradient(90deg, ${barColor}, ${barColor}cc)`,
            boxShadow: `0 0 8px ${barColor}30`
          }}
        />
      </div>
    </div>
  )
}
