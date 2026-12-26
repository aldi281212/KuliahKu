import React from 'react';
import {
  LOCAL_STATUS,
  LOCAL_STATUS_LABELS,
  PRIORITY,
  PRIORITY_LABELS,
  SOURCES,
  SOURCE_LABELS,
  SUBMISSION_STATUS,
  SUBMISSION_STATUS_LABELS,
  isDoneLocallyButUnsubmitted,
} from '../connectors/types';

export function LocalStatusBadge({ status }) {
  const variant =
    status === LOCAL_STATUS.DONE
      ? 'badge-info'
      : status === LOCAL_STATUS.IN_PROGRESS
        ? 'badge-accent'
        : 'badge-neutral';
  return (
    <span className={`badge ${variant}`} title="Status pengerjaan pribadi">
      <span className="badge-dot" aria-hidden="true" />
      Pribadi: {LOCAL_STATUS_LABELS[status] || status}
    </span>
  );
}

export function SubmissionStatusBadge({ status }) {
  const variant =
    status === SUBMISSION_STATUS.SUBMITTED || status === SUBMISSION_STATUS.GRADED
      ? 'badge-success'
      : status === SUBMISSION_STATUS.DRAFT
        ? 'badge-warning'
        : status === SUBMISSION_STATUS.LATE
          ? 'badge-danger'
          : 'badge-neutral';
  return (
    <span className={`badge ${variant}`} title="Status pengumpulan di Scalsa">
      <span className="badge-dot" aria-hidden="true" />
      Scalsa: {SUBMISSION_STATUS_LABELS[status] || status}
    </span>
  );
}

export function PriorityBadge({ priority }) {
  const variant =
    priority === PRIORITY.HIGH
      ? 'badge-danger'
      : priority === PRIORITY.MEDIUM
        ? 'badge-warning'
        : 'badge-neutral';
  return (
    <span className={`badge ${variant}`} title="Prioritas pribadi">
      Prioritas: {PRIORITY_LABELS[priority] || priority}
    </span>
  );
}

export function SourceBadge({ source }) {
  const variant =
    source === SOURCES.SCALSA
      ? 'badge-accent'
      : source === SOURCES.CALENDAR
        ? 'badge-info'
        : 'badge-neutral';
  return (
    <span className={`badge ${variant}`} title="Sumber data tugas">
      {SOURCE_LABELS[source] || source}
    </span>
  );
}

export function TaskFlagBadges({ task }) {
  return (
    <>
      {task.isSample && (
        <span className="badge badge-sample">Data contoh</span>
      )}
      {isDoneLocallyButUnsubmitted(task) && (
        <span
          className="badge badge-warning"
          title="Sudah selesai dikerjakan di lokal tetapi belum terkirim di Scalsa"
        >
          Belum diunggah ke Scalsa
        </span>
      )}
      {task.archived && (
        <span className="badge badge-neutral">Arsip</span>
      )}
      {task.missingInLastSync && (
        <span
          className="badge badge-warning"
          title="Event ini tidak ditemukan pada sinkronisasi/impor terbaru dan tidak dihapus otomatis"
        >
          Tidak terlihat pada sinkronisasi terakhir
        </span>
      )}
      {task.hidden && (
        <span className="badge badge-neutral">Disembunyikan</span>
      )}
    </>
  );
}
