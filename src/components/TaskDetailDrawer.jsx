import React, { useEffect, useState } from 'react';
import {
  PRIORITY,
  PRIORITY_LABELS,
  SOURCES,
  SOURCE_LABELS,
  SUBMISSION_STATUS,
  SUBMISSION_STATUS_LABELS,
  SUBMISSION_CONFIRMATION,
  isSubmittedStatus,
  LOCAL_STATUS,
} from '../connectors/types';
import {
  formatReadableDeadline,
  formatShortRemaining,
  formatWIBShortDate,
  getRelativeDeadlineInfo,
} from '../utils/date';
import {
  applySubtaskChecklistChange,
  confirmTaskNotSubmitted,
  confirmTaskSubmitted,
  getEffectiveSubmissionConfirmation,
  getTaskSummaryStatus,
} from '../utils/taskStatus';
import {
  ChevronRightIcon,
  CloseIcon,
  EditIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  TrashIcon,
} from './Icons';

export function TaskDetailDrawer({
  task,
  knownTerms,
  onClose,
  onUpdateTask,
  onEditManual,
  onRequestDeleteManual,
}) {
  const [showMore, setShowMore] = useState(false);
  const [newSubtaskText, setNewSubtaskText] = useState('');
  const [termDraft, setTermDraft] = useState('');

  useEffect(() => {
    setShowMore(false);
    setNewSubtaskText('');
    setTermDraft(task?.academicTerm || '');
  }, [task?.id]);

  useEffect(() => {
    setTermDraft(task?.academicTerm || '');
  }, [task?.academicTerm]);

  useEffect(() => {
    if (!task) return undefined;
    const handleEsc = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [task, onClose]);

  if (!task) return null;

  const isManual = task.source === SOURCES.MANUAL;
  const isCalendar = task.source === SOURCES.CALENDAR;
  const canEditSubmissionStatus = isManual || isCalendar;

  const isSubmitted = isSubmittedStatus(task.submissionStatus);
  const isGraded = task.submissionStatus === SUBMISSION_STATUS.GRADED;
  const showSubmissionChoice = isCalendar && !isGraded;
  const effectiveConfirmation = getEffectiveSubmissionConfirmation(task);
  const submittedSelected =
    effectiveConfirmation === SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED;
  const notSubmittedSelected =
    effectiveConfirmation === SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED;
  const summaryStatus = getTaskSummaryStatus(task);
  const rel = getRelativeDeadlineInfo(task.dueAt);
  const shortRemaining = isSubmitted
    ? task.submissionStatus === SUBMISSION_STATUS.GRADED && task.grade
      ? `Nilai: ${task.grade}`
      : ''
    : formatShortRemaining(task.dueAt);

  const remainingClass =
    !isSubmitted && rel.isOverdue
      ? 'overdue'
      : !isSubmitted && rel.isDueSoon24h
        ? 'soon'
        : 'normal';

  const termSuggestions = Array.from(
    new Set([task.academicTerm, ...(knownTerms || [])].filter(Boolean))
  );

  const commitTermDraft = () => {
    const cleaned = termDraft.trim();
    if (!cleaned) {
      setTermDraft(task.academicTerm || '');
      return;
    }
    if (cleaned !== task.academicTerm) {
      onUpdateTask(task.id, { academicTerm: cleaned });
    }
  };

  const handleAddSubtask = (e) => {
    e.preventDefault();
    const text = newSubtaskText.trim();
    if (!text) return;
    const nextChecklist = [
      ...(Array.isArray(task.checklist) ? task.checklist : []),
      {
        id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text,
        done: false,
      },
    ];
    onUpdateTask(task.id, applySubtaskChecklistChange(task, nextChecklist));
    setNewSubtaskText('');
  };

  const handleToggleSubtask = (subId) => {
    const nextChecklist = (task.checklist || []).map((item) =>
      item.id === subId ? { ...item, done: !item.done } : item
    );
    onUpdateTask(task.id, applySubtaskChecklistChange(task, nextChecklist));
  };

  const handleDeleteSubtask = (subId) => {
    const nextChecklist = (task.checklist || []).filter((item) => item.id !== subId);
    onUpdateTask(task.id, applySubtaskChecklistChange(task, nextChecklist));
  };

  const checklistTotal = (task.checklist || []).length;
  const checklistDone = (task.checklist || []).filter((i) => i.done).length;

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-drawer-title"
      onClick={onClose}
    >
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        {/* Header: Course + Source + Title */}
        <div className="modal-header">
          <div style={{ minWidth: 0 }}>
            <div className="detail-eyebrow">
              <span>{task.courseName}</span>
              <span aria-hidden="true">·</span>
              <span className="muted">{SOURCE_LABELS[task.source] || task.source}</span>
              {task.isSample && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="detail-sample-tag">Data contoh</span>
                </>
              )}
            </div>
            <h2 id="detail-drawer-title" className="detail-title">
              {task.title}
            </h2>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Tutup detail tugas"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        {/* Core Simple View */}
        <div className="modal-body detail-body">
          {/* Deadline + Single Summary Status */}
          <div className="detail-hero">
            <div className="detail-deadline-block">
              <div className="detail-deadline-main">
                {formatReadableDeadline(task.dueAt)}
              </div>
              {shortRemaining && (
                <div className={`detail-deadline-sub ${remainingClass}`}>
                  {shortRemaining}
                </div>
              )}
            </div>

            <span className={`badge ${summaryStatus.variant} detail-summary-badge`}>
              <span className="badge-dot" aria-hidden="true" />
              {summaryStatus.label}
            </span>
          </div>

          {showSubmissionChoice && (
            <div
              className="confirm-prompt"
              role="group"
              aria-label="Konfirmasi pengiriman ke Scalsa"
            >
              <p className="confirm-prompt-title">Sudah dikirim ke Scalsa?</p>
              <div className="confirm-actions">
                <button
                  type="button"
                  className={`btn btn-sm btn-primary confirm-choice ${
                    submittedSelected ? 'is-selected active' : ''
                  }`}
                  aria-pressed={submittedSelected}
                  onClick={() => {
                    const patch = confirmTaskSubmitted(task);
                    if (patch) onUpdateTask(task.id, patch);
                  }}
                >
                  Sudah terkirim
                </button>
                <button
                  type="button"
                  className={`btn btn-sm btn-secondary confirm-choice ${
                    notSubmittedSelected ? 'is-selected active' : ''
                  }`}
                  aria-pressed={notSubmittedSelected}
                  onClick={() => {
                    const patch = confirmTaskNotSubmitted(task);
                    if (patch) onUpdateTask(task.id, patch);
                  }}
                >
                  Belum terkirim
                </button>
              </div>
            </div>
          )}

          {/* Open Scalsa button ONLY when safe URL is available */}
          {task.url && (
            <a
              href={task.url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary"
              style={{ alignSelf: 'flex-start' }}
            >
              Buka Scalsa
              <ExternalLinkIcon size={14} />
            </a>
          )}

          {/* Collapsible Advanced Section */}
          <div className="detail-more-section">
            <button
              type="button"
              className="detail-more-toggle"
              aria-expanded={showMore}
              aria-controls="detail-more-panel"
              onClick={() => setShowMore((v) => !v)}
            >
              <span>Detail lainnya</span>
              <span className="detail-more-meta">
                {checklistTotal > 0 && `Subtugas ${checklistDone}/${checklistTotal}`}
                <ChevronRightIcon
                  size={16}
                  className={showMore ? 'detail-chevron open' : 'detail-chevron'}
                />
              </span>
            </button>

            {showMore && (
              <div id="detail-more-panel" className="detail-more-content">
                {task.description && (
                  <div className="stack-sm">
                    <span className="field-label">Deskripsi tugas</span>
                    <p className="text-sm detail-description">{task.description}</p>
                  </div>
                )}

                {(task.openAt || task.grade || task.feedback) && (
                  <div className="detail-meta-grid">
                    {task.openAt && (
                      <div className="detail-meta-item">
                        <span className="detail-meta-label">Tanggal dibuka</span>
                        <span className="detail-meta-value">
                          {formatWIBShortDate(task.openAt)}
                        </span>
                      </div>
                    )}
                    {task.grade && (
                      <div className="detail-meta-item">
                        <span className="detail-meta-label">Nilai</span>
                        <span className="detail-meta-value">{task.grade}</span>
                      </div>
                    )}
                    {task.feedback && (
                      <div className="detail-meta-item" style={{ gridColumn: '1 / -1' }}>
                        <span className="detail-meta-label">Feedback</span>
                        <span className="text-sm">{task.feedback}</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="two-col-form">
                  <div className="field">
                    <label htmlFor="detail-priority" className="field-label">
                      Prioritas
                    </label>
                    <select
                      id="detail-priority"
                      className="select"
                      value={task.priority}
                      onChange={(e) =>
                        onUpdateTask(task.id, { priority: e.target.value })
                      }
                    >
                      {Object.values(PRIORITY).map((val) => (
                        <option key={val} value={val}>
                          {PRIORITY_LABELS[val]}
                        </option>
                      ))}
                    </select>
                  </div>

                  {canEditSubmissionStatus && !isGraded ? (
                    <div className="field">
                      <label htmlFor="detail-substatus" className="field-label">
                        Status pengumpulan lengkap
                      </label>
                      <select
                        id="detail-substatus"
                        className="select"
                        value={task.submissionStatus}
                        onChange={(e) => {
                          const nextStatus = e.target.value;
                          const patch = isSubmittedStatus(nextStatus)
                            ? {
                                submissionStatus: nextStatus,
                                localStatus: LOCAL_STATUS.DONE,
                                submissionConfirmation:
                                  SUBMISSION_CONFIRMATION.CONFIRMED_SUBMITTED,
                              }
                            : {
                                submissionStatus: nextStatus,
                                submissionConfirmation:
                                  SUBMISSION_CONFIRMATION.CONFIRMED_NOT_SUBMITTED,
                              };
                          onUpdateTask(task.id, patch);
                        }}
                      >
                        {Object.values(SUBMISSION_STATUS).map((val) => (
                          <option key={val} value={val}>
                            {SUBMISSION_STATUS_LABELS[val]}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="field">
                      <span className="field-label">Status pengumpulan</span>
                      <div className="detail-readonly-value">
                        {SUBMISSION_STATUS_LABELS[task.submissionStatus]}
                      </div>
                    </div>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="detail-notes" className="field-label">
                    Catatan pribadi
                  </label>
                  <textarea
                    id="detail-notes"
                    className="textarea"
                    placeholder="Tulis progres atau pengingat singkat..."
                    value={task.notes || ''}
                    onChange={(e) => onUpdateTask(task.id, { notes: e.target.value })}
                  />
                </div>

                {/* Checklist subtugas */}
                <div className="stack-sm">
                  <span className="field-label">
                    Checklist subtugas ({checklistDone}/{checklistTotal})
                  </span>

                  {checklistTotal > 0 && (
                    <div className="checklist">
                      {task.checklist.map((item) => (
                        <div
                          key={item.id}
                          className={`checklist-item ${item.done ? 'done' : ''}`}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Tandai subtugas ${item.text}`}
                            checked={item.done}
                            onChange={() => handleToggleSubtask(item.id)}
                          />
                          <span>{item.text}</span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            aria-label={`Hapus subtugas ${item.text}`}
                            onClick={() => handleDeleteSubtask(item.id)}
                          >
                            <TrashIcon size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <form onSubmit={handleAddSubtask} className="checklist-add-row">
                    <input
                      type="text"
                      className="input"
                      placeholder="Tambah subtugas..."
                      aria-label="Tambah subtugas baru"
                      value={newSubtaskText}
                      onChange={(e) => setNewSubtaskText(e.target.value)}
                    />
                    <button type="submit" className="btn btn-secondary">
                      <PlusIcon size={14} />
                      Tambah
                    </button>
                  </form>
                </div>

                <div className="divider" />

                <div className="two-col-form" style={{ alignItems: 'end' }}>
                  <div className="field">
                    <label htmlFor="detail-term" className="field-label">
                      Label semester / periode
                    </label>
                    <input
                      id="detail-term"
                      list="detail-term-options"
                      className="input"
                      value={termDraft}
                      onChange={(e) => setTermDraft(e.target.value)}
                      onBlur={commitTermDraft}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitTermDraft();
                          e.currentTarget.blur();
                        }
                      }}
                    />
                    <datalist id="detail-term-options">
                      {termSuggestions.map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                  </div>

                  <div className="field" style={{ paddingBottom: 7 }}>
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={Boolean(task.archived)}
                        onChange={(e) =>
                          onUpdateTask(task.id, { archived: e.target.checked })
                        }
                      />
                      Tandai sebagai arsip semester lama
                    </label>
                  </div>
                </div>

                <div className="detail-more-actions">
                  {isManual ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onEditManual(task)}
                      >
                        <EditIcon size={14} />
                        Ubah tugas manual
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        onClick={() => onRequestDeleteManual(task)}
                      >
                        <TrashIcon size={14} />
                        Hapus tugas
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onUpdateTask(task.id, { hidden: !task.hidden })}
                    >
                      {task.hidden ? (
                        <>
                          <EyeIcon size={14} />
                          Tampilkan kembali
                        </>
                      ) : (
                        <>
                          <EyeOffIcon size={14} />
                          Sembunyikan lokal
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
}
