"use client"

import { useMemo, useState, useRef, useEffect, useCallback } from "react"
import type { PointerEvent as ReactPointerEvent } from "react"
import type { Project, ProjectPmOption, Task, TaskStatus, TaskCategory } from "@/lib/data"
import { getDepartmentList } from "@/lib/data"
import { ProjectTypeBadge } from "@/components/status-badge"
import { EditTaskDialog } from "./edit-task-dialog"
import { EditProjectDialog } from "./edit-project-dialog"
import { AddTaskDialog } from "./add-task-dialog"
import { AddProjectDialog } from "./add-project-dialog"
import { Button } from "./ui/button"
import { Checkbox } from "./ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover"
import { Calendar } from "./ui/calendar"
import {
  Trash2,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  GripVertical,
  FileSpreadsheet,
  Eye,
  EyeOff,
  StickyNote,
  PanelRight,
  CalendarIcon,
  Plus,
  ArrowUp,
  ArrowDown,
  ChevronsUp,
  ChevronsDown,
  Copy,
} from "lucide-react"
import { cn } from "@/lib/utils"
import type { ProjectMove } from "@/lib/project-order"
import { useProjectDrag } from "@/hooks/use-project-drag"
import { calculateManDaysBetweenDates } from "@/lib/man-days"
import {
  buildGanttProjectSummaryRanges,
  buildGanttSummaryRanges,
  formatDateKey,
  getGanttSummaryDaySpan,
  getGanttTaskDaySpan,
  parseTaskDate,
  type GanttSummaryRange,
} from "@/lib/gantt-summary"
import { ko } from "date-fns/locale"
import {
  DEFAULT_DEPARTMENT_PERSON_SETTINGS,
  resolveDepartmentPersonGroup,
  subscribeDepartmentPersonSettings,
  type DepartmentPersonSettings,
  type GlobalSchedule,
} from "@/lib/firestore-service"
import { toast } from "sonner"

interface GanttViewProps {
  projects: Project[]
  globalSchedules?: GlobalSchedule[]
  changeHistoryEntries?: GanttChangeHistoryEntry[]
  seenChangeHistoryIds?: string[]
  changeHistoryIdPrefix?: string
  highlightedTaskId?: string | null
  currentUserEmail?: string
  onMarkChangeHistorySeen?: (ids: string[]) => void
  statusFilter: TaskStatus | "all"
  departmentFilter: string
  personFilter: string
  defaultTaskDepartment?: string
  defaultTaskPerson?: string
  pmOptions?: ProjectPmOption[]
  inactiveOwnerOptions?: string[]
  searchQuery: string
  hiddenProjectOptions?: Project[]
  selectedHiddenProjectIds?: string[]
  hiddenTaskRoots?: Task[]
  loadingHiddenTaskProjectIds?: string[]
  canEdit?: boolean
  canManageProjectVisibility?: boolean
  onSetProjectHidden?: (projectId: string, isHidden: boolean) => Promise<void> | void
  canCopyTasks?: boolean
  canDeleteTask?: (task: Task) => boolean
  onAddProject: (project: Project) => void
  onEditProject: (project: Project) => void
  onAddTask: (task: Task) => void
  onEditTask: (task: Task) => void
  onSetTaskTreeHidden?: (task: Task, isHidden: boolean) => Promise<void> | void
  onDeleteTask: (taskId: string, projectId: string) => void
  onDeleteTasks?: (tasks: Array<{ taskId: string; projectId: string }>) => Promise<void> | void
  onCopyTasks?: (taskIds: string[]) => Promise<void> | void
  onCopyProject?: (projectId: string) => Promise<void> | void
  onDeleteProject?: (projectId: string) => Promise<void> | void
  onMoveProject: (projectId: string, move: ProjectMove, visibleProjectIds?: string[]) => void
  isSavingProjectOrder?: boolean
  onMoveTask: (projectId: string, taskId: string, direction: "up" | "down") => void
  onMoveTaskToProjectTop?: (targetProjectId: string, draggedTaskId: string) => Promise<void> | void
  onSelectedHiddenProjectIdsChange?: (projectIds: string[]) => void
  onRequestHiddenTasks?: (projectId: string) => void
  onReorderTask: (
    projectId: string,
    draggedTaskId: string,
    targetTaskId: string,
    position: "before" | "after" | "child",
  ) => void
  persistedCollapsedProjectIds?: string[]
  persistedCollapsedTaskIds?: string[]
  persistedLeftPanelWidth?: number | null
  persistedDetailPanelWidth?: number | null
  persistedHiddenOwnerOptions?: string[]
  isCollapseStateReady?: boolean
  onPersistCollapseState?: (state: { collapsedProjectIds: string[]; collapsedTaskIds: string[] }) => void
  onPersistLeftPanelWidth?: (width: number) => void
  onPersistDetailPanelWidth?: (width: number) => void
  onPersistHiddenOwnerOptions?: (owners: string[]) => void
}

type GanttChangeHistoryEntry = {
  id: string
  entityType: string
  action: string
  actorEmail?: string
  entityId?: string
  projectId?: string
  before?: Record<string, unknown>
  after?: Record<string, unknown>
  createdAt?: Date
}

type FlattenedTask = Task & {
  depth: number
  hasChildren: boolean
}

type FilteredProject = Omit<Project, "tasks"> & {
  tasks: FlattenedTask[]
}

function ProjectDragHandle({ name, className, disabled, onStart, onMove }: {
  name: string
  className: string
  disabled: boolean
  onStart: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onMove: (move: "up" | "down") => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={onStart}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
        event.preventDefault()
        onMove(event.key === "ArrowUp" ? "up" : "down")
      }}
      aria-label={`${name} 프로젝트 순서 이동`}
      title="드래그하거나 위·아래 방향키로 프로젝트 순서 이동"
      className={cn("flex shrink-0 touch-none select-none items-center justify-center rounded cursor-grab active:cursor-grabbing disabled:cursor-default disabled:opacity-40", className)}
    >
      <GripVertical className="h-4 w-4" />
    </button>
  )
}

function ProjectDropLine({ position }: { position: "before" | "after" }) {
  return (
    <div className={cn("pointer-events-none absolute inset-x-0 z-[35] h-0.5 bg-sky-400", position === "before" ? "top-0" : "bottom-0")} />
  )
}

type ExportRow = {
  kind: "project" | "task"
  name: string
  type?: string
  category?: string
  department?: string
  person?: string
  status?: string
  startDate?: string
  endDate?: string
  manDays?: number
  days: boolean[]
}

type ExportProject = Pick<Project, "id" | "name" | "type"> & {
  tasks: FlattenedTask[]
}

const CELL_WIDTH = 28
const LEFT_PANEL_MIN_WIDTH = 380
const LEFT_PANEL_MAX_WIDTH = 820
const COMPACT_LEFT_PANEL_MIN_WIDTH = 240
const COMPACT_LEFT_PANEL_MAX_WIDTH = 360
const DETAIL_PANEL_MIN_WIDTH = 620
const DETAIL_PANEL_MAX_WIDTH = 900
const COMPACT_VIEWPORT_BREAKPOINT = 1024
const MOBILE_VIEWPORT_BREAKPOINT = 640
// Border-box heights used by both the desktop rows and scroll spacers.
const PROJECT_ROW_HEIGHT = 36
const TASK_ROW_HEIGHT = 36
const VIRTUAL_OVERSCAN_ROWS = 20
const PROJECT_HEADER_ROW_BG_CLASS = "bg-blue-600/50"
const PROJECT_NAME_BADGE_BG_CLASS = "bg-transparent text-white"
const SUMMARY_RANGE_CLASS = "border-x-2 border-[#475569] bg-[#CBD5E1] after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:border-b after:border-dashed after:border-[#475569]"
const IMPORTANT_SUMMARY_RANGE_CLASS = cn(SUMMARY_RANGE_CLASS, "border-red-800 bg-red-600 after:border-red-800")
const SUMMARY_DESKTOP_CLASS = "absolute top-1/2 flex h-4 -translate-y-1/2 items-center px-2 text-[9px] font-medium text-[#334155] select-none cursor-default"
const HISTORY_FIELD_LABELS: Record<string, string> = {
  task: "제목",
  status: "상태",
  startDate: "시작일",
  endDate: "종료일",
  manDays: "공수",
  memo: "메모",
  person: "담당자",
  category: "구분",
  department: "부서",
  pmEmail: "PM",
}
let textMeasureCanvas: HTMLCanvasElement | null = null
const textWidthCache = new Map<string, number>()
function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate()
}

function getDayOfWeek(year: number, month: number, day: number) {
  const days = ["일", "월", "화", "수", "목", "금", "토"]
  return days[new Date(year, month, day).getDay()]
}

