import React from 'react';
import {
  LOCAL_STATUS,
  PRIORITY,
  SOURCES,
  SOURCE_LABELS,
  isSubmittedStatus,
} from '../connectors/types';
import {
  formatShortRemaining,
  formatWIBDateTime,
  getRelativeDeadlineInfo,
} from '../utils/date';
import { getTaskSummaryStatus } from '../utils/taskStatus';

export function TaskRow({
  task,
  onSelect,
  onToggleDone,
  showTermBadge = false,
}) {
  const rel = getRelativeDeadlineInfo(task.dueAt);
  const submitted = isSubmittedStatus(task.submissionStatus);
  const isDone = task.localStatus === LOCAL_STATUS.DONE;
  const summaryStatus = getTaskSummaryStatus(task);
  const shortRemaining = submitted ? '' : formatShortRemaining(task.dueAt);

  const remainingClass = submitted
    ? 'normal'
    : rel.isOverdue
      ? 'overdue'
      : rel.isDueSoon24h
        ? 'soon'
        : 'normal';

  const showSourceText =
    task.source === SOURCES.CALENDAR || task.source === SOURCES.MANUAL;

  return (
    <div
      className={`task-row ${task.hidden ? 'is-hidden' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`Buka detail tugas ${task.title} — ${task.courseName}`}
      onClick={() => onSelect(task)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(task);
        }
      }}
    >
      <div className="task-row-layout">
        {onToggleDone && (
          <div
            className="task-quick-check"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={isDone}
              disabled={submitted}
              aria-label={`Tandai ${task.title} sudah dikerjakan`}
              title={
                submitted
                  ? 'Sudah terkirim di Scalsa'
                  : isDone
                    ? 'Tandai belum dikerjakan'
                    : 'Tandai sudah dikerjakan'
              }
              onChange={(e) => onToggleDone(task, e.target.checked)}
            />
          </div>
        )}

        <div className="task-row-content">
          <div className="task-row-top">
            <div className="task-row-main">
              <div className="task-course">
                <span>{task.courseName}</span>
                {showSourceText && (
                  <span className="task-source-text">
                    · {SOURCE_LABELS[task.source]}
                  </span>
                )}
                {showTermBadge && (
                  <span className="task-source-text">· {task.academicTerm}</span>
                )}
              </div>
              <h4 className={`task-title ${submitted ? 'is-submitted' : ''}`}>
                {task.title}
              </h4>
            </div>

            <div className="task-deadline-box">
              <span className="task-deadline-date">
                {formatWIBDateTime(task.dueAt)}
              </span>
              {shortRemaining && (
                <span className={`task-remaining ${remainingClass}`}>
                  {shortRemaining}
                </span>
              )}
            </div>
          </div>

          <div className="task-badges-row">
            <div className="badge-group">
              <span className={`badge ${summaryStatus.variant}`}>
                <span className="badge-dot" aria-hidden="true" />
                {summaryStatus.label}
              </span>
              {task.priority === PRIORITY.HIGH && (
                <span className="badge badge-danger">Prioritas tinggi</span>
              )}
              {task.isSample && (
                <span className="task-subtle-flag">Data contoh</span>
              )}
              {task.archived && (
                <span className="task-subtle-flag">Arsip</span>
              )}
              {task.hidden && (
                <span className="task-subtle-flag">Disembunyikan</span>
              )}
              {task.missingInLastSync && (
                <span className="task-subtle-flag is-warn">
                  Tidak terlihat di sinkron terakhir
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
