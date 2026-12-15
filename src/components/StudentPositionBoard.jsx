import React, { useMemo, useState } from 'react';

const toFiniteNumber = value => {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const readPosition = value => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d+)/);
  if (!match) return null;
  const position = Number(match[1]);
  return Number.isFinite(position) && position > 0 ? position : null;
};

const ordinal = value => {
  if (!Number.isFinite(value) || value < 1) return '—';
  const mod100 = value % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${value}th`;
  const suffix = value % 10 === 1 ? 'st' : value % 10 === 2 ? 'nd' : value % 10 === 3 ? 'rd' : 'th';
  return `${value}${suffix}`;
};

const StudentPositionBoard = ({
  students = [],
  results = {},
  statuses = {},
  className = '',
  academicYear = '',
  term = ''
}) => {
  const [expanded, setExpanded] = useState(false);
  const [rankingView, setRankingView] = useState('term');
  const isThirdTerm = ['third', 'third term'].includes(String(term).trim().toLowerCase());

  const ranking = useMemo(() => {
    const safeStudents = Array.isArray(students) ? students : [];
    const entries = safeStudents.map((student, index) => {
      const record = results?.[student?._id] || {};
      const overall = record?._overall || record;
      const explicitPosition = readPosition(overall?.position ?? record?.position);
      const average = toFiniteNumber(overall?.average ?? record?.average);
      return {
        id: String(student?._id ?? student?.id ?? `${student?.name || 'student'}-${index}`),
        name: student?.name || student?.fullName || student?.username || 'Unnamed student',
        explicitPosition,
        average,
        promoted: overall?.promoted ?? record?.promoted ?? '',
        status: statuses?.[student?._id] || '',
        sourceStudent: student
      };
    });

    // Existing saved positions remain authoritative. Missing positions are
    // displayed using a read-only rank derived from available averages.
    const fallbackPosition = new Map();
    const hasSavedPositions = entries.some(entry => entry.explicitPosition !== null);
    if (!hasSavedPositions) {
      const scoreRanked = [...entries]
        .filter(entry => entry.average !== null)
        .sort((a, b) => b.average - a.average || a.name.localeCompare(b.name));
      let previousAverage = null;
      let previousRank = 0;
      scoreRanked.forEach((entry, index) => {
        const rank = previousAverage !== null && entry.average === previousAverage
          ? previousRank
          : index + 1;
        fallbackPosition.set(entry.id, rank);
        previousAverage = entry.average;
        previousRank = rank;
      });
    }

    return entries
      .map(entry => ({
        ...entry,
        position: entry.explicitPosition ?? fallbackPosition.get(entry.id) ?? null
      }))
      .sort((a, b) => {
        if (a.position !== null && b.position !== null) {
          return a.position - b.position ||
            (b.average ?? -Infinity) - (a.average ?? -Infinity) ||
            a.name.localeCompare(b.name);
        }
        if (a.position !== null) return -1;
        if (b.position !== null) return 1;
        if (a.average !== null && b.average !== null) return b.average - a.average;
        if (a.average !== null) return -1;
        if (b.average !== null) return 1;
        return a.name.localeCompare(b.name);
      });
  }, [students, results, statuses]);

  const cumulativeRanking = useMemo(() => {
    if (!isThirdTerm) return [];

    const entries = ranking.map(entry => {
      const record = results?.[entry.sourceStudent?._id] || {};
      const overall = record?._overall || record;
      return {
        ...entry,
        explicitPosition: readPosition(overall?.cumulativePosition ?? record?.cumulativePosition),
        average: toFiniteNumber(overall?.overallScore ?? record?.overallScore)
      };
    });

    const fallbackPosition = new Map();
    const hasSavedPositions = entries.some(entry => entry.explicitPosition !== null);
    if (!hasSavedPositions) {
      const scoreRanked = [...entries]
        .filter(entry => entry.average !== null)
        .sort((a, b) => b.average - a.average || a.name.localeCompare(b.name));
      let previousAverage = null;
      let previousRank = 0;
      scoreRanked.forEach((entry, index) => {
        const rank = previousAverage !== null && entry.average === previousAverage
          ? previousRank
          : index + 1;
        fallbackPosition.set(entry.id, rank);
        previousAverage = entry.average;
        previousRank = rank;
      });
    }

    return entries
      .map(entry => ({
        ...entry,
        position: entry.explicitPosition ?? fallbackPosition.get(entry.id) ?? null
      }))
      .sort((a, b) => {
        if (a.position !== null && b.position !== null) {
          return a.position - b.position ||
            (b.average ?? -Infinity) - (a.average ?? -Infinity) ||
            a.name.localeCompare(b.name);
        }
        if (a.position !== null) return -1;
        if (b.position !== null) return 1;
        if (a.average !== null && b.average !== null) return b.average - a.average;
        if (a.average !== null) return -1;
        if (b.average !== null) return 1;
        return a.name.localeCompare(b.name);
      });
  }, [isThirdTerm, ranking, results]);

  if (!ranking.length) return null;

  const isCumulativeView = isThirdTerm && rankingView === 'cumulative';
  const displayedRanking = isCumulativeView ? cumulativeRanking : ranking;
  const rankedEntries = displayedRanking.filter(entry => entry.position !== null);
  const podium = rankedEntries.slice(0, 3);
  const highestAverage = displayedRanking.reduce((best, entry) =>
    entry.average !== null && (best === null || entry.average > best) ? entry.average : best, null);

  const podiumStyles = {
    1: 'border-amber-300 bg-gradient-to-br from-amber-50 via-white to-yellow-100 shadow-amber-100',
    2: 'border-slate-300 bg-gradient-to-br from-slate-50 via-white to-slate-100',
    3: 'border-orange-200 bg-gradient-to-br from-orange-50 via-white to-orange-100'
  };
  const medal = { 1: '🏆', 2: '🥈', 3: '🥉' };
  const renderPromotionBadge = value => {
    const isPromoted = value === 'Yes';
    const isNotPromoted = value === 'No';
    const label = isPromoted ? 'Promoted' : isNotPromoted ? 'Not promoted' : 'Promotion unavailable';
    const colorClasses = isPromoted
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : isNotPromoted
        ? 'border-rose-200 bg-rose-50 text-rose-700'
        : 'border-slate-200 bg-slate-50 text-slate-500';

    return (
      <span className={`inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${colorClasses}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${isPromoted ? 'bg-emerald-500' : isNotPromoted ? 'bg-rose-500' : 'bg-slate-400'}`} aria-hidden="true" />
        {label}
      </span>
    );
  };

  return (
    <section className="mb-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_12px_40px_rgba(15,23,42,0.08)]">
      <div className="relative overflow-hidden bg-gradient-to-r from-slate-950 via-blue-950 to-indigo-900 px-4 py-4 text-white sm:px-6 sm:py-5">
        <div className="pointer-events-none absolute -right-12 -top-20 h-52 w-52 rounded-full border-[26px] border-white/5" />
        <div className="pointer-events-none absolute -bottom-24 right-1/3 h-44 w-44 rounded-full bg-blue-400/10 blur-2xl" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-blue-200">Academic performance</p>
            <h3 className="mt-1 text-lg font-extrabold tracking-tight sm:text-xl lg:text-2xl">Class Position Board</h3>
            <p className="mt-1 break-words text-xs text-blue-100 sm:text-sm">
              {className ? className.toUpperCase() : 'Class ranking'}
              {term ? ` · ${term.charAt(0).toUpperCase()}${term.slice(1)} Term` : ''}
              {academicYear ? ` · ${academicYear}` : ''}
            </p>
          </div>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:items-end">
            <div className="flex w-full gap-2 sm:w-auto">
              <div className="min-w-0 flex-1 rounded-xl border border-white/15 bg-white/10 px-2.5 py-2 backdrop-blur sm:flex-none sm:px-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-white">Students</p>
                <p className="text-xl font-extrabold tabular-nums text-white">{ranking.length}</p>
              </div>
              <div className="min-w-0 flex-1 rounded-xl border border-white/15 bg-white/10 px-2.5 py-2 backdrop-blur sm:flex-none sm:px-3">
                <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-white">{isCumulativeView ? 'Top cumulative average' : 'Top average'}</p>
                <p className="text-xl font-extrabold tabular-nums text-white">{highestAverage === null ? '—' : `${highestAverage.toFixed(1)}%`}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(value => !value)}
              aria-expanded={expanded}
              aria-controls="student-position-board-panel"
              className="group inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/20 bg-gradient-to-r from-blue-500 via-blue-600 to-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-blue-950/25 transition duration-200 hover:-translate-y-0.5 hover:from-blue-400 hover:via-blue-500 hover:to-indigo-500 hover:shadow-xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-300/50 active:translate-y-0 sm:w-auto sm:min-w-48"
            >
              {expanded ? 'Close position board' : 'Open position board'}
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                className={`h-4 w-4 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
              >
                <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div id="student-position-board-panel" hidden={!expanded}>
        {expanded && (
          <>
            <div className="flex flex-col gap-3 border-b border-slate-100 px-3 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between lg:px-6">
              <div>
                <p className="text-sm font-bold text-slate-800">{isCumulativeView ? 'Cumulative ranking' : 'Normal ranking'} · 1st to last</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Saved positions are respected; averages are used only when no saved positions exist.
                  {isThirdTerm ? ' Promotion badges show the recorded third-term decision.' : ''}
                </p>
              </div>
              {isThirdTerm && (
                <div className="flex w-full rounded-lg border border-slate-200 bg-slate-50 p-1 lg:w-auto" role="group" aria-label="Ranking type">
                  <button
                    type="button"
                    onClick={() => setRankingView('term')}
                    aria-pressed={!isCumulativeView}
                    className={`min-w-0 flex-1 rounded-md px-2 py-2 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-blue-500 sm:px-3 lg:flex-none ${!isCumulativeView ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    Normal ranking
                  </button>
                  <button
                    type="button"
                    onClick={() => setRankingView('cumulative')}
                    aria-pressed={isCumulativeView}
                    className={`min-w-0 flex-1 rounded-md px-2 py-2 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-blue-500 sm:px-3 lg:flex-none ${isCumulativeView ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    Cumulative ranking
                  </button>
                </div>
              )}
            </div>
            <div className="p-3 sm:p-5 lg:p-6">
              {podium.length > 0 && (
                <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:mb-5 lg:grid-cols-3">
                  {podium.map(entry => (
                    <div
                      key={entry.id}
                      className={`relative min-w-0 overflow-hidden rounded-2xl border p-3 sm:p-4 ${podiumStyles[entry.position] || 'border-slate-200 bg-slate-50'} ${entry.position === 1 ? 'lg:-translate-y-1' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-2xl" aria-hidden="true">{medal[entry.position] || '🏅'}</span>
                        <span className="rounded-full border border-slate-200/80 bg-white/80 px-3 py-1 text-xs font-extrabold text-slate-700">
                          {ordinal(entry.position)} place
                        </span>
                      </div>
                      <p className="mt-3 min-w-0 max-w-full break-words text-base font-extrabold leading-snug text-slate-900 [overflow-wrap:anywhere]" title={entry.name}>
                        {entry.name}
                      </p>
                      <p className="mt-1 text-sm font-semibold text-slate-600">
                        {entry.average === null ? 'Average unavailable' : `${entry.average.toFixed(1)}% ${isCumulativeView ? 'cumulative average' : 'average'}`}
                      </p>
                      {isThirdTerm && <div className="mt-2">{renderPromotionBadge(entry.promoted)}</div>}
                    </div>
                  ))}
                </div>
              )}

              <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200">
                <div className="grid grid-cols-[48px_minmax(0,1fr)_68px] gap-1.5 bg-slate-50 px-2.5 py-3 text-[9px] font-extrabold uppercase tracking-wider text-slate-600 sm:grid-cols-[56px_minmax(0,1fr)_76px] sm:gap-2 sm:px-3 sm:text-[10px] md:grid-cols-[64px_minmax(0,1fr)_82px_92px] lg:px-4">
                  <span>Position</span>
                  <span>Student</span>
                  <span className="text-right">{isCumulativeView ? 'Cumulative avg.' : 'Average'}</span>
                  <span className="hidden text-right md:block">Status</span>
                </div>
                <div className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto overscroll-contain scroll-smooth touch-pan-y sm:max-h-[460px]">
                  {displayedRanking.map((entry, index) => (
                    <div key={entry.id} className={`grid grid-cols-[48px_minmax(0,1fr)_68px] items-center gap-1.5 px-2.5 py-3 transition-colors hover:bg-blue-50/60 sm:grid-cols-[56px_minmax(0,1fr)_76px] sm:gap-2 sm:px-3 md:grid-cols-[64px_minmax(0,1fr)_82px_92px] lg:px-4 ${index < 3 ? 'bg-blue-50/20' : 'bg-white'}`}>
                      <div>
                        <span className={`inline-flex min-w-10 items-center justify-center rounded-lg px-1.5 py-1 text-[10px] font-extrabold tabular-nums sm:min-w-12 sm:px-2 sm:text-xs ${entry.position === 1 ? 'bg-amber-100 text-amber-800' : entry.position === 2 ? 'bg-slate-200 text-slate-700' : entry.position === 3 ? 'bg-orange-100 text-orange-800' : 'bg-slate-100 text-slate-600'}`}>
                          {ordinal(entry.position)}
                        </span>
                      </div>
                      <div className="flex min-w-0 flex-col items-start gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2 sm:gap-y-1">
                        <span className="min-w-0 max-w-full break-words text-left text-sm font-semibold leading-snug text-slate-800 [overflow-wrap:anywhere]" title={entry.name}>
                          {entry.name}
                        </span>
                        {isThirdTerm && renderPromotionBadge(entry.promoted)}
                      </div>
                      <span className="text-right text-sm font-bold tabular-nums text-slate-700">
                        {entry.average === null ? '—' : `${entry.average.toFixed(1)}%`}
                      </span>
                      <span className="hidden text-right text-[10px] font-bold uppercase tracking-wide text-slate-500 md:block">
                        {entry.status === 'verified' ? 'Verified' : entry.status === 'reviewed' ? 'Reviewed' : entry.status ? 'Pending' : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
                This board is a read-only view. It does not change student records, saved positions, averages, or verification status.
              </p>
            </div>
          </>
        )}
      </div>
    </section>
  );
};

export default StudentPositionBoard;
