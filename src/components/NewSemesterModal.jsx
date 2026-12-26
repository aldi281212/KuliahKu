import React, { useEffect, useRef, useState } from 'react';
import { isAttendanceLikeTask } from '../utils/attendance';
import { CloseIcon, InfoIcon, UploadIcon } from './Icons';

export function NewSemesterModal({
  isOpen,
  currentActiveTerm,
  tasks,
  calendarConnected = false,
  onSyncCalendarForTerm,
  onClose,
  onArchiveAndSwitchTerm,
  onImportForTerm,
  onSelectTask,
}) {
  const [step, setStep] = useState(1);
  const [newTermName, setNewTermName] = useState('');
  const [archivePrevious, setArchivePrevious] = useState(true);
  const [wizardSummary, setWizardSummary] = useState(null);
  const [wizardError, setWizardError] = useState('');
  const fileRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setNewTermName('');
    setArchivePrevious(true);
    setWizardSummary(null);
    setWizardError('');
  }, [isOpen]);

  if (!isOpen) return null;

  const noDeadlineTasks = tasks.filter(
    (t) =>
      !isAttendanceLikeTask(t) &&
      !t.hidden &&
      !t.archived &&
      t.academicTerm === (newTermName.trim() || currentActiveTerm) &&
      !t.dueAt
  );

  const handleConfirmStep1 = () => {
    const cleaned = newTermName.trim();
    if (!cleaned) {
      setWizardError('Masukkan nama semester baru terlebih dahulu (mis. 2026/2027 Genap).');
      return;
    }
    setWizardError('');
    onArchiveAndSwitchTerm({
      previousTerm: currentActiveTerm,
      newTerm: cleaned,
      archivePrevious,
    });
    setStep(2);
  };

  const handleImportStep2 = async (file) => {
    if (!file) return;
    setWizardError('');
    try {
      const result = await onImportForTerm(file, {
        academicTerm: newTermName.trim(),
      });
      if (result?.summary) {
        setWizardSummary(result.summary);
        setStep(3);
      }
    } catch (err) {
      setWizardError(err?.message || 'Gagal membaca file kalender (.ics).');
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wizard-title"
      onClick={onClose}
    >
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 id="wizard-title" className="modal-title">
              Mulai Semester Baru
            </h2>
            <div className="wizard-steps" style={{ marginTop: 8 }}>
              {[
                { id: 1, label: '1. Nama & Arsip' },
                { id: 2, label: '2. Impor Kalender' },
                { id: 3, label: '3. Ringkasan' },
                { id: 4, label: '4. Cek Tanpa Deadline' },
              ].map((s) => (
                <span
                  key={s.id}
                  className={`wizard-step-pill ${
                    step === s.id ? 'active' : step > s.id ? 'done' : ''
                  }`}
                >
                  {s.label}
                </span>
              ))}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Tutup panduan semester baru"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="modal-body">
          {wizardError && (
            <div className="notice-banner notice-danger" role="alert">
              {wizardError}
            </div>
          )}

          {step === 1 && (
            <div className="stack-md">
              <p className="text-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Transisi semester tidak menghapus tugas lama maupun catatan pribadi Anda. Tugas
                semester sebelumnya tetap tersimpan rapi di riwayat/arsip.
              </p>

              <div className="field">
                <label htmlFor="wizard-term-name" className="field-label">
                  Nama semester aktif baru *
                </label>
                <input
                  id="wizard-term-name"
                  type="text"
                  className="input"
                  placeholder="Mis. 2026/2027 Genap"
                  value={newTermName}
                  onChange={(e) => setNewTermName(e.target.value)}
                />
              </div>

              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={archivePrevious}
                  onChange={(e) => setArchivePrevious(e.target.checked)}
                />
                Arsipkan semua tugas pada semester sebelumnya (
                <strong>{currentActiveTerm}</strong>)
              </label>
            </div>
          )}

          {step === 2 && (
            <div className="stack-md">
              <p className="text-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Impor file kalender Scalsa (<span className="code-inline">.ics</span>) untuk
                semester <strong>{newTermName}</strong>. Duplikat dicegah berdasarkan{' '}
                <span className="code-inline">UID</span>.
              </p>

              <div className="dropzone">
                <UploadIcon size={22} />
                <strong>
                  {calendarConnected
                    ? 'Sinkronkan lewat Ekstensi Chrome atau impor file .ics semester baru'
                    : 'Pilih file kalender .ics semester baru'}
                </strong>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".ics,text/calendar"
                  className="sr-only"
                  onChange={(e) => handleImportStep2(e.target.files?.[0])}
                />
                <div className="flex-row" style={{ justifyContent: 'center' }}>
                  {calendarConnected && onSyncCalendarForTerm && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={async () => {
                        setWizardError('');
                        try {
                          const result = await onSyncCalendarForTerm({
                            academicTerm: newTermName.trim(),
                          });
                          if (result?.summary) {
                            setWizardSummary(result.summary);
                            setStep(3);
                          }
                        } catch (err) {
                          setWizardError(
                            err?.message || 'Gagal menyinkronkan Calendar URL.'
                          );
                        }
                      }}
                    >
                      Sinkronkan Calendar URL
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn ${calendarConnected ? 'btn-secondary' : 'btn-primary'} btn-sm`}
                    onClick={() => fileRef.current?.click()}
                  >
                    Impor File .ics
                  </button>
                </div>
              </div>

              <div className="notice-banner notice-info">
                <div className="notice-banner-left">
                  <InfoIcon size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>
                    Kalender kosong di awal semester bukan error. Tugas baru akan muncul setelah
                    Anda terdaftar di mata kuliah dan dosen membuat aktivitas dengan deadline.
                  </span>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="stack-md">
              {!wizardSummary ? (
                <div className="notice-banner notice-info">
                  <div className="notice-banner-left">
                    <InfoIcon size={16} />
                    <span>
                      Langkah impor dilewati. Semester aktif sekarang adalah{' '}
                      <strong>{newTermName}</strong>. Anda dapat mengimpor kalender kapan saja
                      dari halaman Koneksi Scalsa.
                    </span>
                  </div>
                </div>
              ) : wizardSummary.isEmptyCalendar ? (
                <div className="notice-banner notice-info">
                  <div className="notice-banner-left">
                    <InfoIcon size={16} />
                    <span>
                      File kalender valid tetapi kosong. Ini wajar di awal semester: tugas baru
                      muncul setelah Anda terdaftar di mata kuliah dan dosen membuat aktivitas
                      dengan tanggal/deadline.
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  <div className="summary-grid">
                    <div className="summary-stat">
                      <div className="summary-stat-val">
                        {wizardSummary.newCourses.length}
                      </div>
                      <div className="summary-stat-label">Mata kuliah baru</div>
                    </div>
                    <div className="summary-stat">
                      <div className="summary-stat-val">{wizardSummary.newTasks.length}</div>
                      <div className="summary-stat-label">Tugas baru</div>
                    </div>
                    <div className="summary-stat">
                      <div className="summary-stat-val">
                        {wizardSummary.deadlineChanged.length}
                      </div>
                      <div className="summary-stat-label">Deadline berubah</div>
                    </div>
                    <div className="summary-stat">
                      <div className="summary-stat-val">
                        {wizardSummary.missingItems.length}
                      </div>
                      <div className="summary-stat-label">Tidak terlihat lagi</div>
                    </div>
                  </div>
                  {wizardSummary.newCourses.length > 0 && (
                    <p className="text-sm" style={{ margin: 0 }}>
                      <strong>Mata kuliah baru terdeteksi:</strong>{' '}
                      {wizardSummary.newCourses.join(', ')}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {step === 4 && (
            <div className="stack-md">
              <p className="text-sm" style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Periksa tugas pada semester aktif yang belum memiliki deadline agar tidak ada
                tenggat waktu yang terlewat.
              </p>

              {noDeadlineTasks.length === 0 ? (
                <div className="notice-banner notice-success">
                  Semua tugas aktif saat ini sudah memiliki deadline atau semester masih kosong.
                </div>
              ) : (
                <div className="checklist">
                  {noDeadlineTasks.map((t) => (
                    <div key={t.id} className="checklist-item">
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{t.title}</div>
                        <div className="text-sm muted">{t.courseName}</div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          onClose();
                          onSelectTask(t);
                        }}
                      >
                        Periksa
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={step === 1 ? onClose : () => setStep((s) => Math.max(1, s - 1))}
          >
            {step === 1 ? 'Batal' : 'Kembali'}
          </button>

          <div className="flex-row">
            {step === 1 && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleConfirmStep1}
              >
                Simpan & Lanjutkan
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setStep(3)}
              >
                Lewati Impor
              </button>
            )}
            {step === 3 && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setStep(4)}
              >
                Lanjut Periksa
              </button>
            )}
            {step === 4 && (
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Selesai
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
