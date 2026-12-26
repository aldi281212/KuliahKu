import React from 'react';
import { formatWIBDateTime, getWIBTimeLabel } from '../utils/date';
import { CloseIcon, InfoIcon } from './Icons';

function safeList(value) {
  return Array.isArray(value) ? value : [];
}

export function SyncSummaryBanner({ summary, onDismiss }) {
  if (!summary) return null;

  const isSample = summary.mode === 'sample';
  const title = isSample ? 'Perubahan dari Data Contoh' : 'Perubahan dari Scalsa';
  const timeLabel = getWIBTimeLabel(summary.syncedAt);
  const subtitle = isSample
    ? `Sinkronisasi data contoh terakhir pukul ${timeLabel}. Angka di bawah menunjukkan perubahan sejak sinkronisasi sebelumnya.`
    : `Sinkronisasi terakhir pukul ${timeLabel}. Angka di bawah menunjukkan perubahan sejak sinkronisasi sebelumnya.`;

  const newCourses = safeList(summary.newCourses).filter(Boolean);
  const newTasks = safeList(summary.newTasks);
  const deadlineChanged = safeList(summary.deadlineChanged);
  const missingItems = safeList(summary.missingItems);

  const changeGroups = [
    { key: 'newTasks', label: 'Tugas baru', items: newTasks },
    { key: 'deadlineChanged', label: 'Deadline berubah', items: deadlineChanged },
    { key: 'newCourses', label: 'Mata kuliah baru', items: newCourses },
    { key: 'missingItems', label: 'Tugas tidak muncul lagi di Scalsa', items: missingItems },
  ].filter((group) => group.items.length > 0);

  const hasChanges = changeGroups.length > 0;

  return (
    <div className="card" role="region" aria-label={title}>
      <div className="section-header">
        <div>
          <h3 className="section-title">
            <InfoIcon size={16} />
            {title}
          </h3>
          <p className="section-subtitle">{subtitle}</p>
        </div>
        {onDismiss && (
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onDismiss}
            aria-label="Tutup ringkasan perubahan"
          >
            <CloseIcon size={16} />
          </button>
        )}
      </div>

      <div className="section-body stack-sm">
        {!hasChanges ? (
          <p className="text-sm sync-summary-empty" style={{ margin: 0 }}>
            Tidak ada perubahan sejak sinkronisasi sebelumnya.
          </p>
        ) : (
          <>
            <div
              className="summary-grid sync-summary-grid"
              style={{ '--summary-cols': Math.min(changeGroups.length, 4) }}
            >
              {changeGroups.map((group) => (
                <div className="summary-stat" key={group.key}>
                  <div className="summary-stat-val">{group.items.length}</div>
                  <div className="summary-stat-label">{group.label}</div>
                </div>
              ))}
            </div>

            {newTasks.length > 0 && (
              <div className="text-sm sync-summary-detail">
                <strong>Tugas baru:</strong>
                <ul className="info-list">
                  {newTasks.map((item, index) => (
                    <li key={item?.id || `new-task-${index}`}>
                      {item?.title || 'Tugas tanpa judul'}
                      {item?.courseName ? ` (${item.courseName})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {deadlineChanged.length > 0 && (
              <div className="text-sm sync-summary-detail">
                <strong>Deadline berubah:</strong>
                <ul className="info-list">
                  {deadlineChanged.map((item, index) => (
                    <li key={item?.id || `deadline-${index}`}>
                      {item?.title || 'Tugas tanpa judul'}
                      {item?.courseName ? ` (${item.courseName})` : ''}:{' '}
                      {formatWIBDateTime(item?.oldDueAt)} → {formatWIBDateTime(item?.newDueAt)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {newCourses.length > 0 && (
              <p className="text-sm sync-summary-detail" style={{ margin: 0 }}>
                <strong>Mata kuliah baru:</strong> {newCourses.join(', ')}
              </p>
            )}

            {missingItems.length > 0 && (
              <div className="text-sm muted sync-summary-detail">
                <p style={{ margin: 0 }}>
                  <strong>Tugas tidak muncul lagi di Scalsa:</strong> Tugas lama tetap disimpan
                  di KuliahKu dan tidak dihapus otomatis.
                </p>
                {missingItems.some((item) => item?.title) && (
                  <ul className="info-list">
                    {missingItems.map((item, index) => (
                      <li key={item?.id || `missing-${index}`}>
                        {item?.title || 'Tugas tanpa judul'}
                        {item?.courseName ? ` (${item.courseName})` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