function parseIsoDate(value: string): Date | undefined {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return undefined
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

function getSummaryLabel(name: string, range: GanttSummaryRange): string {
  return `${name} · 하위 업무 일정 (${formatDateKey(range.startDate)} ~ ${formatDateKey(range.endDate)})`
}

function parseListValue(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
}

function joinListValue(values: string[]): string {
  return Array.from(new Set(values.map((v) => v.trim()).filter(Boolean))).join(", ")
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function getMeasuredTextWidth(text: string, font: string) {
  if (typeof document === "undefined") {
    return text.length * 8
  }

  const cacheKey = `${font}__${text}`
  const cached = textWidthCache.get(cacheKey)
  if (cached !== undefined) return cached

  if (!textMeasureCanvas) textMeasureCanvas = document.createElement("canvas")
  const context = textMeasureCanvas.getContext("2d")
  if (!context) return text.length * 8
  context.font = font
  const width = context.measureText(text).width
  textWidthCache.set(cacheKey, width)
  return width
}

function isCompletedStatus(status: string): boolean {
  const normalized = status.trim().toLowerCase()
  return normalized === "완료" || normalized.includes("done")
}

function getStatusBarStyle(status: string): { barClass: string; textClass: string } {
  const normalized = status.trim().toLowerCase()

  if (isCompletedStatus(status)) {
    return { barClass: "bg-slate-700", textClass: "text-slate-100" }
  }
  if (normalized === "진행" || normalized.includes("progress")) {
    return { barClass: "bg-blue-500", textClass: "text-blue-50" }
  }
  if (normalized === "예정" || normalized.includes("wait")) {
    return { barClass: "bg-gray-400", textClass: "text-gray-50" }
  }
  if (normalized === "취소" || normalized.includes("cancel")) {
    return { barClass: "bg-yellow-100", textClass: "text-yellow-800" }
  }
  return { barClass: "bg-rose-100", textClass: "text-rose-700" }
}

function getTaskBarStyle(task: Pick<Task, "status" | "category">) {
  const highlightImportant = task.category === "중요" && !isCompletedStatus(task.status)
  return highlightImportant
    ? { barClass: "bg-red-600", textClass: "text-white", highlightImportant }
    : { ...getStatusBarStyle(task.status), highlightImportant }
}

function getDepthRowBgClass(depth: number): string {
  const depthClasses = [
    "bg-blue-100/50",
    "bg-white",
    "bg-white",
    "bg-white",
  ]
  const safeDepth = Number.isFinite(depth) ? Math.max(0, Math.floor(depth)) : 0
  const clampedDepth = Math.min(3, safeDepth)
  return depthClasses[clampedDepth]
}

function areSetsEqual(a: Set<string>, b: Set<string>) {
  if (a.size !== b.size) return false
  for (const value of a) {
    if (!b.has(value)) return false
  }
  return true
}

function clampLeftPanelWidth(width: number, isCompactViewport: boolean) {
  const minWidth = isCompactViewport ? COMPACT_LEFT_PANEL_MIN_WIDTH : LEFT_PANEL_MIN_WIDTH
  const maxWidth = isCompactViewport ? COMPACT_LEFT_PANEL_MAX_WIDTH : LEFT_PANEL_MAX_WIDTH
  return Math.min(maxWidth, Math.max(minWidth, Math.round(width)))
}

function clampDetailPanelWidth(width: number, isCompactViewport: boolean) {
  const minWidth = isCompactViewport ? 480 : DETAIL_PANEL_MIN_WIDTH
  const maxWidth = isCompactViewport ? 680 : DETAIL_PANEL_MAX_WIDTH
  return Math.min(maxWidth, Math.max(minWidth, Math.round(width)))
}

function formatTaskHoverDetails(task: Task): string {
  const lines = [
    task.task,
    `상태: ${task.status || "-"}`,
    `구분: ${task.category || "-"}`,
    `부서: ${task.department || "-"}`,
    `담당: ${task.person || "-"}`,
    `기간: ${task.startDate || "-"} ~ ${task.endDate || "-"}`,
    `공수: ${Number.isFinite(task.manDays) ? task.manDays : 0}`,
  ]
  return lines.join("\n")
}

function formatTaskDateRange(task: Pick<Task, "startDate" | "endDate">): string {
  const start = task.startDate?.trim()
  const end = task.endDate?.trim()
  if (start && end) return start === end ? start : `${start} ~ ${end}`
  return start || end || ""
}

function formatHistoryValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-"
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return JSON.stringify(value)
}

function getChangedHistoryFields(entry: GanttChangeHistoryEntry): string[] {
  if (!entry.before || !entry.after) return []
  const keys = new Set([...Object.keys(entry.before), ...Object.keys(entry.after)])
  return Array.from(keys).filter((key) => {
    const beforeValue = entry.before?.[key] ?? null
    const afterValue = entry.after?.[key] ?? null
    return JSON.stringify(beforeValue) !== JSON.stringify(afterValue)
  })
}

function formatTaskChangeHistory(entries: GanttChangeHistoryEntry[]): string {
  return entries
    .slice(0, 5)
    .map((entry) => {
      const actor = entry.actorEmail?.split("@")[0] || "알 수 없음"
      const time = entry.createdAt?.toLocaleString("ko-KR", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
      const fields = getChangedHistoryFields(entry)
      const details = fields
        .slice(0, 4)
        .map((field) => {
          const label = HISTORY_FIELD_LABELS[field] || field
          return `${label}: ${formatHistoryValue(entry.before?.[field])} -> ${formatHistoryValue(entry.after?.[field])}`
        })
        .join("\n  ")
      return [`${actor}${time ? ` · ${time}` : ""}`, details ? `  ${details}` : "  변경 필드 정보 없음"].join("\n")
    })
    .join("\n\n")
}

function flattenTasksForExport(tasks: Task[], depth = 0): FlattenedTask[] {
  return tasks.flatMap((task) => {
    const flattenedTask: FlattenedTask = {
      ...task,
      depth,
      hasChildren: (task.subTasks?.length || 0) > 0,
    }
    return [flattenedTask, ...flattenTasksForExport(task.subTasks || [], depth + 1)]
  })
}

function taskTreeContainsId(task: Task, targetTaskId: string): boolean {
  if (task.id === targetTaskId) return true
  return (task.subTasks || []).some((child) => taskTreeContainsId(child, targetTaskId))
}

function collectTaskSubtree(task: Task): Task[] {
  return [task, ...(task.subTasks || []).flatMap((child) => collectTaskSubtree(child))]
}

function projectContainsTaskId(project: Project, targetTaskId: string): boolean {
  return project.tasks.some((task) => taskTreeContainsId(task, targetTaskId))
}

function scrollTaskRowIntoView(taskId: string) {
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      document.getElementById(`task-row-${taskId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      })
    })
  })
}

export function GanttView({
  projects,
  globalSchedules = [],
  changeHistoryEntries = [],
  seenChangeHistoryIds = [],
  changeHistoryIdPrefix = "",
  highlightedTaskId = null,
  currentUserEmail = "",
  onMarkChangeHistorySeen,
  statusFilter,
  departmentFilter,
  personFilter,
  defaultTaskDepartment = "전략",
  defaultTaskPerson = "",
  pmOptions = [],
  inactiveOwnerOptions = [],
  searchQuery,
  hiddenProjectOptions = [],
  selectedHiddenProjectIds = [],
  hiddenTaskRoots = [],
  loadingHiddenTaskProjectIds = [],
  canEdit = true,
  canManageProjectVisibility = false,
  onSetProjectHidden,
  canCopyTasks = canEdit,
  canDeleteTask,
  onAddProject,
  onEditProject,
  onAddTask,
  onEditTask,
  onSetTaskTreeHidden,
  onDeleteTask,
  onDeleteTasks,
  onCopyTasks,
  onCopyProject,
  onDeleteProject,
  onMoveProject,
  isSavingProjectOrder = false,
  onMoveTask,
  onMoveTaskToProjectTop,
  onSelectedHiddenProjectIdsChange,
  onRequestHiddenTasks,
  onReorderTask,
  persistedCollapsedProjectIds = [],
  persistedCollapsedTaskIds = [],
  persistedLeftPanelWidth = null,
  persistedDetailPanelWidth = null,
  persistedHiddenOwnerOptions = [],
  isCollapseStateReady = false,
  onPersistCollapseState,
  onPersistLeftPanelWidth,
  onPersistDetailPanelWidth,
  onPersistHiddenOwnerOptions,
}: GanttViewProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const timelineScrollRef = useRef<HTMLDivElement>(null)
  const stickyHeaderRef = useRef<HTMLDivElement>(null)
  const scrollRafRef = useRef<number | null>(null)
  const pendingScrollTopRef = useRef(0)
  const lastScrolledHighlightRef = useRef<string | null>(null)
  const touchStartXRef = useRef<number | null>(null)
  const touchStartYRef = useRef<number | null>(null)
  const touchStartTimelineScrollLeftRef = useRef(0)
  const isHorizontalTouchScrollRef = useRef(false)
  const [displayMonthDate, setDisplayMonthDate] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })
  const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false)
  const [isExportPickerOpen, setIsExportPickerOpen] = useState(false)
  const [exportScope, setExportScope] = useState<"all" | "single">("all")
  const [exportProjectId, setExportProjectId] = useState("")

  const [dragInfo, setDragInfo] = useState<{
    taskId: string
    type: "move" | "resize-left" | "resize-right"
    initialX: number
    initialLeft: number
    initialWidth: number
  } | null>(null)

  const [collapsedProjectIds, setCollapsedProjectIds] = useState<Set<string>>(new Set())
  const [collapsedTaskIds, setCollapsedTaskIds] = useState<Set<string>>(new Set())
  const [hiddenTaskIds, setHiddenTaskIds] = useState<Set<string>>(new Set())
  const [hiddenProjectIds, setHiddenProjectIds] = useState<Set<string>>(new Set())
  const [showHiddenProjects, setShowHiddenProjects] = useState(false)
  const [expandedHiddenProjectIds, setExpandedHiddenProjectIds] = useState<Set<string>>(new Set())
  const [expandedHiddenParentIds, setExpandedHiddenParentIds] = useState<Set<string>>(new Set())
  const [collapsedHiddenParentIds, setCollapsedHiddenParentIds] = useState<Set<string>>(new Set())
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(700)
  const [isDetailColumnsOpen, setIsDetailColumnsOpen] = useState(false)
  const canDeleteTaskItem = useCallback((task: Task) => canEdit || canDeleteTask?.(task) === true, [canEdit, canDeleteTask])
  const canSelectTasks = canEdit || (canCopyTasks && Boolean(onCopyTasks))
  const [recentlyAddedTaskId, setRecentlyAddedTaskId] = useState<string | null>(null)
  const [timelineScrollLeft, setTimelineScrollLeft] = useState(0)
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null)
  const [dragOverInfo, setDragOverInfo] = useState<{ taskId: string; position: "before" | "after" | "child" } | null>(
    null,
  )
  const [dragOverProjectHeaderId, setDragOverProjectHeaderId] = useState<string | null>(null)
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set())
  const [removedOwnerOptions, setRemovedOwnerOptions] = useState<Set<string>>(new Set())
  const [departmentPersonSettings, setDepartmentPersonSettings] = useState<DepartmentPersonSettings>(
    DEFAULT_DEPARTMENT_PERSON_SETTINGS,
  )
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth,
  )
  const [layoutFrozenViewportWidth, setLayoutFrozenViewportWidth] = useState<number | null>(null)
  const [customLeftPanelWidth, setCustomLeftPanelWidth] = useState<number | null>(null)
  const [customDetailPanelWidth, setCustomDetailPanelWidth] = useState<number | null>(null)
  const [activeEditDialogTaskId, setActiveEditDialogTaskId] = useState<string | null>(null)
  const [stickyBodyTop, setStickyBodyTop] = useState(70)
  const leftPanelResizeCleanupRef = useRef<(() => void) | null>(null)
  const detailPanelResizeCleanupRef = useRef<(() => void) | null>(null)
  const lastCollapseStateSignatureRef = useRef("")
  const pendingPersistCollapseStateSignatureRef = useRef<string | null>(null)
  const hasHydratedCollapseStateRef = useRef(false)
  const effectiveViewportWidth = layoutFrozenViewportWidth ?? viewportWidth
  const isCompactViewport = effectiveViewportWidth < COMPACT_VIEWPORT_BREAKPOINT
  const isMobileViewport = effectiveViewportWidth < MOBILE_VIEWPORT_BREAKPOINT

  useEffect(() => {
    const unsubscribe = subscribeDepartmentPersonSettings(setDepartmentPersonSettings)
    return () => unsubscribe()
  }, [])

  useEffect(() => {
    if (typeof persistedLeftPanelWidth !== "number" || !Number.isFinite(persistedLeftPanelWidth)) {
      setCustomLeftPanelWidth(null)
      return
    }

    setCustomLeftPanelWidth(clampLeftPanelWidth(persistedLeftPanelWidth, isCompactViewport))
  }, [persistedLeftPanelWidth, isCompactViewport])

  useEffect(() => {
    if (typeof persistedDetailPanelWidth !== "number" || !Number.isFinite(persistedDetailPanelWidth)) {
      setCustomDetailPanelWidth(null)
      return
    }

    setCustomDetailPanelWidth(clampDetailPanelWidth(persistedDetailPanelWidth, isCompactViewport))
  }, [persistedDetailPanelWidth, isCompactViewport])

  const handleEditDialogOpenChange = useCallback(
    (taskId: string, open: boolean) => {
      setActiveEditDialogTaskId((prev) => {
        if (open) return taskId
        return prev === taskId ? null : prev
      })
      if (open) {
        setLayoutFrozenViewportWidth((prev) => prev ?? viewportWidth)
      }
    },
    [viewportWidth],
  )

  useEffect(() => {
    if (activeEditDialogTaskId !== null) return
    setLayoutFrozenViewportWidth(null)
  }, [activeEditDialogTaskId])

  const allProjectIds = useMemo(() => projects.map((project) => project.id), [projects])
  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects])
  const selectedHiddenProjectIdSet = useMemo(
    () => new Set(selectedHiddenProjectIds),
    [selectedHiddenProjectIds],
  )
  const hasHiddenProjectSelector = Boolean(onSelectedHiddenProjectIdsChange)
  const hiddenProjectCount = useMemo(
    () => Array.from(hiddenProjectIds).filter((id) => projectById.has(id)).length,
    [hiddenProjectIds, projectById],
  )
  const hiddenProjectOptionCount = hiddenProjectOptions.length
  const selectedHiddenProjectCount = selectedHiddenProjectIds.length
  const allCollapsibleTaskIds = useMemo(() => {
    const ids: string[] = []
    const walk = (tasks: Task[]) => {
      tasks.forEach((task) => {
        if ((task.subTasks?.length || 0) > 0) ids.push(task.id)
        walk(task.subTasks || [])
      })
    }
    projects.forEach((project) => walk(project.tasks))
    return ids
  }, [projects])

  useEffect(() => {
    if (isCollapseStateReady) return
    hasHydratedCollapseStateRef.current = false
    pendingPersistCollapseStateSignatureRef.current = null
    lastCollapseStateSignatureRef.current = ""
  }, [isCollapseStateReady])

  useEffect(() => {
    if (!isCollapseStateReady) return

    const nextProjectIds = Array.from(new Set(persistedCollapsedProjectIds.map((id) => id.trim()).filter(Boolean))).sort()
    const nextTaskIds = Array.from(new Set(persistedCollapsedTaskIds.map((id) => id.trim()).filter(Boolean))).sort()
    const signature = `${nextProjectIds.join(",")}|${nextTaskIds.join(",")}`

    const pendingSignature = pendingPersistCollapseStateSignatureRef.current
    if (pendingSignature && signature !== pendingSignature) return
    if (pendingSignature === signature) {
      pendingPersistCollapseStateSignatureRef.current = null
    }

    if (!hasHydratedCollapseStateRef.current) {
      hasHydratedCollapseStateRef.current = true
    } else if (!pendingSignature && signature !== lastCollapseStateSignatureRef.current) {
      return
    }

    lastCollapseStateSignatureRef.current = signature

    const nextProjectSet = new Set(nextProjectIds)
    const nextTaskSet = new Set(nextTaskIds)

    setCollapsedProjectIds((prev) => (areSetsEqual(prev, nextProjectSet) ? prev : nextProjectSet))
    setCollapsedTaskIds((prev) => (areSetsEqual(prev, nextTaskSet) ? prev : nextTaskSet))
  }, [
    isCollapseStateReady,
    persistedCollapsedProjectIds,
    persistedCollapsedTaskIds,
  ])

  useEffect(() => {
    const normalized = Array.from(
      new Set(
        persistedHiddenOwnerOptions
          .map((owner) => owner.trim())
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b, "ko"))
    const nextSet = new Set(normalized)
    setRemovedOwnerOptions((prev) => (areSetsEqual(prev, nextSet) ? prev : nextSet))
  }, [persistedHiddenOwnerOptions])

  useEffect(() => {
    if (!isCollapseStateReady || !onPersistCollapseState) return

    const normalizedProjectIds = Array.from(new Set(Array.from(collapsedProjectIds).map((id) => id.trim()).filter(Boolean))).sort()
    const normalizedTaskIds = Array.from(new Set(Array.from(collapsedTaskIds).map((id) => id.trim()).filter(Boolean))).sort()
    const signature = `${normalizedProjectIds.join(",")}|${normalizedTaskIds.join(",")}`

    if (lastCollapseStateSignatureRef.current === signature) return
    lastCollapseStateSignatureRef.current = signature
    pendingPersistCollapseStateSignatureRef.current = signature
    onPersistCollapseState({
      collapsedProjectIds: normalizedProjectIds,
      collapsedTaskIds: normalizedTaskIds,
    })
  }, [
    collapsedProjectIds,
    collapsedTaskIds,
    isCollapseStateReady,
    onPersistCollapseState,
  ])

  const departmentOptions = useMemo(() => {
    const base = getDepartmentList()
    const extra = new Set<string>()
    projects.forEach((p) => {
      const walk = (tasks: Task[]) => {
        tasks.forEach((t) => {
          parseListValue(t.department || "").forEach((department) => extra.add(department))
          walk(t.subTasks || [])
        })
      }
      walk(p.tasks)
    })
    return Array.from(new Set([...base, ...Array.from(extra)])).filter(Boolean)
  }, [projects])

  const ownerOptions = useMemo(() => {
    const owners = new Set<string>()
    projects.forEach((p) => {
      const walk = (tasks: Task[]) => {
        tasks.forEach((t) => {
          t.person
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
            .forEach((o) => owners.add(o))
          walk(t.subTasks || [])
        })
      }
      walk(p.tasks)
    })
    return Array.from(owners).sort((a, b) => a.localeCompare(b))
  }, [projects])

  const visibleOwnerOptions = useMemo(
    () => ownerOptions.filter((owner) => !removedOwnerOptions.has(owner)),
    [ownerOptions, removedOwnerOptions],
  )
  const hiddenRootProjectIdSet = useMemo(
    () => new Set(hiddenTaskRoots.map((task) => task.projectId)),
    [hiddenTaskRoots],
  )
  const hiddenRootParentIdSet = useMemo(
    () => new Set(hiddenTaskRoots.map((task) => task.parentId).filter((id): id is string => Boolean(id))),
    [hiddenTaskRoots],
  )
  const loadingHiddenTaskProjectIdSet = useMemo(
    () => new Set(loadingHiddenTaskProjectIds),
    [loadingHiddenTaskProjectIds],
  )

  const officialOwnerOptions = useMemo(
    () =>
      Array.from(
        new Set(
          Object.values(departmentPersonSettings)
            .flat()
            .map((owner) => owner.trim())
            .filter(Boolean),
        ),
      ),
    [departmentPersonSettings],
  )

  const officialOwnerSet = useMemo(
    () => new Set(officialOwnerOptions.map(normalizeOwnerName).filter(Boolean)),
    [officialOwnerOptions],
  )

  const legacyOwnerOptions = useMemo(
    () => visibleOwnerOptions.filter((owner) => !officialOwnerSet.has(normalizeOwnerName(owner))),
    [officialOwnerSet, visibleOwnerOptions],
  )

  const getOwnerOptionsForTask = useCallback(
    (task: Task) => {
      const departments = parseListValue(task.department || "")
      const targetDepartments = departments.length > 0 ? departments : [defaultTaskDepartment]
      const departmentGroups = Array.from(
        new Set(targetDepartments.map((department) => resolveDepartmentPersonGroup(department))),
      )
      const departmentOwners = departmentGroups.flatMap((group) => departmentPersonSettings[group] || [])

      return Array.from(
        new Set(
          [...departmentOwners, ...legacyOwnerOptions, ...parseOwners(task.person || "")]
            .map((owner) => owner.trim())
            .filter(Boolean),
        ),
      )
    },
    [defaultTaskDepartment, departmentPersonSettings, legacyOwnerOptions],
  )

  const handleDeleteOwnerOption = (owner: string) => {
    if (officialOwnerSet.has(normalizeOwnerName(owner))) return
    if (removedOwnerOptions.has(owner)) return

    const next = new Set(removedOwnerOptions)
    next.add(owner)
    setRemovedOwnerOptions(next)

    const normalized = Array.from(next).sort((a, b) => a.localeCompare(b, "ko"))
    onPersistHiddenOwnerOptions?.(normalized)
  }

  const toggleProjectCollapse = (projectId: string) => {
    setCollapsedProjectIds((prev) => {
      const next = new Set(prev)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }

  const toggleTaskCollapse = (taskId: string) => {
    setCollapsedTaskIds((prev) => {
      const next = new Set(prev)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }

  const toggleHiddenChildren = (task: Task) => {
    const taskId = task.id
    const isCollapsed = collapsedHiddenParentIds.has(taskId)
    const isExpanded = !isCollapsed && expandedHiddenParentIds.has(taskId)

    if (isExpanded) {
      setExpandedHiddenParentIds((prev) => {
        const next = new Set(prev)
        next.delete(taskId)
        return next
      })
      setCollapsedHiddenParentIds((prev) => new Set(prev).add(taskId))
      return
    }

    setCollapsedHiddenParentIds((prev) => {
      const next = new Set(prev)
      next.delete(taskId)
      return next
    })
    setExpandedHiddenParentIds((prev) => new Set(prev).add(taskId))
    onRequestHiddenTasks?.(task.projectId)
  }

  const toggleTaskHidden = (task: Task) => {
    const affectedTasks = collectTaskSubtree(task)
    const affectedTaskIds = affectedTasks.map((affectedTask) => affectedTask.id)
    const willHide = !hiddenTaskIds.has(task.id)

    setHiddenTaskIds((prev) => {
      const next = new Set(prev)
      affectedTaskIds.forEach((taskId) => {
        if (willHide) next.add(taskId)
        else next.delete(taskId)
      })
      return next
    })

    if (onSetTaskTreeHidden) {
      void onSetTaskTreeHidden(task, willHide)
    } else {
      affectedTasks.forEach((affectedTask) =>
        updateTaskInline(affectedTask, {
          isHidden: willHide,
          isHiddenRoot: willHide && affectedTask.id === task.id,
        }),
      )
    }

    if (!willHide) {
      setExpandedHiddenParentIds((prev) => {
        const next = new Set(prev)
        affectedTaskIds.forEach((taskId) => next.delete(taskId))
        return next
      })
      setCollapsedHiddenParentIds((prev) => {
        const next = new Set(prev)
        affectedTaskIds.forEach((taskId) => next.delete(taskId))
        return next
      })
      return
    }

    if (!task.parentId) {
      setExpandedHiddenProjectIds((prev) => {
        const next = new Set(prev)
        next.delete(task.projectId)
        return next
      })
    }

    const ancestorIds: string[] = []
    let cursor = task.parentId
    while (cursor) {
      ancestorIds.push(cursor)
      cursor = taskById.get(cursor)?.parentId
    }

    if (ancestorIds.length > 0) {
      setExpandedHiddenParentIds((prev) => {
        const next = new Set(prev)
        ancestorIds.forEach((id) => next.delete(id))
        return next
      })
      setCollapsedHiddenParentIds((prev) => {
        const next = new Set(prev)
        ancestorIds.forEach((id) => next.add(id))
        return next
      })
    }
  }

  useEffect(() => {
    const nextHidden = new Set<string>()
    const walk = (tasks: Task[]) => {
      tasks.forEach((task) => {
        if (task.isHidden) nextHidden.add(task.id)
        walk(task.subTasks || [])
      })
    }
    projects.forEach((project) => walk(project.tasks))

    setHiddenTaskIds((prev) => {
      if (prev.size === nextHidden.size) {
        let unchanged = true
        prev.forEach((id) => {
          if (!nextHidden.has(id)) unchanged = false
        })
        if (unchanged) return prev
      }
      return nextHidden
    })
  }, [projects])

  const toggleProjectHidden = (projectId: string) => {
    if (!expandedHiddenProjectIds.has(projectId)) onRequestHiddenTasks?.(projectId)
    setExpandedHiddenProjectIds((prev) => {
      const next = new Set(prev)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }

  const toggleSelectedHiddenProject = (projectId: string) => {
    if (!onSelectedHiddenProjectIdsChange) return
    const next = selectedHiddenProjectIdSet.has(projectId)
      ? selectedHiddenProjectIds.filter((id) => id !== projectId)
      : [...selectedHiddenProjectIds, projectId]
    onSelectedHiddenProjectIdsChange(next)
  }

  const clearSelectedHiddenProjects = () => {
    onSelectedHiddenProjectIdsChange?.([])
  }

  const toggleProjectVisibility = (projectId: string) => {
    if (!canManageProjectVisibility || !onSetProjectHidden) return
    if (!projectById.has(projectId)) return
    void onSetProjectHidden(projectId, !hiddenProjectIds.has(projectId))
  }

  useEffect(() => {
    const nextHidden = new Set(projects.filter((project) => project.isHidden).map((project) => project.id))
    setHiddenProjectIds((prev) => {
      if (prev.size === nextHidden.size) {
        let unchanged = true
        prev.forEach((id) => {
          if (!nextHidden.has(id)) unchanged = false
        })
        if (unchanged) return prev
      }
      return nextHidden
    })
  }, [projects])

  const hasHiddenChildren = (task: Task): boolean =>
    hiddenRootParentIdSet.has(task.id) ||
    (task.subTasks || []).some((child) => hiddenTaskIds.has(child.id) || hasHiddenChildren(child))

  const hasHiddenInProjectById = (projectId: string): boolean => {
    const source = projectById.get(projectId)
    if (!source) return hiddenRootProjectIdSet.has(projectId)
    if (hiddenRootProjectIdSet.has(projectId)) return true
    if (hiddenProjectIds.has(projectId)) return source.tasks.length > 0
    return source.tasks.some((task) => hiddenTaskIds.has(task.id) || hasHiddenChildren(task))
  }

  const updateTaskInline = (task: Task, updates: Partial<Task>) => {
    onEditTask({ ...task, ...updates })
  }

  const buildTaskWithAutoManDays = (task: Task, updates: Partial<Task>): Task => {
    const nextTask: Task = { ...task, ...updates }
    const parsedStart = parseTaskDate(nextTask.startDate)
    const parsedEnd = parseTaskDate(nextTask.endDate)

    if (parsedStart && parsedEnd) {
      nextTask.startDate = formatDateKey(parsedStart)
      nextTask.endDate = formatDateKey(parsedEnd)
      nextTask.manDays = calculateManDaysBetweenDates(parsedStart, parsedEnd, false)
    }

    return nextTask
  }

  const handleAddProjectLevelTask = (newTask: Task) => {
    const normalizedTask: Task = {
      ...newTask,
      parentId: undefined,
      isSubTask: false,
    }

    setCollapsedProjectIds((prev) => {
      if (!prev.has(normalizedTask.projectId)) return prev
      const next = new Set(prev)
      next.delete(normalizedTask.projectId)
      return next
    })

    setRecentlyAddedTaskId(normalizedTask.id)
    onAddTask(normalizedTask)
  }

  const handleAddNestedSubTask = (newTask: Task) => {
    if (!newTask.parentId) return

    const normalizedTask: Task = {
      ...newTask,
      isSubTask: true,
    }

    setCollapsedProjectIds((prev) => {
      if (!prev.has(normalizedTask.projectId)) return prev
      const next = new Set(prev)
      next.delete(normalizedTask.projectId)
      return next
    })

    setCollapsedTaskIds((prev) => {
      if (!prev.has(normalizedTask.parentId!)) return prev
      const next = new Set(prev)
      next.delete(normalizedTask.parentId!)
      return next
    })

    setRecentlyAddedTaskId(normalizedTask.id)
    onAddTask(normalizedTask)
  }

  useEffect(() => {
    if (!recentlyAddedTaskId) return
    const target = document.getElementById(`task-row-${recentlyAddedTaskId}`)
    if (!target) return

    target.scrollIntoView({ behavior: "smooth", block: "center" })
    setRecentlyAddedTaskId(null)
  }, [projects, recentlyAddedTaskId])

  const summaryYear = new Date().getFullYear()
  const summaryRanges = useMemo(
    () => buildGanttSummaryRanges(projects.flatMap((project) => project.tasks), summaryYear, hiddenTaskIds),
    [projects, summaryYear, hiddenTaskIds],
  )
  const projectSummaryRanges = useMemo(
    () => buildGanttProjectSummaryRanges(projects, summaryYear, hiddenTaskIds),
    [projects, summaryYear, hiddenTaskIds],
  )

  const filteredProjects = useMemo<FilteredProject[]>(() => {
    const lowerQuery = searchQuery.trim().toLowerCase()

    const sourceProjects = projects.filter((project) => {
      const isHiddenProject = hiddenProjectIds.has(project.id)
      if (!isHiddenProject) return true
      if (hasHiddenProjectSelector) return selectedHiddenProjectIdSet.has(project.id)
      return showHiddenProjects || Boolean(highlightedTaskId && projectContainsTaskId(project, highlightedTaskId))
    })

    return sourceProjects
      .map((project) => {
        const projectMatchesSearch = lowerQuery.length > 0 && project.name.toLowerCase().includes(lowerQuery)

        const collectVisibleRows = (tasks: Task[], depth = 0, showHiddenInLevel = false): FlattenedTask[] => {
          return tasks.reduce((acc, task) => {
            const hasChildren = (task.subTasks?.length || 0) > 0 || hiddenRootParentIdSet.has(task.id)
            const isHidden = hiddenTaskIds.has(task.id)
            const containsHighlightedTask = highlightedTaskId ? taskTreeContainsId(task, highlightedTaskId) : false
            if (isHidden && !showHiddenInLevel && !containsHighlightedTask) {
              return acc
            }

            const parentCollapsed = collapsedHiddenParentIds.has(task.id)
            const nextShowHidden = showHiddenInLevel || (parentCollapsed ? false : expandedHiddenParentIds.has(task.id))
            const childRows = collectVisibleRows(
              task.subTasks || [],
              depth + 1,
              nextShowHidden,
            )
            const hasHiddenDescendant = hasHiddenChildren(task)

            const matchesStatus =
              statusFilter === "all" ? true : task.status === statusFilter
            const matchesDepartment = departmentFilter === "all" || task.department.includes(departmentFilter)
            const matchesPerson = personFilter === "all" || task.person.includes(personFilter)
            const matchesSearch =
              lowerQuery.length === 0 || task.task.toLowerCase().includes(lowerQuery) || projectMatchesSearch

            const matchesCurrentTask =
              (matchesStatus && matchesDepartment && matchesPerson && matchesSearch) || task.id === highlightedTaskId

            if (!matchesCurrentTask && childRows.length === 0 && !hasHiddenDescendant) {
              return acc
            }

            acc.push({ ...task, depth, hasChildren })

            if (hasChildren && !collapsedTaskIds.has(task.id)) {
              acc.push(...childRows)
            }

            return acc
          }, [] as FlattenedTask[])
        }

        const forceShowHiddenProjectTasks =
          hasHiddenProjectSelector && selectedHiddenProjectIdSet.has(project.id)
        const showHiddenProjectTasks = expandedHiddenProjectIds.has(project.id) || forceShowHiddenProjectTasks

        return {
          ...project,
          tasks:
            hiddenProjectIds.has(project.id) && !showHiddenProjectTasks
              ? []
              : collectVisibleRows(project.tasks, 0, showHiddenProjectTasks),
        }
      })
      .filter((project) => {
        if (lowerQuery.length > 0) {
          return project.tasks.length > 0 || project.name.toLowerCase().includes(lowerQuery)
        }
        if (statusFilter !== "all" || departmentFilter !== "all" || personFilter !== "all") {
          return project.tasks.length > 0
        }
        return true
      })
  }, [projects, statusFilter, departmentFilter, personFilter, searchQuery, collapsedTaskIds, hiddenTaskIds, hiddenProjectIds, showHiddenProjects, expandedHiddenParentIds, expandedHiddenProjectIds, collapsedHiddenParentIds, highlightedTaskId, hasHiddenProjectSelector, selectedHiddenProjectIdSet, hiddenRootParentIdSet])

  const filteredProjectIds = useMemo(() => filteredProjects.map((project) => project.id), [filteredProjects])
  const moveProject = (projectId: string, move: ProjectMove) => onMoveProject(projectId, move, filteredProjectIds)
  const projectDrag = useProjectDrag(moveProject, isSavingProjectOrder || filteredProjectIds.length < 2)

  const visibleTaskMap = useMemo(() => {
    const map = new Map<string, FlattenedTask>()
    filteredProjects.forEach((project) => {
      project.tasks.forEach((task) => {
        map.set(task.id, task)
      })
    })
    return map
  }, [filteredProjects])

  const clearDragState = () => {
    setDraggedTaskId(null)
    setDragOverInfo(null)
    setDragOverProjectHeaderId(null)
  }

  const canDropOnTask = (targetTask: FlattenedTask): boolean => {
    if (!draggedTaskId || draggedTaskId === targetTask.id) return false
    const draggedTask = visibleTaskMap.get(draggedTaskId)
    if (!draggedTask) return false
    return true
  }

  const canDropOnProjectHeader = (projectId: string): boolean => {
    if (!draggedTaskId) return false
    const draggedTask = visibleTaskMap.get(draggedTaskId)
    if (!draggedTask) return false
    return Boolean(projectId)
  }

  const months = useMemo(() => {
    const baseYear = displayMonthDate.getFullYear()
    const baseMonth = displayMonthDate.getMonth()

    return Array.from({ length: 7 }, (_, i) => {
      const offset = i - 3
      const d = new Date(baseYear, baseMonth + offset, 1)
      return {
        year: d.getFullYear(),
        month: d.getMonth(),
        label: `${d.getFullYear()}년 ${d.getMonth() + 1}월`,
      }
    })
  }, [displayMonthDate])

  const displayMonthLabel = `${displayMonthDate.getFullYear()}년 ${displayMonthDate.getMonth() + 1}월`

  const handleDisplayMonthMove = (offset: number) => {
    setDisplayMonthDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + offset, 1))
  }


  const { defaultLeftPanelWidth, defaultDetailPanelWidth, detailGridTemplate } = useMemo(() => {
    const font = typeof document !== "undefined" ? getComputedStyle(document.body).font : "12px sans-serif"
    const leftTexts = [
      "Project & Task Details",
      ...projects.map((project) => project.name),
      ...projects.flatMap((project) => {
        const flattenTaskNames = (tasks: Task[]): string[] =>
          tasks.flatMap((task) => [task.task, ...flattenTaskNames(task.subTasks || [])])
        return flattenTaskNames(project.tasks)
      }),
    ]
    const maxLeftTextWidth = Math.max(...leftTexts.map((text) => getMeasuredTextWidth(text, font)), 200)
    const leftPanelMinWidth = isCompactViewport ? 240 : LEFT_PANEL_MIN_WIDTH
    const leftPanelMaxWidth = isCompactViewport ? 360 : LEFT_PANEL_MAX_WIDTH
    const computedLeftPanelWidth = Math.min(
      leftPanelMaxWidth,
      Math.max(leftPanelMinWidth, Math.ceil(maxLeftTextWidth + (isCompactViewport ? 150 : 240))),
    )

    const maxCategoryTextWidth = Math.max(
      getMeasuredTextWidth("Category", font),
      ...projects
        .flatMap((project) => {
          const flattenCategories = (tasks: Task[]): string[] =>
            tasks.flatMap((task) => [task.category || "", ...flattenCategories(task.subTasks || [])])
          return flattenCategories(project.tasks)
        })
        .map((text) => getMeasuredTextWidth(text, font)),
    )

    const maxDepartmentTextWidth = Math.max(
      getMeasuredTextWidth("Department", font),
      ...departmentOptions.map((text) => getMeasuredTextWidth(text, font)),
      ...projects.flatMap((project) => {
        const flattenDepartments = (tasks: Task[]): string[] =>
          tasks.flatMap((task) => [task.department || "", ...flattenDepartments(task.subTasks || [])])
        return flattenDepartments(project.tasks)
      }).map((text) => getMeasuredTextWidth(text, font)),
    )

    const maxOwnerTextWidth = Math.max(
      getMeasuredTextWidth("Owner", font),
      ...visibleOwnerOptions.map((text) => getMeasuredTextWidth(text, font)),
      ...projects.flatMap((project) => {
        const flattenOwners = (tasks: Task[]): string[] =>
          tasks.flatMap((task) => [task.person || "", ...flattenOwners(task.subTasks || [])])
        return flattenOwners(project.tasks)
      }).map((text) => getMeasuredTextWidth(text, font)),
    )

    const categoryColumnWidth = Math.max(64, Math.min(isCompactViewport ? 78 : 88, Math.ceil(maxCategoryTextWidth + 18)))
    const departmentColumnWidth = Math.max(88, Math.min(isCompactViewport ? 150 : 180, Math.ceil(maxDepartmentTextWidth + 18)))
    const ownerColumnWidth = Math.max(100, Math.min(isCompactViewport ? 150 : 180, Math.ceil(maxOwnerTextWidth + 8)))
    const startColumnWidth = Math.max(88, Math.ceil(getMeasuredTextWidth("12월 30일", font) + 34))
    const endColumnWidth = Math.max(88, Math.ceil(getMeasuredTextWidth("12월 30일", font) + 34))
    const manDayColumnWidth = Math.max(38, Math.ceil(getMeasuredTextWidth("99.5", font) + 24))

    const detailPanelMinWidth = isCompactViewport ? 480 : DETAIL_PANEL_MIN_WIDTH
    const detailPanelMaxWidth = isCompactViewport ? 680 : DETAIL_PANEL_MAX_WIDTH
    const computedDetailPanelWidth = Math.min(
      detailPanelMaxWidth,
      Math.max(
        detailPanelMinWidth,
        categoryColumnWidth +
          departmentColumnWidth +
          ownerColumnWidth +
          startColumnWidth +
          endColumnWidth +
          manDayColumnWidth +
          40,
      ),
    )

    return {
      defaultLeftPanelWidth: computedLeftPanelWidth,
      defaultDetailPanelWidth: computedDetailPanelWidth,
      detailGridTemplate: `${categoryColumnWidth}px ${departmentColumnWidth}px ${ownerColumnWidth}px ${startColumnWidth}px ${endColumnWidth}px ${manDayColumnWidth}px`,
    }
  }, [projects, departmentOptions, visibleOwnerOptions, isCompactViewport])

  const leftPanelWidth = clampLeftPanelWidth(customLeftPanelWidth ?? defaultLeftPanelWidth, isCompactViewport)
  const detailPanelWidth = clampDetailPanelWidth(customDetailPanelWidth ?? defaultDetailPanelWidth, isCompactViewport)

  const handleLeftPanelResizeStart = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      event.preventDefault()
      event.stopPropagation()

      leftPanelResizeCleanupRef.current?.()

      const startX = event.clientX
      const startWidth = leftPanelWidth
      let latestWidth = startWidth

      const handlePointerMove = (moveEvent: PointerEvent) => {
        latestWidth = clampLeftPanelWidth(startWidth + moveEvent.clientX - startX, isCompactViewport)
        setCustomLeftPanelWidth(latestWidth)
      }

      const cleanup = () => {
        window.removeEventListener("pointermove", handlePointerMove)
        window.removeEventListener("pointerup", handlePointerUp)
        window.removeEventListener("pointercancel", handlePointerUp)
        document.body.style.cursor = ""
        document.body.style.userSelect = ""
        leftPanelResizeCleanupRef.current = null
      }

      const handlePointerUp = () => {
        cleanup()
        onPersistLeftPanelWidth?.(latestWidth)
      }

      document.body.style.cursor = "col-resize"
      document.body.style.userSelect = "none"
      window.addEventListener("pointermove", handlePointerMove)
      window.addEventListener("pointerup", handlePointerUp)
      window.addEventListener("pointercancel", handlePointerUp)
      leftPanelResizeCleanupRef.current = cleanup
    },
    [isCompactViewport, leftPanelWidth, onPersistLeftPanelWidth],
  )

  const handleDetailPanelResizeStart = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      event.preventDefault()
      event.stopPropagation()

      detailPanelResizeCleanupRef.current?.()

      const startX = event.clientX
      const startWidth = detailPanelWidth
      let latestWidth = startWidth

      const handlePointerMove = (moveEvent: PointerEvent) => {
        latestWidth = clampDetailPanelWidth(startWidth + moveEvent.clientX - startX, isCompactViewport)
        setCustomDetailPanelWidth(latestWidth)
      }

      const cleanup = () => {
        window.removeEventListener("pointermove", handlePointerMove)
        window.removeEventListener("pointerup", handlePointerUp)
        window.removeEventListener("pointercancel", handlePointerUp)
        document.body.style.cursor = ""
        document.body.style.userSelect = ""
        detailPanelResizeCleanupRef.current = null
      }

      const handlePointerUp = () => {
        cleanup()
        onPersistDetailPanelWidth?.(latestWidth)
      }

      document.body.style.cursor = "col-resize"
      document.body.style.userSelect = "none"
      window.addEventListener("pointermove", handlePointerMove)
      window.addEventListener("pointerup", handlePointerUp)
      window.addEventListener("pointercancel", handlePointerUp)
      detailPanelResizeCleanupRef.current = cleanup
    },
    [detailPanelWidth, isCompactViewport, onPersistDetailPanelWidth],
  )

  useEffect(() => {
    return () => {
      leftPanelResizeCleanupRef.current?.()
      detailPanelResizeCleanupRef.current?.()
    }
  }, [])

  const allDays = useMemo(() => {
    const today = new Date()
    const days: Array<{
      year: number
      month: number
      day: number
      dateKey: string
      label: string
      dow: string
      isWeekend: boolean
      isToday: boolean
    }> = []

    for (const m of months) {
      const daysInMonth = getDaysInMonth(m.year, m.month)
      for (let d = 1; d <= daysInMonth; d++) {
        const dow = getDayOfWeek(m.year, m.month, d)
        days.push({
          year: m.year,
          month: m.month,
          day: d,
          dateKey: formatDateKey(new Date(m.year, m.month, d)),
          label: `${d}`,
          dow,
          isWeekend: dow === "토" || dow === "일",
          isToday:
            today.getFullYear() === m.year && today.getMonth() === m.month && today.getDate() === d,
        })
      }
    }
    return days
  }, [months])

  const globalSchedulesByDay = useMemo(() => {
    const map = new Map<string, GlobalSchedule[]>()
    globalSchedules.forEach((schedule) => {
      const start = parseIsoDate(schedule.startDate)
      const end = parseIsoDate(schedule.endDate)
      if (!start || !end) return
      const from = start <= end ? start : end
      const to = start <= end ? end : start
      const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate())
      let guard = 0
      while (cursor <= to && guard < 730) {
        const key = formatDateKey(cursor)
        const list = map.get(key)
        if (list) list.push(schedule)
        else map.set(key, [schedule])
        cursor.setDate(cursor.getDate() + 1)
        guard += 1
      }
    })
    return map
  }, [globalSchedules])

  const dayIndexByDate = useMemo(
    () => new Map(allDays.map((day, index) => [day.dateKey, index])),
    [allDays],
  )

  const exportTitle = useMemo(() => {
    if (months.length === 0) return "사업일정표"
    return `사업일정표_${months[0].label}_${months[months.length - 1].label}`
  }, [months])

  const exportProjects = useMemo<ExportProject[]>(
    () =>
      projects.map((project) => ({
        id: project.id,
        name: project.name,
        type: project.type,
        tasks: flattenTasksForExport(project.tasks),
      })),
    [projects],
  )

  const exportProjectOptions = useMemo(
    () => exportProjects.map((project) => ({ id: project.id, name: project.name })),
    [exportProjects],
  )

  const selectedExportProjects = useMemo(() => {
    if (exportScope === "single") {
      return exportProjects.filter((project) => project.id === exportProjectId)
    }
    return exportProjects
  }, [exportProjectId, exportProjects, exportScope])

  const selectedExportRows = useMemo<ExportRow[]>(() => {
    return selectedExportProjects.flatMap((project) => {
      const projectRow: ExportRow = {
        kind: "project",
        name: project.name,
        type: project.type,
        days: new Array(allDays.length).fill(false),
      }

      const taskRows = project.tasks.map((task) => {
        const span = getGanttTaskDaySpan(task, dayIndexByDate)
        const days = allDays.map(
          (_, index) => Boolean(span && index >= span.startIndex && index <= span.endIndex),
        )

        return {
          kind: "task" as const,
          name: `${" ".repeat(task.depth * 2)}${task.task}`,
          category: task.category,
          department: task.department,
          person: task.person,
          status: task.status,
          startDate: task.startDate,
          endDate: task.endDate,
          manDays: task.manDays,
          days,
        }
      })

      return [projectRow, ...taskRows]
    })
  }, [allDays, dayIndexByDate, selectedExportProjects])

  const selectedExportTitle = useMemo(() => {
    if (exportScope === "single") {
      const selectedProject = exportProjectOptions.find((project) => project.id === exportProjectId)
      if (selectedProject) return `${exportTitle}_${selectedProject.name}`
    }
    return exportTitle
  }, [exportProjectId, exportProjectOptions, exportScope, exportTitle])

  const canExportExcel = exportScope === "all" || (exportScope === "single" && !!exportProjectId)

  const buildExportHtml = (title: string, rows: ExportRow[]) => {
    const monthHeader = months
      .map(
        (month) =>
          `<th colspan="${getDaysInMonth(month.year, month.month)}" style="background:#e2e8f0;border:1px solid #cbd5e1;padding:6px 4px;font-size:12px;">${escapeHtml(month.label)}</th>`,
      )
      .join("")

    const dayHeader = allDays
      .map((day) => {
        const bg = day.isToday ? "#a7f3d0" : day.isWeekend ? "#f8fafc" : "#ffffff"
        const color = day.isToday ? "#065f46" : "#334155"
        return `<th style="background:${bg};color:${color};border:1px solid #cbd5e1;padding:4px 2px;font-size:10px;min-width:24px;">${day.label}<br/>${day.dow}</th>`
      })
      .join("")

    const bodyRows = rows
      .map((row) => {
        const labelBg = row.kind === "project" ? "#dbeafe" : "#ffffff"
        const weight = row.kind === "project" ? "700" : "400"
        const cells = row.days
          .map((active) => {
            const bg = active ? "#2563eb" : "#ffffff"
            return `<td style="border:1px solid #cbd5e1;background:${bg};color:#ffffff;text-align:center;font-size:10px;padding:0;">${active ? "■" : ""}</td>`
          })
          .join("")

        return `
          <tr>
            <td style="border:1px solid #cbd5e1;background:${labelBg};padding:6px 8px;font-weight:${weight};white-space:pre-wrap;">${escapeHtml(row.name)}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(row.type || "")}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(row.category || "")}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(row.department || "")}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(row.person || "")}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(row.status || "")}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(row.startDate || "")}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(row.endDate || "")}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:right;">${row.manDays ?? ""}</td>
            ${cells}
          </tr>
        `
      })
      .join("")

    return `
      <!DOCTYPE html>
      <html lang="ko">
        <head>
          <meta charset="utf-8" />
          <title>${escapeHtml(title)}</title>
        </head>
        <body style="font-family: Arial, sans-serif; margin: 24px;">
          <h1 style="margin:0 0 8px; font-size: 22px;">${escapeHtml(title)}</h1>
          <p style="margin:0 0 16px; color:#475569; font-size:12px;">생성일시: ${escapeHtml(new Date().toLocaleString("ko-KR"))}</p>
          <table style="border-collapse:collapse; width:max-content; min-width:100%;">
            <thead>
              <tr>
                <th rowspan="2" style="border:1px solid #cbd5e1;background:#e2e8f0;padding:6px 8px;">프로젝트/업무</th>
                <th rowspan="2" style="border:1px solid #cbd5e1;background:#e2e8f0;padding:6px 8px;">유형</th>
                <th rowspan="2" style="border:1px solid #cbd5e1;background:#e2e8f0;padding:6px 8px;">구분</th>
                <th rowspan="2" style="border:1px solid #cbd5e1;background:#e2e8f0;padding:6px 8px;">부서</th>
                <th rowspan="2" style="border:1px solid #cbd5e1;background:#e2e8f0;padding:6px 8px;">담당자</th>
                <th rowspan="2" style="border:1px solid #cbd5e1;background:#e2e8f0;padding:6px 8px;">상태</th>
                <th rowspan="2" style="border:1px solid #cbd5e1;background:#e2e8f0;padding:6px 8px;">시작일</th>
                <th rowspan="2" style="border:1px solid #cbd5e1;background:#e2e8f0;padding:6px 8px;">종료일</th>
                <th rowspan="2" style="border:1px solid #cbd5e1;background:#e2e8f0;padding:6px 8px;">공수</th>
                ${monthHeader}
              </tr>
              <tr>${dayHeader}</tr>
            </thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </body>
      </html>
    `
  }

  const handleExportExcel = () => {
    if (!canExportExcel) return

    const html = buildExportHtml(selectedExportTitle, selectedExportRows)
    const blob = new Blob(["\ufeff", html], { type: "application/vnd.ms-excel;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `${selectedExportTitle}.xls`
    link.click()
    URL.revokeObjectURL(url)
    setIsExportPickerOpen(false)
  }

  const taskById = useMemo(() => {
    const map = new Map<string, Task>()
    const walk = (tasks: Task[]) => {
      tasks.forEach((task) => {
        map.set(task.id, task)
        if (task.subTasks?.length) walk(task.subTasks)
      })
    }
    projects.forEach((project) => walk(project.tasks))
    return map
  }, [projects])

  useEffect(() => {
    if (!highlightedTaskId) return
    const task = taskById.get(highlightedTaskId)
    if (!task) return

    setCollapsedProjectIds((prev) => {
      if (!prev.has(task.projectId)) return prev
      const next = new Set(prev)
      next.delete(task.projectId)
      return next
    })

    setCollapsedTaskIds((prev) => {
      let changed = false
      const next = new Set(prev)
      let parentId = task.parentId
      while (parentId) {
        if (next.delete(parentId)) changed = true
        parentId = taskById.get(parentId)?.parentId
      }
      return changed ? next : prev
    })
  }, [highlightedTaskId, taskById])

  useEffect(() => {
    if (!highlightedTaskId) {
      lastScrolledHighlightRef.current = null
      return
    }
    if (lastScrolledHighlightRef.current === highlightedTaskId) return
    const container = scrollContainerRef.current
    const header = stickyHeaderRef.current
    if (!container || !header) return

    let cursorY = 0
    for (const project of filteredProjects) {
      if (!collapsedProjectIds.has(project.id)) {
        const taskIndex = project.tasks.findIndex((task) => task.id === highlightedTaskId)
        if (taskIndex >= 0) {
          const headerHeight = header.offsetHeight + PROJECT_ROW_HEIGHT
          const rowCenter = cursorY + headerHeight + (taskIndex + 0.5) * TASK_ROW_HEIGHT
          const viewportCenter = (headerHeight + container.clientHeight) / 2
          lastScrolledHighlightRef.current = highlightedTaskId
          container.scrollTo({ top: Math.max(0, rowCenter - viewportCenter), behavior: "smooth" })
          return
        }
        cursorY += project.tasks.length * TASK_ROW_HEIGHT
      }
      cursorY += PROJECT_ROW_HEIGHT
    }
  }, [collapsedProjectIds, filteredProjects, highlightedTaskId, isMobileViewport])

  const taskChangeHistoryById = useMemo(() => {
    const currentEmail = currentUserEmail.trim().toLowerCase()
    const seenIds = new Set(seenChangeHistoryIds)
    const map = new Map<string, GanttChangeHistoryEntry[]>()
    changeHistoryEntries.forEach((entry) => {
      if (entry.entityType !== "task" || entry.action !== "update" || !entry.entityId) return
      if (seenIds.has(`${changeHistoryIdPrefix}${entry.id}`)) return
      if (currentEmail && (entry.actorEmail || "").trim().toLowerCase() === currentEmail) return
      if (getChangedHistoryFields(entry).length === 0) return
      const list = map.get(entry.entityId) || []
      list.push(entry)
      map.set(entry.entityId, list)
    })
    map.forEach((entries) => {
      entries.sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0))
    })
    return map
  }, [changeHistoryEntries, changeHistoryIdPrefix, currentUserEmail, seenChangeHistoryIds])

  const renderTaskChangeBadge = (taskId: string) => {
    const entries = taskChangeHistoryById.get(taskId) || []
    if (entries.length === 0) return null
    return (
      <span
        role="button"
        tabIndex={0}
        className="ml-px inline-flex h-1.5 w-1.5 shrink-0 -translate-y-px cursor-pointer self-center rounded-full bg-red-500"
        title={formatTaskChangeHistory(entries)}
        aria-label={`수정 이력 ${entries.length}건`}
        onClick={(event) => {
          event.stopPropagation()
          onMarkChangeHistorySeen?.(entries.map((entry) => `${changeHistoryIdPrefix}${entry.id}`))
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return
          event.preventDefault()
          onMarkChangeHistorySeen?.(entries.map((entry) => `${changeHistoryIdPrefix}${entry.id}`))
        }}
      />
    )
  }
  const selectedTaskCount = useMemo(
    () => Array.from(selectedTaskIds).filter((id) => taskById.has(id)).length,
    [selectedTaskIds, taskById],
  )

  useEffect(() => {
    setSelectedTaskIds((prev) => {
      const next = new Set(Array.from(prev).filter((id) => taskById.has(id)))
      return areSetsEqual(prev, next) ? prev : next
    })
  }, [taskById])

  const collectTaskAndDescendantIds = (rootTaskId: string): string[] => {
    const rootTask = taskById.get(rootTaskId)
    if (!rootTask) return []

    const collectedIds: string[] = []
    const stack: Task[] = [rootTask]

    while (stack.length > 0) {
      const current = stack.pop()
      if (!current) continue
      collectedIds.push(current.id)
      const children = current.subTasks || []
      for (let i = children.length - 1; i >= 0; i -= 1) {
        stack.push(children[i])
      }
    }

    return collectedIds
  }

  const toggleTaskSelection = (taskId: string, checked: boolean) => {
    setSelectedTaskIds((prev) => {
      const next = new Set(prev)
      const affectedIds = collectTaskAndDescendantIds(taskId)
      if (checked) {
        affectedIds.forEach((id) => next.add(id))
      } else {
        affectedIds.forEach((id) => next.delete(id))
      }
      return next
    })
  }

  const clearSelectedTasks = () => {
    setSelectedTaskIds(new Set())
  }

  const getSelectedRootTaskIds = (): string[] => {
    const selectedSet = new Set(Array.from(selectedTaskIds).filter((id) => taskById.has(id)))
    return Array.from(selectedSet).filter((id) => {
      let parentId = taskById.get(id)?.parentId
      while (parentId) {
        if (selectedSet.has(parentId)) return false
        parentId = taskById.get(parentId)?.parentId
      }
      return true
    })
  }

  const handleBulkMoveSelectedTasks = async (direction: "up" | "down") => {
    const rootIds = getSelectedRootTaskIds()
    if (rootIds.length === 0) return

    const sortedRootIds = rootIds.sort((a, b) => {
      const aTask = taskById.get(a)
      const bTask = taskById.get(b)
      if (!aTask || !bTask) return 0

      const byProject = aTask.projectId.localeCompare(bTask.projectId)
      if (byProject !== 0) return byProject

      const aParent = aTask.parentId || ""
      const bParent = bTask.parentId || ""
      const byParent = aParent.localeCompare(bParent)
      if (byParent !== 0) return byParent

      const orderA = Number(aTask.displayOrder ?? Number.MAX_SAFE_INTEGER)
      const orderB = Number(bTask.displayOrder ?? Number.MAX_SAFE_INTEGER)
      if (orderA !== orderB) return orderA - orderB

      return aTask.id.localeCompare(bTask.id)
    })

    const processIds = direction === "up" ? sortedRootIds : [...sortedRootIds].reverse()
    for (const taskId of processIds) {
      const task = taskById.get(taskId)
      if (!task) continue
      await Promise.resolve(onMoveTask(task.projectId, taskId, direction))
    }
  }

  const handleBulkDeleteSelectedTasks = async () => {
    const targets = Array.from(selectedTaskIds)
      .map((taskId) => taskById.get(taskId))
      .filter((task): task is Task => Boolean(task))
      .map((task) => ({ taskId: task.id, projectId: task.projectId }))

    if (targets.length === 0) return
    if (!confirm(`선택한 ${targets.length}개 업무를 삭제하시겠습니까?`)) return

    if (onDeleteTasks) {
      await onDeleteTasks(targets)
    } else {
      targets.forEach((target) => onDeleteTask(target.taskId, target.projectId))
    }

    clearSelectedTasks()
  }

  const handleBulkCopySelectedTasks = async () => {
    const taskIds = Array.from(selectedTaskIds).filter((taskId) => taskById.has(taskId))
    if (taskIds.length === 0 || !onCopyTasks) return
    await onCopyTasks(taskIds)
  }

  const timelineWidth = allDays.length * CELL_WIDTH
  const showDetailColumns = !isCompactViewport && isDetailColumnsOpen
  const isAllExpanded = collapsedProjectIds.size === 0 && collapsedTaskIds.size === 0

  const syncTimelineScrollLeft = useCallback((nextScrollLeft: number) => {
    const timelineScroller = timelineScrollRef.current
    if (!timelineScroller) {
      setTimelineScrollLeft((prev) => (prev === nextScrollLeft ? prev : nextScrollLeft))
      return
    }

    const maxScrollLeft = Math.max(0, timelineWidth - timelineScroller.clientWidth)
    const clamped = Math.max(0, Math.min(nextScrollLeft, maxScrollLeft))

    if (timelineScroller.scrollLeft !== clamped) {
      timelineScroller.scrollLeft = clamped
    }
    setTimelineScrollLeft((prev) => (prev === clamped ? prev : clamped))
  }, [timelineWidth])

  const handleTouchScrollStart = (event: React.TouchEvent<HTMLDivElement>) => {
    if (projectDrag.sourceId || event.touches.length !== 1) return
    const touch = event.touches[0]
    touchStartXRef.current = touch.clientX
    touchStartYRef.current = touch.clientY
    touchStartTimelineScrollLeftRef.current = timelineScrollRef.current?.scrollLeft ?? timelineScrollLeft
    isHorizontalTouchScrollRef.current = false
  }

  const handleTouchScrollMove = (event: React.TouchEvent<HTMLDivElement>) => {
    if (projectDrag.sourceId || event.touches.length !== 1) return
    if (touchStartXRef.current === null || touchStartYRef.current === null) return

    const touch = event.touches[0]
    const deltaX = touch.clientX - touchStartXRef.current
    const deltaY = touch.clientY - touchStartYRef.current

    if (!isHorizontalTouchScrollRef.current) {
      const horizontalThreshold = 8
      if (Math.abs(deltaX) < horizontalThreshold) return
      if (Math.abs(deltaX) <= Math.abs(deltaY)) return
      isHorizontalTouchScrollRef.current = true
    }

    syncTimelineScrollLeft(touchStartTimelineScrollLeftRef.current - deltaX)
  }

  const handleTouchScrollEnd = () => {
    touchStartXRef.current = null
    touchStartYRef.current = null
    isHorizontalTouchScrollRef.current = false
  }

  const toggleAllRows = () => {
    if (isAllExpanded) {
      setCollapsedProjectIds(new Set(allProjectIds))
      setCollapsedTaskIds(new Set(allCollapsibleTaskIds))
      return
    }

    setCollapsedProjectIds(new Set())
    setCollapsedTaskIds(new Set())
  }

  useEffect(() => {
    const timelineScroller = timelineScrollRef.current
    if (!timelineScroller) return

    const daysBeforeCurrentMonth = months
      .slice(0, 3)
      .reduce((sum, m) => sum + getDaysInMonth(m.year, m.month), 0)

    const currentMonthStartX = daysBeforeCurrentMonth * CELL_WIDTH
    const targetScrollLeft = Math.max(0, currentMonthStartX - CELL_WIDTH * 2)

    requestAnimationFrame(() => {
      syncTimelineScrollLeft(targetScrollLeft)
    })
  }, [months, syncTimelineScrollLeft])

  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return

    const flushScrollState = () => {
      scrollRafRef.current = null
      setScrollTop((prev) => (prev === pendingScrollTopRef.current ? prev : pendingScrollTopRef.current))
    }

    const onScroll = () => {
      pendingScrollTopRef.current = container.scrollTop
      if (scrollRafRef.current !== null) return
      scrollRafRef.current = window.requestAnimationFrame(flushScrollState)
    }

    const updateViewportHeight = () => {
      setViewportHeight((prev) => (prev === container.clientHeight ? prev : container.clientHeight))
    }
    const updateViewportWidth = () => {
      const nextWidth = window.innerWidth
      setViewportWidth((prev) => (prev === nextWidth ? prev : nextWidth))
    }

    pendingScrollTopRef.current = container.scrollTop
    setScrollTop(container.scrollTop)
    updateViewportHeight()
    updateViewportWidth()

    container.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", updateViewportHeight)
    window.addEventListener("resize", updateViewportWidth)
    return () => {
      container.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", updateViewportHeight)
      window.removeEventListener("resize", updateViewportWidth)
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current)
        scrollRafRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (!isCompactViewport) return
    setIsDetailColumnsOpen(false)
  }, [isCompactViewport])

  useEffect(() => {
    const stickyHeader = stickyHeaderRef.current
    if (!stickyHeader) return

    const updateStickyBodyTop = () => {
      const nextTop = stickyHeader.offsetHeight || 70
      setStickyBodyTop((prev) => (prev === nextTop ? prev : nextTop))
    }

    updateStickyBodyTop()

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateStickyBodyTop)
      return () => window.removeEventListener("resize", updateStickyBodyTop)
    }

    const observer = new ResizeObserver(updateStickyBodyTop)
    observer.observe(stickyHeader)
    return () => observer.disconnect()
  }, [showDetailColumns, isCompactViewport])

  const virtualizedBody = useMemo(() => {
    const overscanPx = VIRTUAL_OVERSCAN_ROWS * TASK_ROW_HEIGHT
    const bodyScrollTop = Math.max(0, scrollTop - stickyBodyTop)
    const windowTop = Math.max(0, bodyScrollTop - overscanPx)
    const windowBottom = bodyScrollTop + viewportHeight + overscanPx

    type Item = {
      project: FilteredProject
      isProjectCollapsed: boolean
      topTaskSpacer: number
      bottomTaskSpacer: number
      startTaskIndex: number
      endTaskIndex: number
      startY: number
      endY: number
    }

    const items: Item[] = []
    let cursorY = 0

    for (const project of filteredProjects) {
      const isProjectCollapsed = collapsedProjectIds.has(project.id)
      const taskCount = isProjectCollapsed ? 0 : project.tasks.length
      const projectStartY = cursorY
      const projectEndY = projectStartY + PROJECT_ROW_HEIGHT + taskCount * TASK_ROW_HEIGHT
      cursorY = projectEndY

      if (projectEndY < windowTop || projectStartY > windowBottom) continue

      let startTaskIndex = 0
      let endTaskIndex = taskCount
      let topTaskSpacer = 0
      let bottomTaskSpacer = 0

      if (!isProjectCollapsed && taskCount > 0) {
        const tasksStartY = projectStartY + PROJECT_ROW_HEIGHT
        const rawStart = Math.floor((windowTop - tasksStartY) / TASK_ROW_HEIGHT)
        const rawEnd = Math.ceil((windowBottom - tasksStartY) / TASK_ROW_HEIGHT)
        startTaskIndex = Math.max(0, Math.min(taskCount, rawStart))
        endTaskIndex = Math.max(startTaskIndex, Math.min(taskCount, rawEnd))
        topTaskSpacer = startTaskIndex * TASK_ROW_HEIGHT
        bottomTaskSpacer = (taskCount - endTaskIndex) * TASK_ROW_HEIGHT
      }

      items.push({
        project,
        isProjectCollapsed,
        topTaskSpacer,
        bottomTaskSpacer,
        startTaskIndex,
        endTaskIndex,
        startY: projectStartY,
        endY: projectEndY,
      })
    }

    const totalHeight = cursorY
    const topSpacer = items.length > 0 ? items[0].startY : totalHeight
    const bottomSpacer = items.length > 0 ? Math.max(0, totalHeight - items[items.length - 1].endY) : 0

    return { items, topSpacer, bottomSpacer }
  }, [filteredProjects, collapsedProjectIds, scrollTop, stickyBodyTop, viewportHeight])

  const getBarPosition = (task: Task) => {
    const span = getGanttTaskDaySpan(task, dayIndexByDate)
    if (!span) return null
    return {
      left: span.startIndex * CELL_WIDTH,
      width: (span.endIndex - span.startIndex + 1) * CELL_WIDTH,
    }
  }

  const handleMouseDown = (
    e: React.MouseEvent,
    task: Task,
    type: "move" | "resize-left" | "resize-right",
  ) => {
    e.preventDefault()
    e.stopPropagation()

    const pos = getBarPosition(task)
    if (!pos) return

    setDragInfo({
      taskId: task.id,
      type,
      initialX: e.clientX,
      initialLeft: pos.left,
      initialWidth: pos.width,
    })
  }

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!dragInfo) return

      const barElement = document.getElementById(`bar-${dragInfo.taskId}`)
      if (!barElement) return

      const deltaX = e.clientX - dragInfo.initialX

      if (dragInfo.type === "move") {
        barElement.style.left = `${dragInfo.initialLeft + deltaX}px`
      } else if (dragInfo.type === "resize-left") {
        const newLeft = dragInfo.initialLeft + deltaX
        const newWidth = dragInfo.initialWidth - deltaX

        if (newWidth >= CELL_WIDTH) {
          barElement.style.left = `${newLeft}px`
          barElement.style.width = `${newWidth}px`
        }
      } else if (dragInfo.type === "resize-right") {
        const newWidth = dragInfo.initialWidth + deltaX

        if (newWidth >= CELL_WIDTH) {
          barElement.style.width = `${newWidth}px`
        }
      }
    }

    const handleMouseUp = (e: MouseEvent) => {
      if (!dragInfo) return

      const deltaX = e.clientX - dragInfo.initialX
      const daysDelta = Math.round(deltaX / CELL_WIDTH)

      const task = taskById.get(dragInfo.taskId)

      if (task && daysDelta !== 0) {
        const span = getGanttTaskDaySpan(task, dayIndexByDate)
        if (span) {
          const { startIndex: startIdx, endIndex: endIdx } = span

          let nextStart = startIdx
          let nextEnd = endIdx

          if (dragInfo.type === "move") {
            nextStart = Math.max(0, Math.min(startIdx + daysDelta, allDays.length - 1))
            nextEnd = Math.max(nextStart, Math.min(endIdx + daysDelta, allDays.length - 1))
          } else if (dragInfo.type === "resize-left") {
            nextStart = Math.max(0, Math.min(startIdx + daysDelta, endIdx))
          } else if (dragInfo.type === "resize-right") {
            nextEnd = Math.max(startIdx, Math.min(endIdx + daysDelta, allDays.length - 1))
          }

          onEditTask(
            buildTaskWithAutoManDays(task, {
              startDate: allDays[nextStart].dateKey,
              endDate: allDays[nextEnd].dateKey,
            }),
          )
        }
      }

      setDragInfo(null)
    }

    if (dragInfo) {
      window.addEventListener("mousemove", handleMouseMove)
      window.addEventListener("mouseup", handleMouseUp)
    }

    return () => {
      window.removeEventListener("mousemove", handleMouseMove)
      window.removeEventListener("mouseup", handleMouseUp)
    }
  }, [dragInfo, allDays, dayIndexByDate, onEditTask, taskById])

  if (isMobileViewport) {
    return (
      <MobileGanttView
        filteredProjects={filteredProjects}
        projectDrag={projectDrag}
        onMoveProject={moveProject}
        summaryRanges={summaryRanges}
        projectSummaryRanges={projectSummaryRanges}
        allDays={allDays}
        changeHistoryEntries={changeHistoryEntries}
        seenChangeHistoryIds={seenChangeHistoryIds}
        changeHistoryIdPrefix={changeHistoryIdPrefix}
        highlightedTaskId={highlightedTaskId}
        currentUserEmail={currentUserEmail}
        onMarkChangeHistorySeen={onMarkChangeHistorySeen}
        dayIndexByDate={dayIndexByDate}
        collapsedProjectIds={collapsedProjectIds}
        collapsedTaskIds={collapsedTaskIds}
        toggleProjectCollapse={toggleProjectCollapse}
        toggleTaskCollapse={toggleTaskCollapse}
        displayMonthLabel={displayMonthLabel}
        displayMonthDate={displayMonthDate}
        setDisplayMonthDate={setDisplayMonthDate}
        handleDisplayMonthMove={handleDisplayMonthMove}
        canEdit={canEdit}
        canDeleteTask={canDeleteTaskItem}
        onAddProject={onAddProject}
        onEditProject={onEditProject}
        onEditTask={onEditTask}
        onDeleteTask={onDeleteTask}
        onEditDialogOpenChange={handleEditDialogOpenChange}
        defaultTaskDepartment={defaultTaskDepartment}
        defaultTaskPerson={defaultTaskPerson}
        pmOptions={pmOptions}
        handleAddProjectLevelTask={handleAddProjectLevelTask}
        handleAddNestedSubTask={handleAddNestedSubTask}
        updateTaskInline={updateTaskInline}
        buildTaskWithAutoManDays={buildTaskWithAutoManDays}
      />
    )
  }

  return (
    <div className="flex h-[calc(100dvh-160px)] min-h-[560px] flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm">
      <div
        ref={scrollContainerRef}
        {...projectDrag.containerHandlers}
        className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar touch-pan-y"
        onTouchStart={handleTouchScrollStart}
        onTouchMove={handleTouchScrollMove}
        onTouchEnd={handleTouchScrollEnd}
        onTouchCancel={handleTouchScrollEnd}
      >
        <div className="relative min-w-fit flex flex-col isolate">
          <div ref={stickyHeaderRef} className="sticky top-0 z-40 flex bg-card border-b border-border shadow-sm">
            <div
              className="sticky left-0 z-[80] flex shrink-0 items-stretch overflow-visible border-r border-border bg-card px-4 py-2.5"
              style={{ width: leftPanelWidth }}
            >
              <div className="flex w-full flex-col items-stretch gap-1.5">
                <div className="flex w-full items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                      Project & Task Details
                    </span>
                    {canEdit && (
                      <AddProjectDialog
                        onAddProject={onAddProject}
                        pmOptions={pmOptions}
                        trigger={
                          <Button size="sm" className="h-7 gap-1.5 px-2 text-[11px]">
                            <Plus className="h-3.5 w-3.5" />
                            새 프로젝트
                          </Button>
                        }
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {hasHiddenProjectSelector && hiddenProjectOptionCount > 0 ? (
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-[11px]"
                          >
                            <EyeOff className="h-3 w-3" />
                            숨긴 프로젝트
                            <span className="text-muted-foreground">
                              {selectedHiddenProjectCount > 0
                                ? `${selectedHiddenProjectCount}/${hiddenProjectOptionCount}`
                                : hiddenProjectOptionCount}
                            </span>
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-[320px] p-2" align="end">
                          <div className="mb-2 flex items-center justify-between gap-2 px-1">
                            <div>
                              <div className="text-xs font-semibold text-foreground">숨긴 프로젝트</div>
                              <div className="text-[11px] text-muted-foreground">{hiddenProjectOptionCount}개 숨김 · 선택하면 내 화면에만 표시됩니다.</div>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-6 px-2 text-[11px]"
                              disabled={selectedHiddenProjectCount === 0}
                              onClick={clearSelectedHiddenProjects}
                            >
                              내 화면에서 모두 숨기기
                            </Button>
                          </div>
                          <div className="max-h-[280px] overflow-y-auto pr-1">
                            {hiddenProjectOptions.map((project) => {
                              const selected = selectedHiddenProjectIdSet.has(project.id)
                              return (
                                <div
                                  key={project.id}
                                  className={cn(
                                    "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-accent",
                                    selected && "bg-accent/70",
                                  )}
                                >
                                  <Checkbox
                                    checked={selected}
                                    aria-label={`${project.name} 내 화면에 표시`}
                                    onCheckedChange={() => toggleSelectedHiddenProject(project.id)}
                                  />
                                  <button
                                    type="button"
                                    className="min-w-0 flex-1 text-left"
                                    onClick={() => toggleSelectedHiddenProject(project.id)}
                                  >
                                    <div className="truncate font-medium text-foreground">{project.name}</div>
                                    <div className="truncate text-[10px] text-muted-foreground">
                                      {[project.type, project.period].filter(Boolean).join(" · ") || "숨김 프로젝트"}
                                    </div>
                                  </button>
                                </div>
                              )
                            })}
                          </div>
                        </PopoverContent>
                      </Popover>
                    ) : hiddenProjectCount > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-[11px]"
                        onClick={() => setShowHiddenProjects((prev) => !prev)}
                      >
                        {showHiddenProjects
                          ? "- 숨긴 프로젝트 숨기기"
                        : `+ 숨긴 프로젝트(${String(hiddenProjectCount).padStart(2, "0")}개)`}
                      </Button>
                    )}
                    <div className="flex items-center gap-0.5 rounded-md border border-border bg-background/90 px-1 py-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5"
                        onClick={() => handleDisplayMonthMove(-1)}
                        aria-label="이전 월 보기"
                      >
                        <ChevronLeft className="h-3 w-3" />
                      </Button>
                      <Popover open={isMonthPickerOpen} onOpenChange={setIsMonthPickerOpen}>
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            className="h-5 min-w-[110px] justify-center px-2 text-[10px] font-semibold"
                          >
                            {displayMonthLabel}
                            <ChevronDown className="ml-0.5 h-3 w-3" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0" align="end">
                          <Calendar
                            mode="single"
                            month={displayMonthDate}
                            onMonthChange={(month) => setDisplayMonthDate(new Date(month.getFullYear(), month.getMonth(), 1))}
                            onSelect={(date) => {
                              if (!date) return
                              setDisplayMonthDate(new Date(date.getFullYear(), date.getMonth(), 1))
                              setIsMonthPickerOpen(false)
                            }}
                            captionLayout="dropdown"
                            locale={ko}
                            formatters={{
                              formatCaption: (month) => `${month.getFullYear()}년 ${month.getMonth() + 1}월`,
                            }}
                            initialFocus
                          />
                        </PopoverContent>
                      </Popover>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5"
                        onClick={() => handleDisplayMonthMove(1)}
                        aria-label="다음 월 보기"
                      >
                        <ChevronRight className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                </div>
                <div className="flex w-full flex-wrap items-center gap-1.5">
                  <Dialog open={isExportPickerOpen} onOpenChange={setIsExportPickerOpen}>
                    <DialogTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1.5 border-emerald-700 bg-emerald-700 px-2 text-[11px] text-white hover:bg-emerald-800 hover:text-white"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        엑셀 내보내기
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="sm:max-w-[360px]">
                      <DialogHeader>
                        <DialogTitle>내보내기 대상</DialogTitle>
                        <DialogDescription>전체 프로젝트를 출력하거나, 특정 프로젝트를 선택해서 추출할 수 있습니다.</DialogDescription>
                      </DialogHeader>
                      <div className="grid gap-3">
                        <div className="grid gap-2">
                          <button
                            type="button"
                            className={cn(
                              "flex items-center justify-between rounded-md border px-3 py-2 text-left text-xs transition-colors",
                              exportScope === "all"
                                ? "border-blue-500 bg-blue-50 text-blue-700"
                                : "border-border bg-background hover:bg-muted/40",
                            )}
                            onClick={() => setExportScope("all")}
                          >
                            <span>전체 프로젝트 출력</span>
                          </button>
                          <div className="grid gap-2">
                            <button
                              type="button"
                              className={cn(
                                "flex items-center justify-between rounded-md border px-3 py-2 text-left text-xs transition-colors",
                                exportScope === "single"
                                  ? "border-blue-500 bg-blue-50 text-blue-700"
                                  : "border-border bg-background hover:bg-muted/40",
                              )}
                              onClick={() => setExportScope("single")}
                            >
                              <span>프로젝트 선택</span>
                            </button>
                            <Select
                              value={exportProjectId}
                              onValueChange={(value) => {
                                setExportScope("single")
                                setExportProjectId(value)
                              }}
                              disabled={exportProjectOptions.length === 0}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue
                                  placeholder={
                                    exportProjectOptions.length === 0 ? "선택 가능한 프로젝트 없음" : "프로젝트를 선택하세요"
                                  }
                                />
                              </SelectTrigger>
                              <SelectContent>
                                {exportProjectOptions.map((project) => (
                                  <SelectItem key={project.id} value={project.id}>
                                    {project.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                        <Button
                          type="button"
                          className="h-8 text-xs"
                          onClick={handleExportExcel}
                          disabled={!canExportExcel || selectedExportRows.length === 0}
                        >
                          내보내기
                        </Button>
                      </div>
                    </DialogContent>
                  </Dialog>
                  {canSelectTasks && selectedTaskCount > 0 && (
                    <>
                      {canEdit && (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 border-sky-200 bg-sky-50 px-2 text-[11px] text-sky-700 hover:bg-sky-100 hover:text-sky-800"
                            onClick={() => void handleBulkMoveSelectedTasks("up")}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                            선택 위로 이동
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 border-sky-200 bg-sky-50 px-2 text-[11px] text-sky-700 hover:bg-sky-100 hover:text-sky-800"
                            onClick={() => void handleBulkMoveSelectedTasks("down")}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                            선택 아래로 이동
                          </Button>
                        </>
                      )}
                      {canCopyTasks && onCopyTasks && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1 border-emerald-200 bg-emerald-50 px-2 text-[11px] text-emerald-700 hover:bg-emerald-100 hover:text-emerald-800"
                          onClick={() => void handleBulkCopySelectedTasks()}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          선택 복사 ({selectedTaskCount})
                        </Button>
                      )}
                      {canEdit && (
                        <Button
                          variant="destructive"
                          size="sm"
                          className="h-7 gap-1 px-2 text-[11px]"
                          onClick={() => void handleBulkDeleteSelectedTasks()}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          선택 삭제 ({selectedTaskCount})
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 border-slate-200 bg-slate-50 px-2 text-[11px] text-slate-700 hover:bg-slate-100 hover:text-slate-800"
                        onClick={clearSelectedTasks}
                      >
                        선택 해제
                      </Button>
                    </>
                  )}
                  <div className="ml-auto flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1.5 px-2 text-[11px]"
                    onClick={toggleAllRows}
                  >
                    {isAllExpanded ? <ChevronsUp className="h-3.5 w-3.5" /> : <ChevronsDown className="h-3.5 w-3.5" />}
                    {isAllExpanded ? "전체 접기" : "전체 펼치기"}
                  </Button>
                  {!isCompactViewport && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1.5 px-2 text-[11px]"
                      onClick={() => setIsDetailColumnsOpen((prev) => !prev)}
                    >
                      <PanelRight className="h-3.5 w-3.5" />
                      {showDetailColumns ? "상세 숨기기" : "상세 보기"}
                    </Button>
                  )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onPointerDown={handleLeftPanelResizeStart}
                className="absolute inset-y-0 -right-1 z-[90] flex w-2 cursor-col-resize items-center justify-center outline-none hover:bg-primary/10 focus-visible:bg-primary/10"
                title="Project & Task Details 폭 조절"
                aria-label="Project & Task Details 폭 조절"
              >
                <span className="h-8 w-0.5 rounded-full bg-border transition-colors hover:bg-primary" />
              </button>
            </div>

            {showDetailColumns && (
              <div
                className="sticky z-50 shrink-0 border-r border-border bg-card px-3 py-2"
                style={{ left: leftPanelWidth, width: detailPanelWidth }}
              >
                <div
                  className="grid gap-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
                  style={{ gridTemplateColumns: detailGridTemplate }}
                >
                  <span className="-mr-1">Category</span>
                  <span>Department</span>
                  <span>Owner</span>
                  <span>Start</span>
                  <span>End</span>
                  <span>Man-day</span>
                </div>
                <button
                  type="button"
                  onPointerDown={handleDetailPanelResizeStart}
                  className="absolute inset-y-0 -right-1 z-[60] flex w-2 cursor-col-resize items-center justify-center outline-none hover:bg-primary/10 focus-visible:bg-primary/10"
                  title="상세 보기 폭 조절"
                  aria-label="상세 보기 폭 조절"
                >
                  <span className="h-8 w-0.5 rounded-full bg-border transition-colors hover:bg-primary" />
                </button>
              </div>
            )}

            <div className="min-w-0 flex-1 overflow-hidden">
              <div className="border-b border-border bg-muted/20">
                <div
                  className="flex will-change-transform"
                  style={{ width: timelineWidth, transform: `translateX(-${timelineScrollLeft}px)` }}
                >
                  {months.map((m) => (
                    <div
                      key={`${m.year}-${m.month}`}
                      style={{ width: getDaysInMonth(m.year, m.month) * CELL_WIDTH }}
                      className="border-r border-border px-2 py-2 text-center text-[10px] font-bold text-card-foreground"
                    >
                      {m.label}
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-card">
                <div
                  className="flex will-change-transform"
                  style={{ width: timelineWidth, transform: `translateX(-${timelineScrollLeft}px)` }}
                >
                  {allDays.map((d, i) => (
                    <div
                      key={i}
                      style={{ width: CELL_WIDTH }}
                      title={(() => {
                        const dayKey = `${d.year}-${String(d.month + 1).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`
                        const schedules = globalSchedulesByDay.get(dayKey) || []
                        return schedules.map((item) => item.title).join(", ")
                      })()}
                      className={cn(
                        "shrink-0 border-r border-border/40 py-1.5 text-center",
                        d.isWeekend && "bg-muted/50",
                        (() => {
                          const dayKey = `${d.year}-${String(d.month + 1).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`
                          return globalSchedulesByDay.has(dayKey)
                        })() && "bg-rose-100/70",
                        d.isToday && "bg-emerald-200/90",
                      )}
                    >
                      <div
                        className={cn(
                          "text-[10px] leading-tight font-medium",
                          d.isToday ? "text-emerald-900" : "text-muted-foreground",
                        )}
                      >
                        {d.label}
                      </div>
                      <div
                        className={cn(
                          "text-[8px] leading-tight font-bold",
                          d.isToday ? "text-teal-700" : d.isWeekend ? "text-rose-400" : "text-muted-foreground/60",
                        )}
                      >
                        {d.dow}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col">
            {virtualizedBody.topSpacer > 0 && <div style={{ height: virtualizedBody.topSpacer }} />}
            {virtualizedBody.items.map((virtualItem) => {
              const project = virtualItem.project
              const isProjectCollapsed = virtualItem.isProjectCollapsed
              const projectSummaryRange = projectSummaryRanges.get(project.id)
              const projectSummarySpan = getGanttSummaryDaySpan(projectSummaryRange, allDays)

              return (
                <div key={project.id}>
                  {(() => {
                    const hasHiddenProjectTasks = hasHiddenInProjectById(project.id)
                    const isProjectHidden = hiddenProjectIds.has(project.id)
                    const hiddenTasksLabel = loadingHiddenTaskProjectIdSet.has(project.id)
                      ? "숨김 항목 불러오는 중"
                      : expandedHiddenProjectIds.has(project.id) ? "숨기기" : "숨긴 항목"
                    return (
                  <div
                    data-gantt-project-id={project.id}
                    className={cn(
                      "sticky z-30 box-border flex border-b border-border",
                      PROJECT_HEADER_ROW_BG_CLASS,
                      (isProjectHidden || projectDrag.sourceId === project.id) && "opacity-70",
                      dragOverProjectHeaderId === project.id && "ring-2 ring-blue-400/70 ring-inset",
                    )}
                    style={{ top: stickyBodyTop, height: PROJECT_ROW_HEIGHT }}
                    onDragOver={(e) => {
                      if (!canDropOnProjectHeader(project.id)) return
                      e.preventDefault()
                      e.dataTransfer.dropEffect = "move"
                      if (dragOverProjectHeaderId !== project.id) setDragOverProjectHeaderId(project.id)
                    }}
                    onDragLeave={() => {
                      if (dragOverProjectHeaderId === project.id) setDragOverProjectHeaderId(null)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      if (!canDropOnProjectHeader(project.id) || !draggedTaskId) {
                        clearDragState()
                        return
                      }
                      if (onMoveTaskToProjectTop) {
                        void onMoveTaskToProjectTop(project.id, draggedTaskId)
                      }
                      clearDragState()
                    }}
                  >
                    {projectDrag.target?.targetProjectId === project.id && (
                      <ProjectDropLine position={projectDrag.target.position} />
                    )}
                    <div
                      className={cn(
                        "sticky left-0 z-30 flex shrink-0 items-center gap-2 border-r border-border px-4 shadow-[2px_0_5px_rgba(0,0,0,0.05)] overflow-visible",
                        PROJECT_HEADER_ROW_BG_CLASS,
                      )}
                      style={{ width: leftPanelWidth }}
                    >
                      <ProjectDragHandle
                        name={project.name}
                        className="h-5 w-4 text-white hover:bg-white/15"
                        disabled={projectDrag.disabled}
                        onStart={(event) => projectDrag.start(event, project.id, scrollContainerRef.current, stickyBodyTop)}
                        onMove={(move) => moveProject(project.id, move)}
                      />
                      <button
                        type="button"
                        onClick={() => toggleProjectCollapse(project.id)}
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-white hover:bg-white/15"
                        aria-label={isProjectCollapsed ? "Expand project" : "Collapse project"}
                      >
                        {isProjectCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 text-white" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 text-white" />
                        )}
                      </button>
                      <ProjectTypeBadge type={project.type} />
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {canEdit ? (
                            <EditProjectDialog
                              project={project}
                              onEditProject={onEditProject}
                              pmOptions={pmOptions}
                              trigger={
                              <button
                                type="button"
                                className={cn(
                                  "truncate rounded-md px-2 py-0.5 text-xs font-bold transition-opacity hover:opacity-90",
                                  PROJECT_NAME_BADGE_BG_CLASS,
                                )}
                                title="프로젝트 수정"
                              >
                                {project.name}
                              </button>
                            }
                          />
                        ) : (
                          <span
                            className={cn(
                              "truncate rounded-md px-2 py-0.5 text-xs font-bold",
                              PROJECT_NAME_BADGE_BG_CLASS,
                            )}
                          >
                            {project.name}
                          </span>
                        )}
                        {canManageProjectVisibility && onSetProjectHidden && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 shrink-0 text-white hover:bg-white/15 hover:text-white"
                          onClick={() => toggleProjectVisibility(project.id)}
                          title={isProjectHidden ? "프로젝트 전체 숨김 해제" : "프로젝트 전체 숨기기"}
                          aria-label={isProjectHidden ? "프로젝트 전체 숨김 해제" : "프로젝트 전체 숨기기"}
                        >
                          {isProjectHidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                        </Button>
                        )}
                        {hasHiddenProjectTasks && (
                          <>
                            <button
                              type="button"
                              onClick={() => toggleProjectHidden(project.id)}
                              className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[11px] leading-none text-white hover:bg-white/15"
                              title={expandedHiddenProjectIds.has(project.id) ? "숨기기" : "숨김 항목 보기"}
                            >
                              {expandedHiddenProjectIds.has(project.id) ? "-" : "+"}
                            </button>
                            <span className="min-w-0 max-w-[40%] truncate text-[10px] text-white/90" title={hiddenTasksLabel}>
                              {hiddenTasksLabel}
                            </span>
                          </>
                        )}
                      </div>
                      <div className="ml-auto flex shrink-0 items-center gap-1">
                        {canEdit && (
                          <>
                            <AddTaskDialog
                              projectId={project.id}
                              defaultPerson={defaultTaskPerson}
                              defaultDepartment={defaultTaskDepartment}
                              onAddTask={handleAddProjectLevelTask}
                              trigger={
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-6 shrink-0 px-2 text-[10px]"
                                >
                                  업무 추가
                                </Button>
                              }
                            />
                            {onCopyProject && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6 text-white hover:bg-white/15 hover:text-white"
                                onClick={() => void onCopyProject(project.id)}
                                title="프로젝트 복사"
                                aria-label="프로젝트 복사"
                              >
                                <Copy className="h-3 w-3" />
                              </Button>
                            )}
                            {onDeleteProject && project.sourceSchedule !== "strategy" && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6 text-white hover:bg-white/15 hover:text-red-100"
                                onClick={() => void onDeleteProject(project.id)}
                                title="프로젝트 삭제"
                                aria-label="프로젝트 삭제"
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            )}
                          </>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 text-white hover:bg-white/15 hover:text-white"
                          onClick={() => moveProject(project.id, "up")}
                          disabled={isSavingProjectOrder || filteredProjectIds[0] === project.id}
                          aria-label="프로젝트 위로 이동"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 text-white hover:bg-white/15 hover:text-white"
                          onClick={() => moveProject(project.id, "down")}
                          disabled={isSavingProjectOrder || filteredProjectIds.at(-1) === project.id}
                          aria-label="프로젝트 아래로 이동"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>

                    {showDetailColumns && (
                      <div
                        className={cn("sticky z-30 shrink-0 border-r border-border px-3 py-1.5", PROJECT_HEADER_ROW_BG_CLASS)}
                        style={{ left: leftPanelWidth, width: detailPanelWidth }}
                      />
                    )}

                    <div className="relative min-w-0 flex-1 overflow-hidden">
                      <div
                        className="relative h-full will-change-transform"
                        style={{ width: timelineWidth, transform: `translateX(-${timelineScrollLeft}px)` }}
                      >
                        {projectSummaryRange && projectSummarySpan && (
                          <div
                            role="img"
                            aria-label={getSummaryLabel(project.name, projectSummaryRange)}
                            title={getSummaryLabel(project.name, projectSummaryRange)}
                            className={cn(SUMMARY_DESKTOP_CLASS, SUMMARY_RANGE_CLASS)}
                            style={{
                              left: projectSummarySpan.startIndex * CELL_WIDTH + 2,
                              width: (projectSummarySpan.endIndex - projectSummarySpan.startIndex + 1) * CELL_WIDTH - 4,
                            }}
                          >
                            <span className="truncate">요약 · {project.name}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                    )
                  })()}

                  {!isProjectCollapsed && (
                    <>
                      {virtualItem.topTaskSpacer > 0 && <div style={{ height: virtualItem.topTaskSpacer }} />}
                      {project.tasks
                        .slice(virtualItem.startTaskIndex, virtualItem.endTaskIndex)
                        .map((task) => {
                      const bar = getBarPosition(task)
                      const barRenderWidth = bar ? Math.max(12, bar.width - 4) : 0
                      const resizeHandleWidth = barRenderWidth <= CELL_WIDTH ? 2 : 3
                      const isTaskCollapsed = collapsedTaskIds.has(task.id)
                      const barStyle = getTaskBarStyle(task)
                      const displayDepth = Math.min(3, Math.max(0, Math.floor(task.depth)))
                      const depthPrefix = displayDepth >= 3 ? "- " : displayDepth >= 2 ? "• " : ""
                      const depthRowBgClass = getDepthRowBgClass(displayDepth)
                      const isParentTask = task.hasChildren
                      const summaryRange = isParentTask && task.depth === 0 ? summaryRanges.get(task.id) : undefined
                      const summarySpan = getGanttSummaryDaySpan(summaryRange, allDays)
                      const hasMemo = Boolean(task.memo?.trim())
                      const hasHiddenChild = hasHiddenChildren(task)
                      const isParentHiddenExpanded =
                        !collapsedHiddenParentIds.has(task.id) &&
                        expandedHiddenParentIds.has(task.id)
                      const hiddenChildLabel = loadingHiddenTaskProjectIdSet.has(task.projectId)
                        ? "숨김 항목 불러오는 중"
                        : isParentHiddenExpanded ? "숨기기" : "숨긴 항목"
                      const isHighlightedTask = highlightedTaskId === task.id
                      const rowBgClass = isHighlightedTask
                        ? "bg-yellow-100/70 ring-2 ring-yellow-400/80 ring-inset"
                        : depthRowBgClass
                      const stickyCellBgClass = isHighlightedTask
                        ? "bg-yellow-100/95 group-hover/task:bg-yellow-100/95"
                        : depthRowBgClass
                      const timelineCellBgClass = isHighlightedTask ? "bg-yellow-50/95" : depthRowBgClass

                      const ownerValues = getOwnerOptionsForTask(task)
                      const currentDepartments = parseDepartments(task.department || "")
                      const departmentValues = Array.from(new Set([...departmentOptions, ...currentDepartments])).filter(Boolean)

                          return (
                        <div key={task.id} id={`task-row-${task.id}`}>
                          <div
                            className={cn(
                              "group/task relative box-border flex border-b border-border/50 transition-colors hover:bg-accent/5",
                              rowBgClass,
                              dragOverInfo?.taskId === task.id && "ring-1 ring-blue-300/70 ring-inset",
                            )}
                            style={{ height: TASK_ROW_HEIGHT }}
                            onDragOver={(e) => {
                              if (!canDropOnTask(task)) return
                              e.preventDefault()
                              e.dataTransfer.dropEffect = "move"
                              const row = e.currentTarget as HTMLDivElement
                              const rect = row.getBoundingClientRect()
                              const y = e.clientY - rect.top
                              const ratio = rect.height > 0 ? y / rect.height : 0.5
                              const position: "before" | "after" | "child" =
                                ratio < 0.28 ? "before" : ratio > 0.72 ? "after" : "child"
                              if (
                                !dragOverInfo ||
                                dragOverInfo.taskId !== task.id ||
                                dragOverInfo.position !== position
                              ) {
                                setDragOverInfo({ taskId: task.id, position })
                              }
                            }}
                            onDrop={(e) => {
                              e.preventDefault()
                              if (!canDropOnTask(task) || !draggedTaskId || !dragOverInfo || dragOverInfo.taskId !== task.id) {
                                clearDragState()
                                return
                              }
                              onReorderTask(task.projectId, draggedTaskId, task.id, dragOverInfo.position)
                              clearDragState()
                            }}
                          >
                            {dragOverInfo?.taskId === task.id && dragOverInfo.position === "before" && (
                              <div className="pointer-events-none absolute left-0 right-0 top-0 h-0.5 bg-blue-500 z-40" />
                            )}
                            {dragOverInfo?.taskId === task.id && dragOverInfo.position === "after" && (
                              <div className="pointer-events-none absolute left-0 right-0 bottom-0 h-0.5 bg-blue-500 z-40" />
                            )}
                            {dragOverInfo?.taskId === task.id && dragOverInfo.position === "child" && (
                              <div className="pointer-events-none absolute inset-y-0 left-7 right-0 bg-blue-100/25 ring-1 ring-blue-400/60 z-30" />
                            )}
                            {dragOverInfo?.taskId === task.id && (
                              <div className="pointer-events-none absolute right-2 top-1 z-40 rounded bg-blue-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                                {dragOverInfo.position === "before" ? "위에 삽입" : dragOverInfo.position === "after" ? "아래에 삽입" : "하위로 삽입"}
                              </div>
                            )}
                            <div
                              className={cn(
                                "sticky left-0 z-20 flex shrink-0 items-center border-r border-border px-4 group-hover/task:bg-accent/10 shadow-[2px_0_5px_rgba(0,0,0,0.05)] overflow-hidden",
                                stickyCellBgClass,
                              )}
                              style={{ width: leftPanelWidth }}
                            >
                              <div className="flex items-center gap-1.5 w-full min-w-0">
                                {canSelectTasks && (
                                  <label className="flex h-5 w-5 shrink-0 items-center justify-center">
                                    <input
                                      type="checkbox"
                                      checked={selectedTaskIds.has(task.id)}
                                      onChange={(e) => toggleTaskSelection(task.id, e.target.checked)}
                                      onClick={(e) => e.stopPropagation()}
                                      className="h-3.5 w-3.5 cursor-pointer rounded border-border"
                                      aria-label="업무 선택"
                                    />
                                  </label>
                                )}
                                <div style={{ width: displayDepth * 12 }} className="shrink-0" />
                                {canEdit && (
                                  <button
                                    type="button"
                                    draggable
                                    onDragStart={(e) => {
                                      e.dataTransfer.effectAllowed = "move"
                                      e.dataTransfer.setData("text/plain", task.id)
                                      setDraggedTaskId(task.id)
                                    }}
                                    onDragEnd={clearDragState}
                                    className="flex h-5 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/70 hover:bg-accent hover:text-foreground cursor-grab active:cursor-grabbing"
                                    aria-label="업무 순서 드래그 이동"
                                    title="드래그로 순서 변경"
                                  >
                                    <GripVertical className="h-3.5 w-3.5" />
                                  </button>
                                )}

                                {task.hasChildren ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleTaskCollapse(task.id)}
                                    className="flex h-5 w-5 items-center justify-center rounded hover:bg-accent"
                                    aria-label={isTaskCollapsed ? "Expand sub tasks" : "Collapse sub tasks"}
                                  >
                                    {isTaskCollapsed ? (
                                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                                    ) : (
                                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="w-5" />
                                )}

                                {isParentTask ? (
                                  <div className="flex min-w-0 flex-1 items-center">
                                    {hasHiddenChild && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => toggleHiddenChildren(task)}
                                          className="order-last ml-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[11px] leading-none text-muted-foreground hover:bg-accent"
                                          title={isParentHiddenExpanded ? "숨기기" : "숨김 항목 보기"}
                                        >
                                          {isParentHiddenExpanded ? "-" : "+"}
                                        </button>
                                        <span className="order-last mr-1 min-w-0 max-w-[40%] truncate text-[10px] text-muted-foreground" title={hiddenChildLabel}>
                                          {hiddenChildLabel}
                                        </span>
                                      </>
                                    )}
                                    {canEdit ? (
                                      <EditTaskDialog
                                        task={task}
                                        onEditTask={onEditTask}
                                        defaultDepartment={defaultTaskDepartment}
                                        onOpenChange={(open) => handleEditDialogOpenChange(task.id, open)}
                                        openOnDoubleClick
                                        trigger={
                                          <button
                                            type="button"
                                            className="min-w-0 flex-1 text-left text-xs font-bold transition-colors hover:text-primary"
                                          >
                                            <span className="flex min-w-0 items-center gap-1.5">
                                              <span
                                                className={cn(
                                                  "truncate",
                                                  task.category === "중요" ? "text-red-600" : "text-foreground",
                                                )}
                                                title={formatTaskHoverDetails(task)}
                                              >
                                                {depthPrefix}
                                                {task.task}
                                              </span>
                                              {renderTaskChangeBadge(task.id)}
                                              {formatTaskDateRange(task) && (
                                                <span className="shrink-0 text-[10px] font-normal text-muted-foreground/80">
                                                  {formatTaskDateRange(task)}
                                                </span>
                                              )}
                                              {hasMemo && (
                                                <span
                                                  className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-yellow-300 bg-yellow-100 text-yellow-700 shadow-[inset_0_-1px_0_rgba(245,158,11,0.35)]"
                                                  title={`메모: ${task.memo}`}
                                                >
                                                  <span className="pointer-events-none absolute right-0 top-0 h-0 w-0 border-l-[5px] border-t-[5px] border-l-transparent border-t-yellow-300" />
                                                  <StickyNote className="h-2.5 w-2.5" />
                                                </span>
                                              )}
                                            </span>
                                          </button>
                                        }
                                      />
                                    ) : (
                                      <span className="min-w-0 flex-1 text-xs font-bold">
                                        <span className="flex min-w-0 items-center gap-1.5">
                                          <span
                                            className={cn("truncate", task.category === "중요" ? "text-red-600" : "text-foreground")}
                                            title={formatTaskHoverDetails(task)}
                                          >
                                            {depthPrefix}
                                            {task.task}
                                          </span>
                                          {renderTaskChangeBadge(task.id)}
                                          {formatTaskDateRange(task) && (
                                            <span className="shrink-0 text-[10px] font-normal text-muted-foreground/80">
                                              {formatTaskDateRange(task)}
                                            </span>
                                          )}
                                          {hasMemo && (
                                            <span
                                              className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-yellow-300 bg-yellow-100 text-yellow-700 shadow-[inset_0_-1px_0_rgba(245,158,11,0.35)]"
                                              title={`메모: ${task.memo}`}
                                            >
                                              <span className="pointer-events-none absolute right-0 top-0 h-0 w-0 border-l-[5px] border-t-[5px] border-l-transparent border-t-yellow-300" />
                                              <StickyNote className="h-2.5 w-2.5" />
                                            </span>
                                          )}
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <div className="flex min-w-0 flex-1 items-center gap-2">
                                    {canEdit ? (
                                      <EditTaskDialog
                                        task={task}
                                        onEditTask={onEditTask}
                                        defaultDepartment={defaultTaskDepartment}
                                        onOpenChange={(open) => handleEditDialogOpenChange(task.id, open)}
                                        openOnDoubleClick
                                        trigger={
                                          <button className="min-w-0 flex-1 text-left text-xs font-normal transition-colors hover:text-primary">
                                            <span className="flex min-w-0 items-center gap-1.5">
                                              <span
                                                className={cn(
                                                  "truncate",
                                                  task.category === "중요"
                                                    ? "text-red-600"
                                                    : task.status === "완료"
                                                      ? "text-muted-foreground/50"
                                                      : "text-foreground",
                                                )}
                                                title={formatTaskHoverDetails(task)}
                                              >
                                                {depthPrefix}
                                                {task.task}
                                              </span>
                                              {renderTaskChangeBadge(task.id)}
                                              {formatTaskDateRange(task) && (
                                                <span className="shrink-0 text-[10px] text-muted-foreground/80">
                                                  {formatTaskDateRange(task)}
                                                </span>
                                              )}
                                              {hasMemo && (
                                                <span
                                                  className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-amber-300 bg-amber-100 text-amber-700 shadow-[inset_0_-1px_0_rgba(245,158,11,0.35)]"
                                                  title={`메모: ${task.memo}`}
                                                >
                                                  <span className="pointer-events-none absolute right-0 top-0 h-0 w-0 border-l-[5px] border-t-[5px] border-l-transparent border-t-amber-300" />
                                                  <StickyNote className="h-2.5 w-2.5" />
                                                </span>
                                              )}
                                            </span>
                                          </button>
                                        }
                                      />
                                    ) : (
                                      <span className="min-w-0 flex-1 text-xs font-normal">
                                        <span className="flex min-w-0 items-center gap-1.5">
                                          <span
                                            className={cn(
                                              "truncate",
                                              task.category === "중요"
                                                ? "text-red-600"
                                                : task.status === "완료"
                                                  ? "text-muted-foreground/50"
                                                  : "text-foreground",
                                            )}
                                            title={formatTaskHoverDetails(task)}
                                          >
                                            {depthPrefix}
                                            {task.task}
                                          </span>
                                          {renderTaskChangeBadge(task.id)}
                                          {formatTaskDateRange(task) && (
                                            <span className="shrink-0 text-[10px] text-muted-foreground/80">
                                              {formatTaskDateRange(task)}
                                            </span>
                                          )}
                                          {hasMemo && (
                                            <span
                                              className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-amber-300 bg-amber-100 text-amber-700 shadow-[inset_0_-1px_0_rgba(245,158,11,0.35)]"
                                              title={`메모: ${task.memo}`}
                                            >
                                              <span className="pointer-events-none absolute right-0 top-0 h-0 w-0 border-l-[5px] border-t-[5px] border-l-transparent border-t-amber-300" />
                                              <StickyNote className="h-2.5 w-2.5" />
                                            </span>
                                          )}
                                        </span>
                                      </span>
                                    )}
                                    {canEdit && (
                                      <div className="w-[66px] shrink-0">
                                        <StatusInlineSelect
                                          value={task.status}
                                          onChange={(value) => updateTaskInline(task, { status: value })}
                                        />
                                      </div>
                                    )}
                                  </div>
                                )}

                                {canEdit && (
                                  <AddTaskDialog
                                    projectId={task.projectId}
                                    parentId={task.id}
                                    defaultPerson={defaultTaskPerson || task.person}
                                    defaultDepartment={defaultTaskDepartment}
                                    onAddTask={handleAddNestedSubTask}
                                    trigger={
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="h-6 w-6 shrink-0 opacity-0 group-hover/task:opacity-100"
                                      >
                                        <Plus className="h-3 w-3" />
                                      </Button>
                                    }
                                  />
                                )}

                                {canDeleteTaskItem(task) && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="ml-0.5 h-6 w-6 shrink-0 opacity-0 group-hover/task:opacity-100"
                                    onClick={() => {
                                      if (confirm("Delete this task?")) {
                                        setSelectedTaskIds((prev) => {
                                          if (!prev.has(task.id)) return prev
                                          const next = new Set(prev)
                                          next.delete(task.id)
                                          return next
                                        })
                                        onDeleteTask(task.id, task.projectId)
                                      }
                                    }}
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </Button>
                                )}
                                {canEdit && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 shrink-0 opacity-0 group-hover/task:opacity-100"
                                    onClick={() => onMoveTask(task.projectId, task.id, "up")}
                                  >
                                    <ArrowUp className="h-3 w-3" />
                                  </Button>
                                )}
                                {canEdit && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 shrink-0 opacity-0 group-hover/task:opacity-100"
                                    onClick={() => onMoveTask(task.projectId, task.id, "down")}
                                  >
                                    <ArrowDown className="h-3 w-3" />
                                  </Button>
                                )}
                                {canEdit && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 shrink-0"
                                    onClick={() => toggleTaskHidden(task)}
                                    title={hiddenTaskIds.has(task.id) ? "업무 숨김 해제" : "업무 숨기기"}
                                  >
                                    {hiddenTaskIds.has(task.id) ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                                  </Button>
                                )}
                              </div>
                            </div>

                            {showDetailColumns && (
                              <div
                                className={cn(
                                  "sticky z-20 flex shrink-0 flex-col justify-center border-r border-border px-3 shadow-[2px_0_5px_rgba(0,0,0,0.03)] group-hover/task:bg-accent/10 overflow-hidden",
                                  stickyCellBgClass,
                                )}
                                style={{ left: leftPanelWidth, width: detailPanelWidth }}
                              >
                                {!isParentTask ? (
                                  <div
                                    className="grid gap-1 text-[11px] text-foreground"
                                    style={{ gridTemplateColumns: detailGridTemplate }}
                                  >
                                    {canEdit ? (
                                      <>
                                        <div className="-mr-1 flex items-center justify-center -translate-x-2">
                                          <CategorySingleSelect
                                            value={task.category}
                                            onChange={(value) => updateTaskInline(task, { category: value })}
                                          />
                                        </div>

                                        <DepartmentMultiSelect
                                          value={task.department || ""}
                                          options={departmentValues}
                                          onChange={(value) => updateTaskInline(task, { department: value })}
                                        />

                                        <OwnerMultiSelect
                                          value={task.person || ""}
                                          options={ownerValues}
                                          deletableOptions={legacyOwnerOptions}
                                          inactiveOptions={inactiveOwnerOptions}
                                          onDeleteOption={handleDeleteOwnerOption}
                                          onChange={(value) => updateTaskInline(task, { person: value })}
                                        />

                                        <DateCell
                                          value={task.startDate}
                                          onChange={(value) => onEditTask(buildTaskWithAutoManDays(task, { startDate: value }))}
                                        />

                                        <DateCell
                                          value={task.endDate}
                                          onChange={(value) => onEditTask(buildTaskWithAutoManDays(task, { endDate: value }))}
                                        />

                                        <input
                                          type="number"
                                          step="0.5"
                                          min="0"
                                          value={Number.isFinite(task.manDays) ? task.manDays : 0}
                                          onChange={(e) => {
                                            const next = Number.parseFloat(e.target.value)
                                            updateTaskInline(task, { manDays: Number.isNaN(next) ? 0 : next })
                                          }}
                                          className="h-7 w-full rounded-md border border-input bg-background px-2 text-[11px]"
                                        />
                                      </>
                                    ) : (
                                      <>
                                        <div className="-mr-1 flex h-7 min-w-0 items-center justify-center -translate-x-2 rounded-md border border-transparent px-1 text-muted-foreground">
                                          <span className="truncate">{task.category || "-"}</span>
                                        </div>
                                        <div className="flex h-7 min-w-0 items-center rounded-md border border-transparent px-2 text-muted-foreground">
                                          <span className="truncate">{task.department || "-"}</span>
                                        </div>
                                        <div className="flex h-7 min-w-0 items-center rounded-md border border-transparent px-2 text-muted-foreground">
                                          <span className="truncate">{task.person || "-"}</span>
                                        </div>
                                        <div className="flex h-7 min-w-0 items-center rounded-md border border-transparent px-2 text-muted-foreground">
                                          <span className="truncate">{task.startDate || "-"}</span>
                                        </div>
                                        <div className="flex h-7 min-w-0 items-center rounded-md border border-transparent px-2 text-muted-foreground">
                                          <span className="truncate">{task.endDate || "-"}</span>
                                        </div>
                                        <div className="flex h-7 min-w-0 items-center rounded-md border border-transparent px-2 text-muted-foreground">
                                          <span className="truncate">
                                            {Number.isFinite(task.manDays) ? task.manDays : "-"}
                                          </span>
                                        </div>
                                      </>
                                    )}
                                  </div>
                                ) : (
                                  <div className="h-7" />
                                )}
                              </div>
                            )}

                            <div className={cn("relative z-0 min-w-0 flex-1 overflow-hidden", timelineCellBgClass)}>
                              <div
                                className="relative h-full will-change-transform"
                                style={{ width: timelineWidth, transform: `translateX(-${timelineScrollLeft}px)` }}
                              >
                                {allDays.map((d, i) => (
                                  <div
                                    key={i}
                                    className={cn(
                                      "absolute inset-y-0 pointer-events-none border-r border-border/25",
                                      isHighlightedTask && "bg-yellow-100/45",
                                    )}
                                    style={{ left: i * CELL_WIDTH, width: CELL_WIDTH }}
                                  >
                                    {d.isWeekend && (
                                      <div className={cn("absolute inset-0", isHighlightedTask ? "bg-yellow-100/35" : "bg-muted/35")} />
                                    )}
                                    {(() => {
                                      const dayKey = `${d.year}-${String(d.month + 1).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`
                                      return globalSchedulesByDay.has(dayKey)
                                    })() && <div className="absolute inset-0 bg-rose-100/55" />}
                                    {d.isToday && (
                                      <div className="absolute inset-0 z-10 bg-emerald-500/20" />
                                    )}
                                  </div>
                                ))}

                                {summaryRange && summarySpan && (
                                  <div
                                    role="img"
                                    aria-label={getSummaryLabel(task.task, summaryRange)}
                                    title={getSummaryLabel(task.task, summaryRange)}
                                    className={cn(
                                      SUMMARY_DESKTOP_CLASS,
                                      barStyle.highlightImportant ? IMPORTANT_SUMMARY_RANGE_CLASS : SUMMARY_RANGE_CLASS,
                                      barStyle.highlightImportant && barStyle.textClass,
                                    )}
                                    style={{
                                      left: summarySpan.startIndex * CELL_WIDTH + 2,
                                      width: (summarySpan.endIndex - summarySpan.startIndex + 1) * CELL_WIDTH - 4,
                                    }}
                                  >
                                    <span className="truncate">요약 · {task.task}</span>
                                  </div>
                                )}

                                {bar && !isParentTask && (
                                  <div
                                    id={`bar-${task.id}`}
                                    title={
                                      task.memo?.trim()
                                        ? `${task.task} (${task.startDate} ~ ${task.endDate})\n메모: ${task.memo}`
                                        : `${task.task} (${task.startDate} ~ ${task.endDate})`
                                    }
                                    className={cn(
                                      "absolute top-1/2 -translate-y-1/2 rounded-md h-6 shadow-sm transition-all select-none",
                                      canEdit ? "cursor-grab active:cursor-grabbing" : "cursor-default",
                                      barStyle.barClass,
                                      dragInfo?.taskId === task.id
                                        ? "opacity-100 scale-y-110 z-10 shadow-md ring-2 ring-white/50"
                                        : "opacity-90 hover:opacity-100",
                                    )}
                                    style={{ left: bar.left + 2, width: barRenderWidth }}
                                    onMouseDown={canEdit ? (e) => handleMouseDown(e, task, "move") : undefined}
                                  >
                                    {canEdit && (
                                      <div
                                        className="absolute left-0 top-0 bottom-0 cursor-w-resize hover:bg-black/10 rounded-l-md z-10"
                                        style={{ width: resizeHandleWidth }}
                                        onMouseDown={(e) => handleMouseDown(e, task, "resize-left")}
                                      />
                                    )}
                                    {canEdit && (
                                      <div
                                        className="absolute right-0 top-0 bottom-0 cursor-e-resize hover:bg-black/10 rounded-r-md z-10"
                                        style={{ width: resizeHandleWidth }}
                                        onMouseDown={(e) => handleMouseDown(e, task, "resize-right")}
                                      />
                                    )}
                                    <div
                                      className={cn(
                                        "px-3 text-[10px] font-bold truncate h-full flex items-center pointer-events-none",
                                        barStyle.textClass,
                                      )}
                                    >
                                      {depthPrefix}
                                      {task.task}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                          )
                        })}
                      {virtualItem.bottomTaskSpacer > 0 && <div style={{ height: virtualItem.bottomTaskSpacer }} />}
                    </>
                  )}
                </div>
              )
            })}
            {virtualizedBody.bottomSpacer > 0 && <div style={{ height: virtualizedBody.bottomSpacer }} />}
          </div>
        </div>
      </div>

      <div className="border-t border-border bg-card/80 px-3 py-1">
        <div
          ref={timelineScrollRef}
          className="overflow-x-auto overflow-y-hidden custom-scrollbar"
          onScroll={(e) => setTimelineScrollLeft((e.currentTarget as HTMLDivElement).scrollLeft)}
        >
          <div style={{ width: timelineWidth, height: 1 }} />
        </div>
      </div>

      <style jsx global>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 10px;
          height: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: #f1f1f1;
          border-radius: 5px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #cbd5e1;
          border-radius: 5px;
          border: 2px solid #f1f1f1;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: #94a3b8;
        }
      `}</style>
    </div>
  )
}

