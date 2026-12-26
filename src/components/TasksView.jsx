import React, { useEffect, useMemo, useState } from 'react';
import {
  LOCAL_STATUS,
  LOCAL_STATUS_LABELS,
  PRIORITY_WEIGHT,
  SUBMISSION_STATUS,
  SUBMISSION_STATUS_LABELS,
} from '../connectors/types';
import { isAttendanceLikeTask } from '../utils/attendance';
import { TASK_SIMPLE_TABS, taskMatchesFilters } from '../utils/taskViews';
import { SearchIcon, TasksIcon } from './Icons';
import { TaskRow } from './TaskRow';

const SIMPLE_TABS = TASK_SIMPLE_TABS;

const RANGE_OPTIONS = [
  { key: 'all', label: 'Semua' },
  { key: 'today', label: 'Hari ini' },
  { key: 'week', label: '7 hari' },
  { key: 'overdue', label: 'Terlambat' },
  { key: 'submitted', label: 'Selesai (Terkirim)' },
];

export function TasksView({
  tasks,
  activeTerm,
  knownTerms,
  filters,
  onFiltersChange,
  onResetFilters,
  onSelectTask,
  onToggleDone,
}) {
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const now = useMemo(() => new Date(), [tasks]);
  const displayTasks = useMemo(
    () => tasks.filter((task) => !isAttendanceLikeTask(task)),
    [tasks]
  );

  // Count strictly advanced filters (excluding search and simple status tab)
  const activeAdvancedCount = useMemo(() => {
    let count = 0;
    if (filters.term !== activeTerm) count += 1;
    if (filters.course !== 'all') count += 1;
    if (filters.sort !== 'due_asc') count += 1;
    if (filters.localStatus !== 'all') count += 1;
    if (filters.submissionStatus !== 'all') count += 1;
    if (filters.range === 'today' || filters.range === 'week') count += 1;
    if (filters.showHidden) count += 1;
    return count;
  }, [filters, activeTerm]);

  // If navigated from Dashboard KPI with an advanced filter set, reveal Filter panel briefly so user sees what's active
  useEffect(() => {
    if (
      filters.localStatus !== 'all' ||
      filters.range === 'today' ||
      filters.range === 'week'
    ) {
      setFilterPanelOpen(true);
    }
  }, [filters.localStatus, filters.range]);

  const termOptions = useMemo(() => {
    const set = new Set([activeTerm, ...knownTerms]);
    for (const t of displayTasks) {
      if (t.academicTerm) set.add(t.academicTerm);
    }
    return Array.from(set).filter(Boolean);
  }, [displayTasks, activeTerm, knownTerms]);

  const archivedTerms = useMemo(() => {
    const map = new Map();
    for (const t of displayTasks) {
      if (t.academicTerm && t.archived) {
        map.set(t.academicTerm, true);
      }
    }
    return map;
  }, [displayTasks]);

  const courseOptions = useMemo(() => {
    const set = new Set();
    for (const t of displayTasks) {
      if (filters.term !== 'all' && t.academicTerm !== filters.term) continue;
      if (!filters.showHidden && t.hidden) continue;
      set.add(t.courseName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [displayTasks, filters.term, filters.showHidden]);

  const filteredTasks = useMemo(() => {
    const list = displayTasks.filter((task) => taskMatchesFilters(task, filters, now));

    list.sort((a, b) => {
      if (filters.sort === 'priority') {
        const diff = (PRIORITY_WEIGHT[b.priority] || 0) - (PRIORITY_WEIGHT[a.priority] || 0);
        if (diff !== 0) return diff;
      }

      const ta = a.dueAt ? new Date(a.dueAt).getTime() : null;
      const tb = b.dueAt ? new Date(b.dueAt).getTime() : null;

      if (filters.sort === 'due_desc') {
        if (ta === null && tb === null) return 0;
        if (ta === null) return 1;
        if (tb === null) return -1;
        return tb - ta;
      }

      if (ta === null && tb === null) return 0;
      if (ta === null) return 1;
      if (tb === null) return -1;
      return ta - tb;
    });

    return list;
  }, [displayTasks, filters, now]);

  const hiddenCount = useMemo(
    () => displayTasks.filter((t) => t.hidden).length,
    [displayTasks]
  );

  const hasAnyActiveFilter =
    filters.search.trim() !== '' ||
    activeAdvancedCount > 0 ||
    filters.range !== 'all';

  return (
    <div className="stack-md">
      <div className="card tasks-toolbar-card" role="search" aria-label="Pencarian dan filter tugas">
        <div className="tasks-toolbar-top">
          <div className="search-wrap tasks-search-grow">
            <SearchIcon size={15} />
            <input
              id="task-search"
              type="search"
              aria-label="Cari tugas atau mata kuliah"
              className="input"
              placeholder="Cari tugas atau mata kuliah"
              value={filters.search}
              onChange={(e) => onFiltersChange({ search: e.target.value })}
            />
          </div>

          <button
            type="button"
            className={`btn ${activeAdvancedCount > 0 || filterPanelOpen ? 'btn-primary-soft' : 'btn-secondary'}`}
            aria-expanded={filterPanelOpen}
            aria-controls="advanced-filters-panel"
            onClick={() => setFilterPanelOpen((v) => !v)}
          >
            Filter
            {activeAdvancedCount > 0 && (
              <span className="filter-count-pill">{activeAdvancedCount}</span>
            )}
          </button>
        </div>

        <div className="tasks-tabs-row">
          <div className="chip-group" role="tablist" aria-label="Filter status tugas">
            {SIMPLE_TABS.map((tab) => {
              const active = filters.range === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`chip ${active ? 'active' : ''}`}
                  onClick={() => onFiltersChange({ range: tab.key })}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex-row" style={{ fontSize: 12.5 }}>
            <span className="muted">
              {filteredTasks.length} tugas
            </span>
            {hasAnyActiveFilter && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onResetFilters}
              >
                Reset filter
              </button>
            )}
          </div>
        </div>

        {filterPanelOpen && (
          <div id="advanced-filters-panel" className="advanced-filters-panel">
            <div className="filters-row-advanced">
              <div className="field">
                <label htmlFor="filter-term" className="field-label">
                  Semester / Periode
                </label>
                <select
                  id="filter-term"
                  className="select"
                  value={filters.term}
                  onChange={(e) =>
                    onFiltersChange({ term: e.target.value, course: 'all' })
                  }
                >
                  <option value="all">Semua Semester</option>
                  {termOptions.map((term) => (
                    <option key={term} value={term}>
                      {term}
                      {term === activeTerm
                        ? ' (Aktif)'
                        : archivedTerms.has(term)
                          ? ' (Arsip)'
                          : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="filter-course" className="field-label">
                  Mata Kuliah
                </label>
                <select
                  id="filter-course"
                  className="select"
                  value={filters.course}
                  onChange={(e) => onFiltersChange({ course: e.target.value })}
                >
                  <option value="all">Semua Mata Kuliah</option>
                  {courseOptions.map((course) => (
                    <option key={course} value={course}>
                      {course}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="filter-sort" className="field-label">
                  Urutkan
                </label>
                <select
                  id="filter-sort"
                  className="select"
                  value={filters.sort}
                  onChange={(e) => onFiltersChange({ sort: e.target.value })}
                >
                  <option value="due_asc">Deadline terdekat</option>
                  <option value="due_desc">Deadline terjauh</option>
                  <option value="priority">Prioritas tertinggi</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="filter-local-status" className="field-label">
                  Status Pribadi
                </label>
                <select
                  id="filter-local-status"
                  className="select"
                  value={filters.localStatus}
                  onChange={(e) =>
                    onFiltersChange({ localStatus: e.target.value })
                  }
                >
                  <option value="all">Semua Status Pribadi</option>
                  {Object.values(LOCAL_STATUS).map((val) => (
                    <option key={val} value={val}>
                      {LOCAL_STATUS_LABELS[val]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="filter-submission-status" className="field-label">
                  Status Scalsa
                </label>
                <select
                  id="filter-submission-status"
                  className="select"
                  value={filters.submissionStatus}
                  onChange={(e) =>
                    onFiltersChange({ submissionStatus: e.target.value })
                  }
                >
                  <option value="all">Semua Status Scalsa</option>
                  {Object.values(SUBMISSION_STATUS).map((val) => (
                    <option key={val} value={val}>
                      {SUBMISSION_STATUS_LABELS[val]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="filter-range" className="field-label">
                  Rentang Deadline
                </label>
                <select
                  id="filter-range"
                  className="select"
                  value={
                    filters.range === 'not_done' || filters.range === 'confirm'
                      ? 'all'
                      : filters.range
                  }
                  onChange={(e) => onFiltersChange({ range: e.target.value })}
                >
                  {RANGE_OPTIONS.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="filters-meta">
              <div>
                {hiddenCount > 0 && (
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={filters.showHidden}
                      onChange={(e) =>
                        onFiltersChange({ showHidden: e.target.checked })
                      }
                    />
                    Tampilkan tugas disembunyikan ({hiddenCount})
                  </label>
                )}
              </div>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onResetFilters}
              >
                Reset filter
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        {filteredTasks.length === 0 ? (
          <div className="empty-state">
            <TasksIcon size={28} />
            <h3 className="empty-state-title">Tidak ada tugas yang sesuai</h3>
            <p className="empty-state-desc">
              Ubah kata kunci pencarian, tab status, atau reset filter untuk melihat tugas
              lain.
            </p>
            {hasAnyActiveFilter && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onResetFilters}
              >
                Reset filter
              </button>
            )}
          </div>
        ) : (
          <div className="task-list">
            {filteredTasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onSelect={onSelectTask}
                onToggleDone={onToggleDone}
                showTermBadge={filters.term === 'all'}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
