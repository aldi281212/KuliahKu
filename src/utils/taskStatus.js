import {
  LOCAL_STATUS,
  SOURCES,
  SUBMISSION_CONFIRMATION,
  SUBMISSION_STATUS,
  isSubmittedStatus,
} from '../connectors/types.js';
import { getRelativeDeadlineInfo } from './date.js';

export function getEffectiveSubmissionConfirmation(task) {
  const stored = task?.submissionConfirmation;
  if (
    stored === SUBMISSION_CONFIRMATION.UNKNOWN ||
    stored === SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED ||
    stored === SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED
  ) {
    return stored;
  }
  // Legacy tasks without the local confirmation field:
  // submitted/graded are safe as already confirmed, draft/late are explicit choices.
  if (isSubmittedStatus(task?.submissionStatus)) {
    return SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED;
  }
  if (
    task?.submissionStatus === SUBMISSION_STATUS.DRAFT ||
    task?.submissionStatus === SUBMISSION_STATUS.LATE
  ) {
    return SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED;
  }
  return SUBMISSION_CONFIRMATION.UNKNOWN;
}

/**
 * Calendar exports never carry submission state. An overdue calendar task is
 * "needs confirmation" until the user explicitly confirms submitted or not.
 */
export function needsSubmissionConfirmation(task, now = new Date()) {
  if (task?.source !== SOURCES.CALENDAR) return false;
  if (isSubmittedStatus(task?.submissionStatus)) return false;
  if (
    task?.submissionStatus === SUBMISSION_STATUS.DRAFT ||
    task?.submissionStatus === SUBMISSION_STATUS.LATE
  ) {
    return false;
  }
  if (getEffectiveSubmissionConfirmation(task) !== SUBMISSION_CONFIRMATION.UNKNOWN) {
    return false;
  }
  return getRelativeDeadlineInfo(task?.dueAt, now).isOverdue;
}

/**
 * Returns one concise human-readable status label and semantic badge variant
 * derived strictly from existing `localStatus`, `submissionStatus`, and `dueAt`.
 */
export function getTaskSummaryStatus(task, now = new Date()) {
  if (task?.submissionStatus === SUBMISSION_STATUS.GRADED) {
    return { key: 'graded', label: 'Sudah dinilai', variant: 'badge-success' };
  }
  if (task?.submissionStatus === SUBMISSION_STATUS.SUBMITTED) {
    return { key: 'submitted', label: 'Sudah terkirim', variant: 'badge-success' };
  }
  if (needsSubmissionConfirmation(task, now)) {
    return {
      key: 'needs_confirmation',
      label: 'Perlu konfirmasi',
      variant: 'badge-warning',
    };
  }

  const rel = getRelativeDeadlineInfo(task?.dueAt, now);
  if (rel.isOverdue || task?.submissionStatus === SUBMISSION_STATUS.LATE) {
    return { key: 'overdue', label: 'Terlambat', variant: 'badge-danger' };
  }
  if (task?.localStatus === LOCAL_STATUS.DONE) {
    return {
      key: 'done_unsubmitted',
      label: 'Sudah dikerjakan, belum terkirim',
      variant: 'badge-warning',
    };
  }
  if (task?.submissionStatus === SUBMISSION_STATUS.DRAFT) {
    return { key: 'draft', label: 'Draft', variant: 'badge-warning' };
  }
  return { key: 'not_done', label: 'Belum dikerjakan', variant: 'badge-neutral' };
}

/**
 * Explicit confirmation buttons in the detail panel.
 * Graded tasks are final and cannot be downgraded from these buttons.
 */
export function confirmTaskSubmitted(task) {
  if (task?.submissionStatus === SUBMISSION_STATUS.GRADED) return null;
  return {
    submissionStatus: SUBMISSION_STATUS.SUBMITTED,
    localStatus: LOCAL_STATUS.DONE,
    submissionConfirmation: SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED,
  };
}

export function confirmTaskNotSubmitted(task) {
  if (task?.submissionStatus === SUBMISSION_STATUS.GRADED) return null;
  return {
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    submissionConfirmation: SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED,
  };
}

/**
 * Quick local-done toggle used by task cards.
 * - Checking sets `localStatus` to `done`.
 * - Unchecking sets `localStatus` back to `not_started`,
 *   UNLESS the task is already `submitted`/`graded` (locked: return null).
 */
export function toggleTaskDone(task, checked) {
  if (checked) {
    return { localStatus: LOCAL_STATUS.DONE };
  }
  if (isSubmittedStatus(task?.submissionStatus)) {
    return null;
  }
  return { localStatus: LOCAL_STATUS.NOT_STARTED };
}

/**
 * Manual submission-status toggle used by status logic.
 * - Checking sets `submissionStatus = 'submitted'` AND `localStatus = 'done'`.
 * - Unchecking sets `submissionStatus = 'not_submitted'`, keeping `localStatus` intact
 *   so the user does not lose their local done progress.
 */
export function toggleTaskSubmitted(task, checked) {
  if (task?.submissionStatus === SUBMISSION_STATUS.GRADED) return null;
  if (checked) {
    return {
      submissionStatus: SUBMISSION_STATUS.SUBMITTED,
      localStatus: LOCAL_STATUS.DONE,
      submissionConfirmation: SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED,
    };
  }
  return {
    submissionStatus: SUBMISSION_STATUS.NOT_SUBMITTED,
    submissionConfirmation: SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED,
  };
}

/**
 * Updates subtask checklist and keeps `localStatus` synchronized:
 * - All subtasks checked -> `localStatus = 'done'` (never changes `submissionStatus`).
 * - Some subtasks checked -> `localStatus = 'in_progress'` (unless already submitted/graded).
 * - Zero subtasks checked -> `localStatus = 'not_started'` (unless already submitted/graded).
 * - Empty checklist -> leaves `localStatus` untouched (manual control).
 */
export function applySubtaskChecklistChange(task, nextChecklist) {
  const safeList = Array.isArray(nextChecklist) ? nextChecklist : [];
  if (safeList.length === 0) {
    return { checklist: safeList };
  }

  const doneCount = safeList.filter((item) => item.done).length;
  const submitted = isSubmittedStatus(task?.submissionStatus);

  if (doneCount === safeList.length) {
    return { checklist: safeList, localStatus: LOCAL_STATUS.DONE };
  }
  if (submitted) {
    // Do not downgrade localStatus while task is still marked submitted/graded
    return { checklist: safeList };
  }
  if (doneCount > 0) {
    return { checklist: safeList, localStatus: LOCAL_STATUS.IN_PROGRESS };
  }
  return { checklist: safeList, localStatus: LOCAL_STATUS.NOT_STARTED };
}
