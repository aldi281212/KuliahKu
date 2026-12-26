import {
  LOCAL_STATUS,
  isDoneLocallyButUnsubmitted,
  isSubmittedStatus,
} from '../connectors/types.js';
import { isAttendanceLikeTask } from './attendance.js';
import { taskMatchesCalendarScope } from './calendarGeneration.js';
import { getRelativeDeadlineInfo } from './date.js';
import { needsSubmissionConfirmation } from './taskStatus.js';

export const TASK_SIMPLE_TABS = [
  { key: 'all', label: 'Semua' },
  { key: 'not_done', label: 'Belum selesai' },
  { key: 'submitted', label: 'Sudah terkirim' },
  { key: 'confirm', label: 'Perlu Konfirmasi' },
];

/**
 * Pure filter matcher used by the Semua Tugas list view.
 */
export function taskMatchesFilters(task, filters, now = new Date(), options = {}) {
  if (!task || isAttendanceLikeTask(task)) return false;
  if (!filters.showHidden && task.hidden) return false;
  const activeGenerationId =
    options.activeCalendarGenerationId ||
    filters.activeCalendarGenerationId ||
    null;
  if (filters.calendarScope === 'active' || filters.calendarScope === 'archive') {
    if (!taskMatchesCalendarScope(task, filters.calendarScope, activeGenerationId)) {
      return false;
    }
  } else if (
    filters.term &&
    filters.term !== 'all' &&
    task.academicTerm !== filters.term
  ) {
    // Compatibility for older callers that still pass the legacy term filter.
    return false;
  }
  if (filters.course !== 'all' && task.courseName !== filters.course) return false;
  if (filters.localStatus !== 'all' && task.localStatus !== filters.localStatus) {
    return false;
  }
  if (
    filters.submissionStatus !== 'all' &&
    task.submissionStatus !== filters.submissionStatus
  ) {
    return false;
  }

  const q = (filters.search || '').trim().toLowerCase();
  if (q) {
    const matchTitle = task.title.toLowerCase().includes(q);
    const matchCourse = task.courseName.toLowerCase().includes(q);
    if (!matchTitle && !matchCourse) return false;
  }

  if (filters.range !== 'all') {
    const rel = getRelativeDeadlineInfo(task.dueAt, now);
    const submitted = isSubmittedStatus(task.submissionStatus);
    if (filters.range === 'not_done' && submitted) return false;
    if (filters.range === 'today' && !rel.isDueToday) return false;
    if (filters.range === 'week' && (!rel.isDueNext7Days || submitted)) return false;
    if (filters.range === 'confirm' && !needsSubmissionConfirmation(task, now)) {
      return false;
    }
    if (filters.range === 'overdue' && (!rel.isOverdue || submitted)) return false;
    if (filters.range === 'submitted' && !submitted) return false;
  }

  return true;
}

/**
 * Pure dashboard counters for active, non-hidden, non-archived tasks.
 */
export function computeDashboardStats(activeTasks, now = new Date()) {
  let dueToday = 0;
  let dueNext7Days = 0;
  let notStarted = 0;
  let inProgress = 0;
  let submitted = 0;
  let overdueUnsubmitted = 0;
  let needsConfirmation = 0;
  let overdueConfirmed = 0;
  let doneButUnsubmitted = 0;

  for (const task of activeTasks) {
    if (isAttendanceLikeTask(task)) continue;
    const rel = getRelativeDeadlineInfo(task.dueAt, now);
    const isSubmitted = isSubmittedStatus(task.submissionStatus);
    const needsConfirm = needsSubmissionConfirmation(task, now);

    if (rel.isDueToday) dueToday += 1;
    if (rel.isDueNext7Days && !isSubmitted) dueNext7Days += 1;
    if (task.localStatus === LOCAL_STATUS.NOT_STARTED) notStarted += 1;
    if (task.localStatus === LOCAL_STATUS.IN_PROGRESS) inProgress += 1;
    if (isSubmitted) submitted += 1;
    if (needsConfirm) needsConfirmation += 1;
    if (rel.isOverdue && !isSubmitted) {
      overdueUnsubmitted += 1;
      if (!needsConfirm) overdueConfirmed += 1;
    }
    if (isDoneLocallyButUnsubmitted(task)) doneButUnsubmitted += 1;
  }

  return {
    dueToday,
    dueNext7Days,
    notStarted,
    inProgress,
    submitted,
    overdueUnsubmitted,
    needsConfirmation,
    overdueConfirmed,
    doneButUnsubmitted,
  };
}

export function getDashboardAttentionCard(stats) {
  if (stats.needsConfirmation > 0 && stats.overdueConfirmed === 0) {
    return {
      label: 'Perlu Konfirmasi',
      value: stats.needsConfirmation,
      hint: 'Deadline lewat, cek sudah terkirim atau belum',
      variant: 'kpi-warning',
      range: 'confirm',
    };
  }
  if (stats.needsConfirmation > 0 && stats.overdueConfirmed > 0) {
    return {
      label: 'Perlu Perhatian',
      value: stats.needsConfirmation + stats.overdueConfirmed,
      hint: `${stats.needsConfirmation} perlu konfirmasi · ${stats.overdueConfirmed} terlambat`,
      variant: 'kpi-warning',
      range: 'overdue',
    };
  }
  return {
    label: 'Terlambat Belum Terkirim',
    value: stats.overdueConfirmed,
    hint: 'Melewati deadline',
    variant: stats.overdueConfirmed > 0 ? 'kpi-danger' : '',
    range: 'overdue',
  };
}
