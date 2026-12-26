import React, { useEffect, useState } from 'react';
import {
  LOCAL_STATUS,
  LOCAL_STATUS_LABELS,
  PRIORITY,
  PRIORITY_LABELS,
  SUBMISSION_STATUS,
  SUBMISSION_STATUS_LABELS,
} from '../connectors/types';
import { isoToWIBInputValue, wibInputValueToIso } from '../utils/date';
import { sanitizeExternalUrl } from '../utils/urlSecurity';
import { CloseIcon } from './Icons';

export function ManualTaskModal({
  isOpen,
  initialTask,
  activeTerm,
  courseSuggestions,
  knownTerms,
  onClose,
  onSave,
}) {
  const isEditing = Boolean(initialTask);

  const [courseName, setCourseName] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [academicTerm, setAcademicTerm] = useState(activeTerm);
  const [openAtInput, setOpenAtInput] = useState('');
  const [dueAtInput, setDueAtInput] = useState('');
  const [url, setUrl] = useState('');
  const [localStatus, setLocalStatus] = useState(LOCAL_STATUS.NOT_STARTED);
  const [submissionStatus, setSubmissionStatus] = useState(SUBMISSION_STATUS.NOT_SUBMITTED);
  const [priority, setPriority] = useState(PRIORITY.MEDIUM);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (initialTask) {
      setCourseName(initialTask.courseName || '');
      setTitle(initialTask.title || '');
      setDescription(initialTask.description || '');
      setAcademicTerm(initialTask.academicTerm || activeTerm);
      setOpenAtInput(isoToWIBInputValue(initialTask.openAt));
      setDueAtInput(isoToWIBInputValue(initialTask.dueAt));
      setUrl(initialTask.url || '');
      setLocalStatus(initialTask.localStatus || LOCAL_STATUS.NOT_STARTED);
      setSubmissionStatus(
        initialTask.submissionStatus || SUBMISSION_STATUS.NOT_SUBMITTED
      );
      setPriority(initialTask.priority || PRIORITY.MEDIUM);
      setNotes(initialTask.notes || '');
    } else {
      setCourseName('');
      setTitle('');
      setDescription('');
      setAcademicTerm(activeTerm);
      setOpenAtInput('');
      setDueAtInput('');
      setUrl('');
      setLocalStatus(LOCAL_STATUS.NOT_STARTED);
      setSubmissionStatus(SUBMISSION_STATUS.NOT_SUBMITTED);
      setPriority(PRIORITY.MEDIUM);
      setNotes('');
    }
    setError('');
  }, [isOpen, initialTask, activeTerm]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleEsc = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanCourse = courseName.trim();
    const cleanTitle = title.trim();

    if (!cleanCourse || !cleanTitle) {
      setError('Mata kuliah dan judul tugas wajib diisi.');
      return;
    }

    let safeUrl = null;
    if (url.trim()) {
      safeUrl = sanitizeExternalUrl(url.trim());
      if (!safeUrl) {
        setError(
          'Tautan harus berupa URL http(s) yang valid dan tidak boleh mengandung export_execute.php, kredensial URL, atau parameter token/password.'
        );
        return;
      }
    }

    onSave({
      id: initialTask?.id,
      courseName: cleanCourse,
      title: cleanTitle,
      description: description.trim(),
      academicTerm: academicTerm.trim() || activeTerm,
      openAt: wibInputValueToIso(openAtInput),
      dueAt: wibInputValueToIso(dueAtInput),
      url: safeUrl,
      localStatus,
      submissionStatus,
      priority,
      notes,
    });
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-task-modal-title"
      onClick={onClose}
    >
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id="manual-task-modal-title" className="modal-title">
            {isEditing ? 'Ubah Tugas Manual' : 'Tambah Tugas Manual'}
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Tutup form tugas manual"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div className="modal-body">
            {error && (
              <div className="notice-banner notice-danger" role="alert">
                {error}
              </div>
            )}

            <div className="two-col-form">
              <div className="field">
                <label htmlFor="manual-course" className="field-label">
                  Mata Kuliah *
                </label>
                <input
                  id="manual-course"
                  list="manual-course-list"
                  type="text"
                  className="input"
                  placeholder="Mis. Sistem Operasi"
                  value={courseName}
                  onChange={(e) => setCourseName(e.target.value)}
                  required
                />
                <datalist id="manual-course-list">
                  {courseSuggestions.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>

              <div className="field">
                <label htmlFor="manual-term" className="field-label">
                  Semester / Periode
                </label>
                <input
                  id="manual-term"
                  list="manual-term-list"
                  type="text"
                  className="input"
                  value={academicTerm}
                  onChange={(e) => setAcademicTerm(e.target.value)}
                />
                <datalist id="manual-term-list">
                  {knownTerms.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="field">
              <label htmlFor="manual-title" className="field-label">
                Judul Tugas *
              </label>
              <input
                id="manual-title"
                type="text"
                className="input"
                placeholder="Mis. Ringkasan Bab 4 Sinkronisasi Proses"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="manual-desc" className="field-label">
                Deskripsi / Instruksi ringkas
              </label>
              <textarea
                id="manual-desc"
                className="textarea"
                placeholder="Opsional..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="two-col-form">
              <div className="field">
                <label htmlFor="manual-open" className="field-label">
                  Tanggal Dibuka (WIB, opsional)
                </label>
                <input
                  id="manual-open"
                  type="datetime-local"
                  className="input"
                  value={openAtInput}
                  onChange={(e) => setOpenAtInput(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="manual-due" className="field-label">
                  Deadline (WIB, opsional)
                </label>
                <input
                  id="manual-due"
                  type="datetime-local"
                  className="input"
                  value={dueAtInput}
                  onChange={(e) => setDueAtInput(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="manual-url" className="field-label">
                Tautan Tugas (opsional)
              </label>
              <input
                id="manual-url"
                type="url"
                className="input"
                placeholder="https://..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>

            <div className="two-col-form">
              <div className="field">
                <label htmlFor="manual-local-status" className="field-label">
                  Status Pribadi
                </label>
                <select
                  id="manual-local-status"
                  className="select"
                  value={localStatus}
                  onChange={(e) => setLocalStatus(e.target.value)}
                >
                  {Object.values(LOCAL_STATUS).map((v) => (
                    <option key={v} value={v}>
                      {LOCAL_STATUS_LABELS[v]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="manual-priority" className="field-label">
                  Prioritas
                </label>
                <select
                  id="manual-priority"
                  className="select"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                >
                  {Object.values(PRIORITY).map((v) => (
                    <option key={v} value={v}>
                      {PRIORITY_LABELS[v]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="manual-submission-status" className="field-label">
                Status Scalsa
              </label>
              <select
                id="manual-submission-status"
                className="select"
                value={submissionStatus}
                onChange={(e) => setSubmissionStatus(e.target.value)}
              >
                {Object.values(SUBMISSION_STATUS).map((v) => (
                  <option key={v} value={v}>
                    {SUBMISSION_STATUS_LABELS[v]}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="manual-notes" className="field-label">
                Catatan Pribadi
              </label>
              <textarea
                id="manual-notes"
                className="textarea"
                placeholder="Catatan tambahan..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                style={{ minHeight: 64 }}
              />
            </div>
          </div>

          <div className="modal-footer" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary">
              {isEditing ? 'Simpan Perubahan' : 'Simpan Tugas'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