interface MobileGanttViewProps {
  filteredProjects: FilteredProject[]
  projectDrag: ReturnType<typeof useProjectDrag>
  onMoveProject: (projectId: string, move: ProjectMove) => void
  summaryRanges: ReadonlyMap<string, GanttSummaryRange>
  projectSummaryRanges: ReadonlyMap<string, GanttSummaryRange>
  allDays: Array<{
    year: number
    month: number
    day: number
    label: string
    dow: string
    isWeekend: boolean
    isToday: boolean
  }>
  changeHistoryEntries: GanttChangeHistoryEntry[]
  seenChangeHistoryIds: string[]
  changeHistoryIdPrefix: string
  highlightedTaskId: string | null
  currentUserEmail: string
  onMarkChangeHistorySeen?: (ids: string[]) => void
  dayIndexByDate: ReadonlyMap<string, number>
  collapsedProjectIds: Set<string>
  collapsedTaskIds: Set<string>
  toggleProjectCollapse: (id: string) => void
  toggleTaskCollapse: (id: string) => void
  displayMonthLabel: string
  displayMonthDate: Date
  setDisplayMonthDate: (date: Date) => void
  handleDisplayMonthMove: (offset: number) => void
  canEdit: boolean
  canDeleteTask: (task: Task) => boolean
  onAddProject: (project: Project) => void
  onEditProject: (project: Project) => void
  onEditTask: (task: Task) => void
  onDeleteTask: (taskId: string, projectId: string) => void
  onEditDialogOpenChange: (taskId: string, open: boolean) => void
  defaultTaskDepartment: string
  defaultTaskPerson: string
  pmOptions: ProjectPmOption[]
  handleAddProjectLevelTask: (task: Task) => void
  handleAddNestedSubTask: (task: Task) => void
  updateTaskInline: (task: Task, updates: Partial<Task>) => void
  buildTaskWithAutoManDays: (task: Task, updates: Partial<Task>) => Task
}

const STATUS_ORDER = ["완료", "진행", "예정", "취소"] as const

function MobileGanttView({
  filteredProjects,
  projectDrag,
  onMoveProject,
  summaryRanges,
  projectSummaryRanges,
  allDays,
  changeHistoryEntries,
  seenChangeHistoryIds,
  changeHistoryIdPrefix,
  highlightedTaskId,
  currentUserEmail,
  onMarkChangeHistorySeen,
  dayIndexByDate,
  collapsedProjectIds,
  collapsedTaskIds,
  toggleProjectCollapse,
  toggleTaskCollapse,
  displayMonthLabel,
  displayMonthDate,
  setDisplayMonthDate,
  handleDisplayMonthMove,
  canEdit,
  canDeleteTask,
  onAddProject,
  onEditProject,
  onEditTask,
  onDeleteTask,
  onEditDialogOpenChange,
  defaultTaskDepartment,
  defaultTaskPerson,
  pmOptions,
  handleAddProjectLevelTask,
  handleAddNestedSubTask,
  updateTaskInline,
  buildTaskWithAutoManDays,
}: MobileGanttViewProps) {
  const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false)
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const projectListRef = useRef<HTMLDivElement>(null)

  // 필터로 선택된 프로젝트가 사라지면 목록으로 복귀
  useEffect(() => {
    if (selectedProjectId && !filteredProjects.find((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(null)
    }
  }, [filteredProjects, selectedProjectId])

  const totalDays = allDays.length
  const todayIdx = allDays.findIndex((d) => d.isToday)
  const todayPct = totalDays > 0 && todayIdx >= 0 ? (todayIdx / totalDays) * 100 : null

  const getMiniBarPosition = useCallback(
    (task: Task) => {
      const span = getGanttTaskDaySpan(task, dayIndexByDate)
      if (!span) return null
      return {
        leftPct: (span.startIndex / totalDays) * 100,
        widthPct: Math.max(0.5, ((span.endIndex - span.startIndex + 1) / totalDays) * 100),
      }
    },
    [dayIndexByDate, totalDays],
  )

  const isTaskContainsToday = useCallback(
    (task: Task) => {
      const span = getGanttTaskDaySpan(task, dayIndexByDate)
      return Boolean(span && todayIdx >= span.startIndex && todayIdx <= span.endIndex)
    },
    [todayIdx, dayIndexByDate],
  )

  // 프로젝트 기간은 필터/접기 전 전체 업무 트리에서 집계합니다.
  const getProjectSpan = useCallback(
    (project: FilteredProject) => {
      const range = projectSummaryRanges.get(project.id)
      const span = getGanttSummaryDaySpan(range, allDays)
      if (!range || !span || totalDays === 0) return null
      return {
        startDate: formatDateKey(range.startDate),
        endDate: formatDateKey(range.endDate),
        label: getSummaryLabel(project.name, range),
        leftPct: (span.startIndex / totalDays) * 100,
        widthPct: ((span.endIndex - span.startIndex + 1) / totalDays) * 100,
      }
    },
    [projectSummaryRanges, allDays, totalDays],
  )

  // 프로젝트 내 상태별 태스크 수 (STATUS_ORDER 순)
  const getStatusCounts = useCallback((project: FilteredProject) => {
    const raw = new Map<string, number>()
    for (const task of project.tasks) {
      raw.set(task.status, (raw.get(task.status) ?? 0) + 1)
    }
    const ordered: Array<[string, number]> = []
    for (const s of STATUS_ORDER) {
      const count = raw.get(s)
      if (count) ordered.push([s, count])
    }
    for (const [s, count] of raw.entries()) {
      if (!STATUS_ORDER.includes(s as (typeof STATUS_ORDER)[number])) ordered.push([s, count])
    }
    return ordered
  }, [])

  const scrollToToday = useCallback(() => {
    const container = scrollContainerRef.current
    if (!container) return
    const el = container.querySelector('[data-contains-today="true"]') as HTMLElement | null
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" })
  }, [])

  const navigateTo = (projectId: string | null) => {
    setSelectedProjectId(projectId)
    // 뷰 전환 시 스크롤 위치 초기화 (rAF로 DOM 업데이트 이후 실행)
    requestAnimationFrame(() => scrollContainerRef.current?.scrollTo(0, 0))
  }

  const selectedProject = selectedProjectId
    ? filteredProjects.find((p) => p.id === selectedProjectId) ?? null
    : null

  useEffect(() => {
    if (!highlightedTaskId) return
    const project = filteredProjects.find((candidate) =>
      candidate.tasks.some((task) => task.id === highlightedTaskId),
    )
    if (!project) return

    setSelectedProjectId((prev) => (prev === project.id ? prev : project.id))
    scrollTaskRowIntoView(highlightedTaskId)
  }, [filteredProjects, highlightedTaskId])

  const taskChangeHistoryById = useMemo(() => {
    const currentEmail = currentUserEmail.trim().toLowerCase()
    const seenIds = new Set(seenChangeHistoryIds)
    const map = new Map<string, GanttChangeHistoryEntry[]>()
    changeHistoryEntries.forEach((entry) => {
      if (entry.entityType !== "task" || entry.action !== "update" || !entry.entityId) return
      if (seenIds.has(`${changeHistoryIdPrefix}${entry.id}`)) return
      if (currentEmail && (entry.actorEmail || "").trim().toLowerCase() === currentEmail) return
      if (getChangedHistoryFields(entry).length === 0) return
      const list = map.get(entry.entityId) || []
      list.push(entry)
      map.set(entry.entityId, list)
    })
    map.forEach((entries) => {
      entries.sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0))
    })
    return map
  }, [changeHistoryEntries, changeHistoryIdPrefix, currentUserEmail, seenChangeHistoryIds])

  const renderTaskChangeBadge = (taskId: string) => {
    const entries = taskChangeHistoryById.get(taskId) || []
    if (entries.length === 0) return null
    return (
      <span
        role="button"
        tabIndex={0}
        className="ml-px inline-flex h-1.5 w-1.5 shrink-0 -translate-y-px cursor-pointer self-center rounded-full bg-red-500"
        title={formatTaskChangeHistory(entries)}
        aria-label={`수정 이력 ${entries.length}건`}
        onClick={(event) => {
          event.stopPropagation()
          onMarkChangeHistorySeen?.(entries.map((entry) => `${changeHistoryIdPrefix}${entry.id}`))
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return
          event.preventDefault()
          onMarkChangeHistorySeen?.(entries.map((entry) => `${changeHistoryIdPrefix}${entry.id}`))
        }}
      />
    )
  }

  const hasTodayTask = selectedProject !== null
    && selectedProject.tasks.some((task) => isTaskContainsToday(task))

  const firstDay = allDays[0]
  const lastDay = allDays[allDays.length - 1]

  // ── 공통: 미니 타임라인 스트립 ──────────────────────────────────────
  const MiniTimeline = ({ highlightSpan }: { highlightSpan?: { leftPct: number; widthPct: number; label: string } | null }) => (
    <div className="px-3 pb-1.5 pt-0.5">
      <div className={cn("relative w-full overflow-hidden bg-border/25", highlightSpan ? "h-2.5" : "h-1.5 rounded-full")}>
        {highlightSpan && (
          <div
            role="img"
            aria-label={highlightSpan.label}
            title={highlightSpan.label}
            className={cn("absolute bottom-0 top-0", SUMMARY_RANGE_CLASS)}
            style={{ left: `${highlightSpan.leftPct}%`, width: `${highlightSpan.widthPct}%` }}
          />
        )}
        {todayPct !== null && (
          <div
            className="absolute bottom-0 top-0 z-10 w-0.5 bg-emerald-500"
            style={{ left: `${todayPct}%` }}
          />
        )}
      </div>
      <div className="mt-0.5 flex select-none justify-between text-[9px] text-muted-foreground/50">
        <span>{firstDay ? `${firstDay.month + 1}월` : ""}</span>
        {todayPct !== null && <span className="font-semibold text-emerald-600">오늘</span>}
        <span>{lastDay ? `${lastDay.month + 1}월` : ""}</span>
      </div>
    </div>
  )

  // ── 공통: 월 이동 네비게이터 ─────────────────────────────────────────
  const MonthNav = () => (
    <div className="flex items-center gap-0.5 rounded-md border border-border bg-background/90 px-1 py-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        onClick={() => handleDisplayMonthMove(-1)}
        aria-label="이전 월"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </Button>
      <Popover open={isMonthPickerOpen} onOpenChange={setIsMonthPickerOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className="h-6 min-w-[108px] justify-center px-2 text-[11px] font-semibold"
          >
            {displayMonthLabel}
            <ChevronDown className="ml-0.5 h-3 w-3" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            month={displayMonthDate}
            onMonthChange={(month) => setDisplayMonthDate(new Date(month.getFullYear(), month.getMonth(), 1))}
            onSelect={(date) => {
              if (!date) return
              setDisplayMonthDate(new Date(date.getFullYear(), date.getMonth(), 1))
              setIsMonthPickerOpen(false)
            }}
            captionLayout="dropdown"
            locale={ko}
            formatters={{ formatCaption: (month) => `${month.getFullYear()}년 ${month.getMonth() + 1}월` }}
            initialFocus
          />
        </PopoverContent>
      </Popover>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        onClick={() => handleDisplayMonthMove(1)}
        aria-label="다음 월"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </Button>
    </div>
  )

  return (
    <div className="flex h-[calc(100dvh-160px)] min-h-[440px] flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm">

      {selectedProject ? (
        /* ═══════════════════════════════════════════
           상세 뷰: 선택된 프로젝트의 업무 목록
           ═══════════════════════════════════════════ */
        <>
          {/* 상세 헤더 */}
          <div className="shrink-0 border-b border-border bg-card shadow-sm">
            <div className="flex items-center gap-2 px-3 py-2">
              <button
                type="button"
                onClick={() => navigateTo(null)}
                className="flex shrink-0 items-center gap-0.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                목록
              </button>

              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                <ProjectTypeBadge type={selectedProject.type} />
                <span className="min-w-0 flex-1 truncate text-sm font-bold leading-tight">
                  {selectedProject.name}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {hasTodayTask && (
                  <Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={scrollToToday}>
                    오늘로
                  </Button>
                )}
                {canEdit && (
                  <AddTaskDialog
                    projectId={selectedProject.id}
                    defaultPerson={defaultTaskPerson}
                    defaultDepartment={defaultTaskDepartment}
                    onAddTask={handleAddProjectLevelTask}
                    trigger={
                      <Button size="sm" className="h-7 gap-1 px-2 text-[11px]">
                        <Plus className="h-3.5 w-3.5" />
                        업무 추가
                      </Button>
                    }
                  />
                )}
              </div>
            </div>
            <MiniTimeline highlightSpan={getProjectSpan(selectedProject)} />
          </div>

          {/* 업무 목록 */}
          <div ref={scrollContainerRef} className="flex-1 overflow-y-auto">
            {selectedProject.tasks.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 py-10 text-muted-foreground">
                <span className="text-sm">등록된 업무가 없습니다</span>
                {canEdit && (
                  <AddTaskDialog
                    projectId={selectedProject.id}
                    defaultPerson={defaultTaskPerson}
                    defaultDepartment={defaultTaskDepartment}
                    onAddTask={handleAddProjectLevelTask}
                    trigger={
                      <Button size="sm" className="gap-1.5">
                        <Plus className="h-3.5 w-3.5" />
                        첫 업무 추가
                      </Button>
                    }
                  />
                )}
              </div>
            ) : (
              selectedProject.tasks.map((task) => {
                const displayDepth = Math.min(3, Math.max(0, Math.floor(task.depth)))
                const depthPrefix = displayDepth >= 3 ? "- " : displayDepth >= 2 ? "• " : ""
                const depthRowBgClass = getDepthRowBgClass(displayDepth)
                const statusStyle = getStatusBarStyle(task.status)
                const barStyle = getTaskBarStyle(task)
                const summaryRange = task.hasChildren && task.depth === 0 ? summaryRanges.get(task.id) : undefined
                const summarySpan = getGanttSummaryDaySpan(summaryRange, allDays)
                const miniBar = task.hasChildren
                  ? summarySpan && totalDays > 0
                    ? {
                        leftPct: (summarySpan.startIndex / totalDays) * 100,
                        widthPct: ((summarySpan.endIndex - summarySpan.startIndex + 1) / totalDays) * 100,
                      }
                    : undefined
                  : getMiniBarPosition(task)
                const hasMemo = Boolean(task.memo?.trim())
                const isTaskCollapsed = collapsedTaskIds.has(task.id)
                const containsToday = isTaskContainsToday(task)
                const dateRange = formatTaskDateRange(task)

                return (
                  <div
                    key={task.id}
                    id={`task-row-${task.id}`}
                    data-contains-today={containsToday ? "true" : undefined}
                    className={cn(
                      "border-b border-border/25 px-3 py-2",
                      depthRowBgClass,
                      containsToday && "bg-emerald-100/70",
                      highlightedTaskId === task.id && "ring-2 ring-inset ring-yellow-400/80 bg-yellow-100/40",
                    )}
                  >
                    {/* 태스크명 행 */}
                    <div className="flex items-center gap-1.5">
                      <div style={{ width: displayDepth * 12 }} className="shrink-0" />

                      {task.hasChildren ? (
                        <button
                          type="button"
                          onClick={() => toggleTaskCollapse(task.id)}
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-accent"
                          aria-label={isTaskCollapsed ? "하위 업무 펼치기" : "하위 업무 접기"}
                        >
                          {isTaskCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                          )}
                        </button>
                      ) : (
                        <span className="h-5 w-5 shrink-0" />
                      )}

                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        {canEdit ? (
                          <EditTaskDialog
                            task={task}
                            onEditTask={onEditTask}
                            defaultDepartment={defaultTaskDepartment}
                            onOpenChange={(open) => onEditDialogOpenChange(task.id, open)}
                            trigger={
                              <button
                                type="button"
                                className={cn(
                                  "min-w-0 flex-1 truncate text-left text-xs",
                                  task.hasChildren ? "font-semibold" : "font-normal",
                                  task.category === "중요"
                                    ? "text-red-600"
                                    : task.status === "완료"
                                      ? "text-muted-foreground/50 line-through"
                                      : "text-foreground",
                                )}
                              >
                                {depthPrefix}
                                {task.task}
                              </button>
                            }
                          />
                        ) : (
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate text-xs",
                              task.hasChildren ? "font-semibold" : "font-normal",
                              task.category === "중요"
                                ? "text-red-600"
                                : task.status === "완료"
                                  ? "text-muted-foreground/50 line-through"
                                  : "text-foreground",
                            )}
                          >
                            {depthPrefix}
                            {task.task}
                          </span>
                        )}

                        {renderTaskChangeBadge(task.id)}

                        {hasMemo && (
                          <span
                            className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-yellow-300 bg-yellow-100 text-yellow-700"
                            title={`메모: ${task.memo}`}
                          >
                            <span className="pointer-events-none absolute right-0 top-0 h-0 w-0 border-l-[4px] border-t-[4px] border-l-transparent border-t-yellow-400" />
                            <StickyNote className="h-2.5 w-2.5" />
                          </span>
                        )}
                      </div>

                      {/* 상태 뱃지 */}
                      {canEdit ? (
                        <div className="shrink-0">
                          <StatusInlineSelect
                            value={task.status}
                            onChange={(value) => updateTaskInline(task, { status: value })}
                          />
                        </div>
                      ) : (
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold",
                            statusStyle.barClass,
                            statusStyle.textClass,
                          )}
                        >
                          {task.status}
                        </span>
                      )}
                      {canDeleteTask(task) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                          onClick={() => {
                            if (confirm("이 업무(하위 업무 포함)를 삭제하시겠습니까?")) {
                              onDeleteTask(task.id, task.projectId)
                            }
                          }}
                          aria-label="업무 삭제"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>

                    {/* 메타 행: 기간 + 담당자 + 공수 */}
                    {(dateRange || task.person) && (
                      <div
                        className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground"
                        style={{ paddingLeft: `${displayDepth * 12 + 26}px` }}
                      >
                        {dateRange && <span>{dateRange}</span>}
                        {task.person && <span>· {task.person}</span>}
                        {Number.isFinite(task.manDays) && task.manDays > 0 && (
                          <span className="text-muted-foreground/50">{task.manDays}일</span>
                        )}
                      </div>
                    )}

                    {/* 미니 간트 바 */}
                    {miniBar && (
                      <div
                        className={cn("relative mt-1.5 w-full overflow-hidden bg-border/20", summaryRange ? "h-2.5" : "h-1.5 rounded-full")}
                        role={summaryRange ? "img" : undefined}
                        aria-label={summaryRange ? getSummaryLabel(task.task, summaryRange) : undefined}
                        title={summaryRange ? getSummaryLabel(task.task, summaryRange) : undefined}
                      >
                        {todayPct !== null && (
                          <div
                            className="absolute bottom-0 top-0 z-10 w-px bg-emerald-500/85"
                            style={{ left: `${todayPct}%` }}
                          />
                        )}
                        <div
                          className={cn(
                            "absolute bottom-0 top-0",
                            summaryRange
                              ? barStyle.highlightImportant ? IMPORTANT_SUMMARY_RANGE_CLASS : SUMMARY_RANGE_CLASS
                              : cn("rounded-full opacity-80", barStyle.barClass),
                          )}
                          style={{ left: `${miniBar.leftPct}%`, width: `${miniBar.widthPct}%` }}
                        />
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </>
      ) : (
        /* ═══════════════════════════════════════════
           목록 뷰: 프로젝트 카드 리스트
           ═══════════════════════════════════════════ */
        <>
          {/* 목록 헤더 */}
          <div className="shrink-0 border-b border-border bg-card shadow-sm">
            <div className="flex items-center justify-between gap-2 px-3 pt-2">
              <MonthNav />
              {canEdit && (
                <AddProjectDialog
                  onAddProject={onAddProject}
                  pmOptions={pmOptions}
                  trigger={
                    <Button size="sm" className="h-7 gap-1 px-2 text-[11px]">
                      <Plus className="h-3.5 w-3.5" />
                      프로젝트
                    </Button>
                  }
                />
              )}
            </div>
            <MiniTimeline />
          </div>

          {/* 프로젝트 카드 목록 */}
          <div ref={projectListRef} {...projectDrag.containerHandlers} className="flex-1 overflow-y-auto px-3 py-2">
            {filteredProjects.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                표시할 프로젝트가 없습니다
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredProjects.map((project) => {
                  const span = getProjectSpan(project)
                  const statusCounts = getStatusCounts(project)
                  const doneCount = project.tasks.filter((t) => t.status === "완료").length
                  const progressPct =
                    project.tasks.length > 0 ? Math.round((doneCount / project.tasks.length) * 100) : 0

                  return (
                    <div key={project.id} data-gantt-project-id={project.id} className={cn("relative", projectDrag.sourceId === project.id && "opacity-70")}>
                      <button
                        type="button"
                        onClick={() => navigateTo(project.id)}
                        className="w-full rounded-xl border border-border bg-background py-2.5 pl-4 pr-12 text-left shadow-sm transition-colors hover:bg-accent/5 active:bg-accent/10"
                      >
                        {/* 헤더: 타입 뱃지 + 프로젝트명 + 화살표 */}
                        <div className="flex items-center gap-2">
                          <ProjectTypeBadge type={project.type} />
                          <span className="min-w-0 flex-1 truncate text-sm font-bold leading-tight">
                            {project.name}
                          </span>
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/40" />
                        </div>

                        {/* 상태별 뱃지 + 업무 수 */}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {statusCounts.map(([status, count]) => {
                            const style = getStatusBarStyle(status)
                            return (
                              <span
                                key={status}
                                className={cn(
                                  "rounded-full px-2 py-0.5 text-[9px] font-bold",
                                  style.barClass,
                                  style.textClass,
                                )}
                              >
                                {status} {count}
                              </span>
                            )
                          })}
                          {project.tasks.length === 0 && (
                            <span className="text-[10px] text-muted-foreground/50">업무 없음</span>
                          )}
                          <span className="ml-auto text-[10px] text-muted-foreground/60">
                            {project.tasks.length}개 업무
                          </span>
                        </div>

                        {/* 기간 + 진행률 */}
                        {span && (
                          <div className="mt-1.5 flex items-center justify-between">
                            <span className="text-[10px] text-muted-foreground/70">
                              {span.startDate} ~ {span.endDate}
                            </span>
                            {project.tasks.length > 0 && (
                              <span className="text-[10px] font-semibold text-muted-foreground/70">
                                {progressPct}% 완료
                              </span>
                            )}
                          </div>
                        )}

                        {/* 미니 간트 바 (프로젝트 전체 기간) */}
                        {span && (
                          <div
                            role="img"
                            aria-label={span.label}
                            title={span.label}
                            className="relative mt-2 h-2.5 w-full overflow-hidden bg-border/20"
                          >
                            {todayPct !== null && (
                              <div
                                className="absolute bottom-0 top-0 z-10 w-px bg-emerald-500/85"
                                style={{ left: `${todayPct}%` }}
                              />
                            )}
                            <div
                              className={cn("absolute bottom-0 top-0", SUMMARY_RANGE_CLASS)}
                              style={{ left: `${span.leftPct}%`, width: `${span.widthPct}%` }}
                            />
                          </div>
                        )}
                      </button>
                      <ProjectDragHandle
                        name={project.name}
                        className="absolute right-1 top-1 h-9 w-9 text-muted-foreground hover:bg-accent"
                        disabled={projectDrag.disabled}
                        onStart={(event) => projectDrag.start(event, project.id, projectListRef.current)}
                        onMove={(move) => onMoveProject(project.id, move)}
                      />
                      {projectDrag.target?.targetProjectId === project.id && (
                        <ProjectDropLine position={projectDrag.target.position} />
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function DateCell({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const selected = parseTaskDate(value)
  const displayValue = selected ? formatDateKey(selected) : value

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className="h-7 justify-start px-2 text-[11px] font-normal">
          <CalendarIcon className="mr-1 h-3.5 w-3.5" />
          <span className="truncate">{displayValue || "날짜 선택"}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          fixedWeeks
          locale={ko}
          formatters={{
            formatCaption: (month) => `${month.getFullYear()}년 ${month.getMonth() + 1}월`,
          }}
          onSelect={(date) => {
            if (!date) return
            onChange(formatDateKey(date))
          }}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  )
}

function CategorySingleSelect({
  value,
  onChange,
}: {
  value: TaskCategory
  onChange: (value: TaskCategory) => void
}) {
  const categoryClass =
    value === "중요"
      ? "bg-red-700 text-red-50"
      : value === "상시"
        ? "bg-blue-700 text-blue-50"
        : value === "정기"
          ? "bg-emerald-700 text-emerald-50"
          : "bg-slate-200 text-slate-700"

  return (
    <Select value={value} onValueChange={(next) => onChange(next as TaskCategory)}>
      <SelectTrigger
        className={cn(
          "!h-5 w-12 justify-center rounded-full border-0 px-1.5 text-[10px] font-bold shadow-none ring-0 transition-colors [&>svg]:hidden",
          categoryClass,
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="일반">일반</SelectItem>
        <SelectItem value="중요">중요</SelectItem>
        <SelectItem value="정기">정기</SelectItem>
        <SelectItem value="상시">상시</SelectItem>
      </SelectContent>
    </Select>
  )
}

function StatusInlineSelect({
  value,
  onChange,
}: {
  value: TaskStatus
  onChange: (value: TaskStatus) => void
}) {
  const statusClass =
    value === "완료"
      ? "bg-slate-700 text-slate-100"
      : value === "진행"
        ? "bg-blue-100 text-blue-700"
        : value === "예정"
          ? "bg-gray-100 text-gray-700"
          : value === "취소"
            ? "bg-yellow-100 text-yellow-800"
            : "bg-rose-100 text-rose-700"

  return (
    <Select value={value} onValueChange={(next) => onChange(next as TaskStatus)}>
      <SelectTrigger
        className={cn(
          "!h-5 w-10 justify-center rounded-full border-0 px-1.5 text-[10px] font-bold shadow-none ring-0 transition-colors [&>svg]:hidden",
          statusClass,
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="진행">진행</SelectItem>
        <SelectItem value="예정">예정</SelectItem>
        <SelectItem value="취소">취소</SelectItem>
        <SelectItem value="미정">미정</SelectItem>
        <SelectItem value="완료">완료</SelectItem>
      </SelectContent>
    </Select>
  )
}

function parseOwners(value: string): string[] {
  return parseListValue(value)
}

function joinOwners(values: string[]): string {
  return joinListValue(values)
}

function normalizeOwnerName(value: string): string {
  return value.trim().toLowerCase()
}

function parseDepartments(value: string): string[] {
  return parseListValue(value)
}

function joinDepartments(values: string[]): string {
  return joinListValue(values)
}

const multiSelectColorClasses = [
  "bg-blue-100 text-blue-700",
  "bg-emerald-100 text-emerald-700",
  "bg-amber-100 text-amber-700",
  "bg-rose-100 text-rose-700",
  "bg-violet-100 text-violet-700",
  "bg-cyan-100 text-cyan-700",
]

function getTokenColorClass(value: string) {
  const seed = Array.from(value).reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
  return multiSelectColorClasses[seed % multiSelectColorClasses.length]
}

function getOwnerTokenColorClass(value: string) {
  const normalized = value.trim()
  if (normalized === "대표님") return "bg-amber-500 text-amber-50"
  if (normalized === "외주") return "bg-purple-500 text-purple-50"
  return "bg-slate-100 text-slate-700"
}

function DepartmentMultiSelect({
  value,
  options,
  onChange,
}: {
  value: string
  options: string[]
  onChange: (value: string) => void
}) {
  const selected = parseDepartments(value)
  const allOptions = Array.from(new Set([...options, ...selected])).filter(Boolean)

  const toggleDepartment = (department: string) => {
    const selectedSet = new Set(selected)
    if (selectedSet.has(department)) selectedSet.delete(department)
    else selectedSet.add(department)
    onChange(joinDepartments(Array.from(selectedSet)))
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="h-7 w-full justify-between px-2 text-[11px] font-normal"
        >
          {selected.length > 0 ? (
            <span className="flex min-w-0 items-center gap-1 overflow-hidden">
              {selected.slice(0, 2).map((department) => (
                <span
                  key={department}
                  className={cn("max-w-[84px] truncate rounded-full px-1.5 py-0.5 text-[10px] font-semibold", getTokenColorClass(department))}
                >
                  {department}
                </span>
              ))}
              {selected.length > 2 && <span className="text-[10px] text-muted-foreground">+{selected.length - 2}</span>}
            </span>
          ) : (
            <span className="truncate">부서 선택</span>
          )}
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[240px] p-2">
        <div className="max-h-44 space-y-1 overflow-auto pr-1">
          {allOptions.map((department) => {
            const checked = selected.includes(department)
            return (
              <button
                key={department}
                type="button"
                onClick={() => toggleDepartment(department)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent"
              >
                <input type="checkbox" readOnly checked={checked} className="h-3.5 w-3.5" />
                <span className="truncate">{department}</span>
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function OwnerMultiSelect({
  value,
  options,
  deletableOptions = [],
  inactiveOptions = [],
  onDeleteOption,
  onChange,
}: {
  value: string
  options: string[]
  deletableOptions?: string[]
  inactiveOptions?: string[]
  onDeleteOption: (owner: string) => void
  onChange: (value: string) => void
}) {
  const [newOwner, setNewOwner] = useState("")
  const [selected, setSelected] = useState<string[]>(() => parseOwners(value))
  const inactiveOwnerSet = useMemo(
    () => new Set(inactiveOptions.map(normalizeOwnerName).filter(Boolean)),
    [inactiveOptions],
  )
  const selectableOptions = useMemo(
    () => options.filter((owner) => !inactiveOwnerSet.has(normalizeOwnerName(owner))),
    [inactiveOwnerSet, options],
  )
  const selectableSelected = useMemo(
    () => selected.filter((owner) => !inactiveOwnerSet.has(normalizeOwnerName(owner))),
    [inactiveOwnerSet, selected],
  )
  const deletableOwnerSet = useMemo(
    () => new Set(deletableOptions.map(normalizeOwnerName).filter(Boolean)),
    [deletableOptions],
  )
  const allOptions = useMemo(
    () => Array.from(new Set([...selectableOptions, ...selectableSelected])).filter(Boolean),
    [selectableOptions, selectableSelected],
  )

  useEffect(() => {
    setSelected(parseOwners(value))
  }, [value])

  const commitSelectedOwners = (owners: string[]) => {
    const nextSelected = parseOwners(joinOwners(owners))
    setSelected(nextSelected)
    onChange(joinOwners(nextSelected))
  }

  const toggleOwner = (owner: string) => {
    const selectedSet = new Set(selectableSelected)
    if (selectedSet.has(owner)) selectedSet.delete(owner)
    else if (inactiveOwnerSet.has(normalizeOwnerName(owner))) {
      toast.warning("퇴사자는 새 담당자로 추가할 수 없습니다.")
      return
    } else selectedSet.add(owner)
    commitSelectedOwners(Array.from(selectedSet))
  }

  const removeOwner = (owner: string) => {
    const selectedSet = new Set(selectableSelected)
    selectedSet.delete(owner)
    commitSelectedOwners(Array.from(selectedSet))
  }

  const addCustomOwner = () => {
    const trimmed = newOwner.trim()
    if (!trimmed) return
    if (inactiveOwnerSet.has(normalizeOwnerName(trimmed))) {
      toast.warning("퇴사자는 새 담당자로 추가할 수 없습니다.")
      setNewOwner("")
      return
    }
    commitSelectedOwners([...selectableSelected, trimmed])
    setNewOwner("")
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="h-7 w-full justify-between px-2 text-[11px] font-normal"
        >
          {selectableSelected.length > 0 ? (
            <span className="flex min-w-0 items-center gap-1 overflow-hidden">
              {selectableSelected.slice(0, 2).map((owner) => (
                <span
                  key={owner}
                  className={cn("max-w-[58px] truncate rounded-full px-1.5 py-0.5 text-[10px] font-semibold", getOwnerTokenColorClass(owner))}
                >
                  {owner}
                </span>
              ))}
              {selectableSelected.length > 2 && <span className="text-[10px] text-muted-foreground">+{selectableSelected.length - 2}</span>}
            </span>
          ) : (
            <span className="truncate">담당자 선택</span>
          )}
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[280px] p-2">
        <div className="mb-2 flex gap-1.5">
          <input
            value={newOwner}
            onChange={(e) => setNewOwner(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                addCustomOwner()
              }
            }}
            placeholder="직접 입력"
            className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs"
          />
          <Button type="button" size="sm" className="h-8 px-2 text-xs" onClick={addCustomOwner}>
            추가
          </Button>
        </div>
        <div className="max-h-44 space-y-1 overflow-auto pr-1">
          {allOptions.map((owner) => {
            const checked = selectableSelected.includes(owner)
            const deletable = deletableOwnerSet.has(normalizeOwnerName(owner))
            return (
              <div key={owner} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => toggleOwner(owner)}
                  className="flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent"
                >
                  <input type="checkbox" readOnly checked={checked} className="h-3.5 w-3.5" />
                  <span className="truncate">{owner}</span>
                </button>
                {deletable && (
                  <button
                    type="button"
                    onClick={() => {
                      if (checked) removeOwner(owner)
                      onDeleteOption(owner)
                    }}
                    className="h-7 shrink-0 rounded-md border border-border px-2 text-[10px] text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    title={`${owner} 옵션 삭제`}
                    aria-label={`${owner} 옵션 삭제`}
                  >
                    삭제
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
