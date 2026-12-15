import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ResultsTable from '../../results-analytics-portal/components/ResultsTable';
import StudentPositionBoard from '../../../components/StudentPositionBoard';

// Add ss1c to the manual class list
// Reject invalid API payloads before array operations or result processing.
function requireList(payload, keys, label) {
  if (payload && !Array.isArray(payload) && (payload.success === false || payload.error)) {
    throw new Error(`${label}: ${payload.message || payload.error || 'request failed'}`);
  }
  let list = Array.isArray(payload) ? payload : null;
  for (const key of keys) {
    if (!list && Array.isArray(payload?.[key])) list = payload[key];
    if (!list && Array.isArray(payload?.data?.[key])) list = payload.data[key];
  }
  if (!list && Array.isArray(payload?.data)) list = payload.data;
  if (!list) {
    throw new Error(`${label}: expected a list. Check REACT_APP_API_URL and the API response.`);
  }
  if (list.some(item => item === null || typeof item !== 'object' || Array.isArray(item))) {
    throw new Error(`${label}: the list contains invalid records.`);
  }
  return list;
}

async function readListResponse(response, keys, label) {
  if (!response.ok) throw new Error(`${label}: request failed (HTTP ${response.status}).`);
  return requireList(await response.json(), keys, label);
}

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || "";

const clampCumulativeScore = value => {
  if (value === '') return '';
  const score = Number(value);
  if (!Number.isFinite(score)) return '';
  return Math.max(0, Math.min(score, 100));
};

const calculateCumulativeOverall = (firstTerm, secondTerm, thirdTerm) => {
  const scores = [firstTerm, secondTerm, thirdTerm].map(value => {
    if (value === '' || value === null || value === undefined) return null;
    const score = Number(value);
    return Number.isFinite(score) ? score : null;
  });
  if (scores.some(score => score === null)) return '';
  return Number((scores.reduce((sum, score) => sum + score, 0) / 3).toFixed(1));
};

const getPromotionStatus = overallScore => {
  if (overallScore === '' || overallScore === null || overallScore === undefined) return '';
  const overall = Number(overallScore);
  if (!Number.isFinite(overall)) return '';
  return overall < 45 ? 'No' : 'Yes';
};

const formatOrdinalPosition = position => {
  if (!position) return '';
  const mod100 = position % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${position}th`;
  const suffix = position % 10 === 1 ? 'st' : position % 10 === 2 ? 'nd' : position % 10 === 3 ? 'rd' : 'th';
  return `${position}${suffix}`;
};

const calculateCumulativePositionMap = entries => {
  const ranked = entries
    .map(entry => {
      const hasScore = entry.overallScore !== '' && entry.overallScore !== null && entry.overallScore !== undefined;
      return { ...entry, overallScore: hasScore ? Number(entry.overallScore) : null };
    })
    .filter(entry => entry.overallScore !== null && Number.isFinite(entry.overallScore))
    .sort((a, b) => b.overallScore - a.overallScore);

  const positionMap = {};
  let lastScore = null;
  let lastPosition = 0;
  ranked.forEach((entry, index) => {
    const position = lastScore !== null && entry.overallScore === lastScore
      ? lastPosition
      : index + 1;
    positionMap[entry.studentId] = formatOrdinalPosition(position);
    lastScore = entry.overallScore;
    lastPosition = position;
  });
  return positionMap;
};

// Add this helper function:
async function updateAllPositions(className, term, positionsMap, academicYear) {
  await fetch(`${API_BASE_URL}/api/results/update-positions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ className, term, academicYear, positions: positionsMap })
  });
}

const VerifyResult = ({
  initialClass = null,
  initialTerm = '',
  initialAcademicYear = '',
  currentAcademicYear = ''
}) => {
  const navigate = useNavigate();
  const [selectedClass, setSelectedClass] = useState(initialClass || null);
  const [students, setStudents] = useState([]);
  const [editResults, setEditResults] = useState({});
  const [verifiedStudents, setVerifiedStudents] = useState({});
  const [viewingStudent, setViewingStudent] = useState(null);
  const [tokenInput, setTokenInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingStage, setLoadingStage] = useState('');
  const [allVerified, setAllVerified] = useState(false);
  const [selectedTerm, setSelectedTerm] = useState(initialTerm || '');
  const [adminId, setAdminId] = useState('');
  const [message, setMessage] = useState('');
  const [reviewLoading, setReviewLoading] = useState(false);
  const [bulkReviewProgress, setBulkReviewProgress] = useState({ completed: 0, total: 0 });
  const [refreshKey, setRefreshKey] = useState(0);
  const [classVerificationLoading, setClassVerificationLoading] = useState(false);
  const [classList, setClassList] = useState([]);
  const [classListLoading, setClassListLoading] = useState(true);
  const [classListError, setClassListError] = useState('');
  const [availableAcademicYears, setAvailableAcademicYears] = useState([]);
  const [selectedAcademicYear, setSelectedAcademicYear] = useState(initialAcademicYear || '');
  const preserveInitialAcademicYear = useRef(Boolean(initialClass && initialTerm && initialAcademicYear));
  const getHistoricalClassName = studentId => students.find(student => String(student._id) === String(studentId))?.className || selectedClass || '';
  const [confirmRemoveSubject, setConfirmRemoveSubject] = useState(null); // subject name to confirm
  const [studentTokenInput, setStudentTokenInput] = useState('');
  const [studentVerificationLoading, setStudentVerificationLoading] = useState(false);
  const [showEditConfirmModal, setShowEditConfirmModal] = useState(false);
  const [pendingEditAction, setPendingEditAction] = useState(null);
  const [showDeleteConfirmModal, setShowDeleteConfirmModal] = useState(null);
  const [saveLoading, setSaveLoading] = useState(false);
  const [showReviewAllConfirmModal, setShowReviewAllConfirmModal] = useState(false);
  const [unpushedSubjectsMap, setUnpushedSubjectsMap] = useState({}); // Track unpushed subjects per student
  const isThirdTerm = selectedTerm.toLowerCase() === 'third';

  useEffect(() => {
    // Get admin data from localStorage (adjust key as needed)
    const stored = localStorage.getItem('adminData');
    if (stored) {
      try {
        const admin = JSON.parse(stored);
        setAdminId(admin._id);
      } catch {}
    }
  }, []);

  // Class list is sourced exclusively from the backend.
  useEffect(() => {
    const controller = new AbortController();
    setClassListLoading(true);
    setClassListError('');

    fetch(`${API_BASE_URL}/api/results/verification/classes`, { signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error(`Could not load classes (${res.status}).`);
        return res.json();
      })
      .then(payload => {
        const data = Array.isArray(payload)
          ? payload
          : Array.isArray(payload?.classes)
            ? payload.classes
            : Array.isArray(payload?.data?.classes)
              ? payload.data.classes
              : Array.isArray(payload?.data)
                ? payload.data
                : [];

        const unique = new Map();
        data.forEach(item => {
          const raw = typeof item === 'string'
            ? item
            : item?.className || item?.id || item?.value || item?.name || '';
          const id = String(raw).trim().toLowerCase();
          if (!id) return;
          if (!unique.has(id)) {
            unique.set(id, {
              id,
              name: (typeof item === 'object' && item?.name) ? item.name : id.toUpperCase()
            });
          }
        });

        const backendClasses = Array.from(unique.values()).sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        );
        setClassList(backendClasses);
        if (!backendClasses.length) setClassListError('No classes were returned by the school database.');
      })
      .catch(err => {
        if (err.name !== 'AbortError') {
          setClassList([]);
          setClassListError(err.message || 'Unable to load classes from the backend.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setClassListLoading(false);
      });

    return () => controller.abort();
  }, [API_BASE_URL]);

  // Reset the year for new class/term selections, while preserving it when
  // returning from the spreadsheet to the same verification view.
  useEffect(() => {
    const restoringSelection = preserveInitialAcademicYear.current;
    preserveInitialAcademicYear.current = false;
    if (!restoringSelection) setSelectedAcademicYear('');
    setAvailableAcademicYears([...new Set([
      currentAcademicYear,
      restoringSelection ? initialAcademicYear : ''
    ].filter(Boolean))]);
    setEditResults({});
    setVerifiedStudents({});
  }, [selectedClass, selectedTerm]);

  // Supplement result-based year discovery with the backend year index.
  // Do not select a year here: the first pushed-results request must remain
  // unfiltered so it can discover every historical year stored on result rows.
  useEffect(() => {
    if (!selectedClass || !selectedTerm) return;
    const controller = new AbortController();

    fetch(`${API_BASE_URL}/api/results/academic-years?className=${encodeURIComponent(selectedClass)}&term=${encodeURIComponent(selectedTerm)}`, {
      signal: controller.signal
    })
      .then(async response => {
        if (!response.ok) {
          throw new Error(`Academic years request failed (${response.status}).`);
        }
        return response.json();
      })
      .then(payload => {
        const apiYears = Array.isArray(payload?.years)
          ? payload.years
          : Array.isArray(payload?.data?.years)
            ? payload.data.years
            : Array.isArray(payload?.data)
              ? payload.data
              : [];

        const normalizedYears = apiYears
          .map(year => String(year ?? '').trim())
          .filter(Boolean);

        const merged = [...new Set([
          currentAcademicYear,
          ...normalizedYears
        ].filter(Boolean))].sort((a, b) =>
          (Number(String(b).split(/[/-]/)[0]) || 0) -
          (Number(String(a).split(/[/-]/)[0]) || 0)
        );
        setAvailableAcademicYears(merged);
        setSelectedAcademicYear(previous => previous || (
          currentAcademicYear && merged.includes(currentAcademicYear)
            ? currentAcademicYear
            : merged[0] || ''
        ));
      })
      .catch(error => {
        // The pushed-results discovery below is the primary/fallback source.
        // A missing optional index endpoint must not block historical years.
        if (error.name !== 'AbortError') {
          console.warn('Academic-year index unavailable; using result-record discovery.', error);
        }
      });

    return () => controller.abort();
  }, [selectedClass, selectedTerm, currentAcademicYear]);

  // Historical verification roster is built from Overall result records for
  // the selected class, term and academic year. It does not depend on today's
  // User.className, so promoted/removed students remain visible.
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    if (selectedClass && selectedTerm && selectedAcademicYear) {
      setLoading(true);
      setLoadingStage(`Loading ${selectedClass.toUpperCase()} historical roster · ${selectedAcademicYear} · ${selectedTerm} term…`);
      setStudents([]);
      setEditResults({});
      setVerifiedStudents({});
      const params = new URLSearchParams({
        className: selectedClass,
        term: selectedTerm,
        academicYear: selectedAcademicYear
      });
      fetch(`${API_BASE_URL}/api/results/verification/roster?${params.toString()}`, { signal: controller.signal })
        .then(res => readListResponse(res, ['students'], 'Historical verification roster'))
        .then(data => {
          if (!active) return;
          const sorted = [...data].sort((a, b) =>
            (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' })
          );
          setStudents(sorted);
          setLoadingStage('');
          setLoading(false);
        })
        .catch(err => {
          if (!active || err.name === 'AbortError') return;
          setMessage(err.message || 'Unable to load the historical verification roster.');
          setStudents([]);
          setLoadingStage('');
          setLoading(false);
        });
    } else {
      setStudents([]);
    }
    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedClass, selectedTerm, selectedAcademicYear]);

  // --- Live position & average calculation for all students (exact teacher logic) ---
  useEffect(() => {
    if (students.length > 0) {
      // 1. Calculate each student's total C.A.T + Exam for all their subjects
      const studentTotals = students.map(student => {
        const studentId = student._id;
        let totalScore = 0;
        let subjectCount = 0;
        const result = editResults[studentId];
        if (result && Array.isArray(result.subjects)) {
          result.subjects.forEach(subject => {
            const cat = Number(result[subject]?.cat1 ?? 0);
            const exam = Number(result[subject]?.exam ?? 0);
            // Only count if at least one score is entered
            if (cat !== 0 || exam !== 0) {
              totalScore += cat + exam;
              subjectCount += 1;
            }
          });
        }
        // If no subjects have scores, fallback to subjects.length
        if (subjectCount === 0 && result && Array.isArray(result.subjects)) subjectCount = result.subjects.length;
        let average = subjectCount > 0 ? totalScore / subjectCount : 0;
        if (average > 100) average = 100;
        return {
          studentId,
          totalScore,
          average: Number(average.toFixed(1)),
        };
      });

      // 2. Sort by average DESC for position
      const sorted = [...studentTotals].sort((a, b) => b.average - a.average);

      // 3. Assign positions (handle ties)
      const positionMap = {};
      let lastAverage = null;
      let lastPosition = 0;
      let actualPosition = 1;
      sorted.forEach(item => {
        if (lastAverage !== null && item.average === lastAverage) {
          positionMap[item.studentId] = lastPosition;
        } else {
          positionMap[item.studentId] = actualPosition;
          lastAverage = item.average;
          lastPosition = actualPosition;
        }
        actualPosition++;
      });

      const cumulativePositionMap = selectedTerm.toLowerCase() === 'third'
        ? calculateCumulativePositionMap(students.map(student => {
            const studentId = student._id;
            const currentResult = editResults[studentId] || {};
            const thirdTermAverage = studentTotals.find(item => item.studentId === studentId)?.average ?? '';
            return {
              studentId,
              overallScore: calculateCumulativeOverall(
                currentResult.firstTermCumulative,
                currentResult.secondTermCumulative,
                thirdTermAverage
              )
            };
          }))
        : {};

      // 4. Update position and average for each student (unless manually set)
      setEditResults(prev => {
        // Only update if values actually changed
        let changed = false;
        const updated = { ...prev };
        students.forEach(student => {
          const studentId = student._id;
          const autoAverage = studentTotals.find(s => s.studentId === studentId)?.average || 0;
          const autoPosition = positionMap[studentId]
            ? `${positionMap[studentId]}${positionMap[studentId] === 1 ? 'st' : positionMap[studentId] === 2 ? 'nd' : positionMap[studentId] === 3 ? 'rd' : 'th'}`
            : '';
          // Only update if not manually set
          const currentStudent = updated[studentId] || {};
          if (!currentStudent.manualPosition) {
            const nextStudent = {
              ...currentStudent,
              average: autoAverage,
              position: autoPosition,
            };
            if (selectedTerm.toLowerCase() === 'third') {
              nextStudent.thirdTermCumulative = clampCumulativeScore(autoAverage);
              nextStudent.overallScore = calculateCumulativeOverall(
                nextStudent.firstTermCumulative,
                nextStudent.secondTermCumulative,
                nextStudent.thirdTermCumulative
              );
              nextStudent.promoted = getPromotionStatus(nextStudent.overallScore);
              nextStudent.cumulativePosition = cumulativePositionMap[studentId] || '';
            }
            const thirdTermValuesChanged = selectedTerm.toLowerCase() === 'third' && (
              currentStudent.thirdTermCumulative !== nextStudent.thirdTermCumulative ||
              currentStudent.overallScore !== nextStudent.overallScore ||
              currentStudent.promoted !== nextStudent.promoted ||
              currentStudent.cumulativePosition !== nextStudent.cumulativePosition
            );
            if (
              currentStudent.average !== nextStudent.average ||
              currentStudent.position !== nextStudent.position ||
              thirdTermValuesChanged
            ) {
              updated[studentId] = nextStudent;
              changed = true;
            }
          }
        });
        return changed ? updated : prev;
      });
    }
  }, [students, editResults, selectedTerm]); // <-- add editResults here!
  // Fetch pushed results for each student (refactored)
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    if (students.length > 0 && selectedTerm) {
      setLoading(true);
      setLoadingStage(`Fetching ${selectedClass.toUpperCase()} results for ${selectedAcademicYear || 'the selected academic year'} · ${selectedTerm} term…`);
      setEditResults({});
      setVerifiedStudents({});
      const normalizedTerm = selectedTerm ? selectedTerm.toLowerCase() : '';
      const fetchPromises = students.map(student => {
        const normalizedClassName = String(student.className || selectedClass || '').toLowerCase();
        const resultsUrl = `${API_BASE_URL}/api/results/student/${student._id}/pushed?className=${encodeURIComponent(normalizedClassName)}&term=${normalizedTerm}${selectedAcademicYear ? `&academicYear=${encodeURIComponent(selectedAcademicYear)}` : ''}`;
        const cumulativeUrl = `${API_BASE_URL}/api/results/student/${student._id}/cumulative-averages?className=${encodeURIComponent(normalizedClassName)}${selectedAcademicYear ? `&academicYear=${encodeURIComponent(selectedAcademicYear)}` : ''}`;
        return Promise.all([
          fetch(resultsUrl, { signal: controller.signal }).then(res => readListResponse(res, ["results"], "Student results")),
          normalizedTerm === 'third'
            ? fetch(cumulativeUrl, { signal: controller.signal }).then(res => res.ok ? res.json() : null).catch(error => { if (error.name === 'AbortError') throw error; return null; })
            : Promise.resolve(null)
        ]).then(([results, cumulative]) => {
            // Academic year is stored on the student's Overall result record;
            // subject rows belong to that same academic-year result set.
            const overallForYear = results.find(r => r.subject === 'Overall');
            const recordYear = overallForYear?.academicYear || results.find(r => r.academicYear)?.academicYear || '';
            const mapped = {};
            mapped.academicYear = recordYear;
            const subjects = [];
            let isReviewed = false;
            let isVerified = false;
            let subjectResults = [];
            results.forEach(r => {
              if (r.subject && r.subject !== 'Overall') {
                subjects.push(r.subject);
                mapped[r.subject] = {
                  cat1: r.firstCatScore || '',
                  exam: r.examScore || '',
                  maxScore: r.maxScore || '',
                  minScore: r.minScore || '',
                  grade: r.grade || '',
                  remark: r.remark || '',
                  _id: r._id,
                  reviewed: r.reviewed,
                  verified: r.verified,
                  pending: r.pending
                };
                subjectResults.push(r);
              } else if (r.subject === 'Overall') {
                mapped._overallId = r._id; // <-- Add this line
                mapped.position = r.position ?? '';
                mapped.academicYear = r.academicYear ?? '';
                mapped.schoolOpened = r.schoolOpened ?? '';
                mapped.present = r.present ?? '';
                mapped.absent = r.absent ?? '';
                mapped.average = r.average ?? '';
                mapped.firstTermCumulative = r.firstTermCumulative ?? '';
                mapped.secondTermCumulative = r.secondTermCumulative ?? '';
                mapped.thirdTermCumulative = r.thirdTermCumulative ?? '';
                mapped.overallScore = r.overallScore ?? '';
                mapped.promoted = r.promoted ?? getPromotionStatus(r.overallScore);
                mapped.cumulativePosition = r.cumulativePosition ?? '';
                mapped.nextTerm = r.nextTerm ?? '';
                mapped.teacherComment = r.teacherComment ?? '';
                mapped.headTeacherRemark = r.headTeacherRemark ?? '';
                // --- Add key rating fields ---
                mapped.handwriting = r.handwriting ?? '';
                mapped.punctuality = r.punctuality ?? '';
                mapped.initiative = r.initiative ?? '';
                mapped.obedience = r.obedience ?? '';
                mapped.honesty = r.honesty ?? '';
                mapped.neatness = r.neatness ?? '';
                mapped.attentiveness = r.attentiveness ?? '';
                mapped.respect = r.respect ?? '';
                mapped.attitude = r.attitude ?? '';
                mapped.creativity = r.creativity ?? '';
              }
            });
            if (normalizedTerm === 'third') {
              mapped.firstTermCumulative = cumulative
                ? cumulative.firstTermCumulative ?? ''
                : mapped.firstTermCumulative ?? '';
              mapped.secondTermCumulative = cumulative
                ? cumulative.secondTermCumulative ?? ''
                : mapped.secondTermCumulative ?? '';
              mapped.thirdTermCumulative = cumulative
                ? cumulative.thirdTermCumulative ?? mapped.average ?? ''
                : mapped.thirdTermCumulative ?? mapped.average ?? '';
              mapped.overallScore = calculateCumulativeOverall(
                mapped.firstTermCumulative,
                mapped.secondTermCumulative,
                mapped.thirdTermCumulative
              );
              mapped.promoted = getPromotionStatus(mapped.overallScore);
              mapped.cumulativePosition = cumulative?.cumulativePosition ?? mapped.cumulativePosition ?? '';
            }

            // Sort subjects in a consistent (alphabetical) order so every
            // student displays the same subject order instead of scattering
            // based on the backend's return order.
            mapped.subjects = subjects.sort((a, b) =>
              a.localeCompare(b, undefined, { sensitivity: 'base' })
            );
            // Calculate status for this student
            isReviewed = subjectResults.length > 0 && subjectResults.every(r => r.reviewed === true && r.pending === false);
            isVerified = subjectResults.length > 0 && subjectResults.every(r => r.verified === true && r.pending === false);
            mapped._status = { reviewed: isReviewed, verified: isVerified, pending: subjectResults.some(r => r.pending === true) };
            return { studentId: student._id, resultObj: mapped };
          });
      });

      Promise.all(fetchPromises)
        .then(resultsArray => {
          if (cancelled) return;
          const newEditResults = {};
          const newVerifiedStudents = {};
          const discoveredYears = Array.from(new Set(
            resultsArray
              .map(({ resultObj }) => String(resultObj.academicYear || '').trim())
              .filter(Boolean)
          )).sort((a, b) => {
            const aStart = Number(String(a).split(/[/-]/)[0]) || 0;
            const bStart = Number(String(b).split(/[/-]/)[0]) || 0;
            return bStart - aStart;
          });
          const mergedYears = [...new Set([
            currentAcademicYear,
            ...availableAcademicYears,
            ...discoveredYears
          ].filter(Boolean))]
            .sort((a, b) =>
              (Number(String(b).split(/[/-]/)[0]) || 0) -
              (Number(String(a).split(/[/-]/)[0]) || 0)
            );

          // The records themselves are authoritative for historical years.
          // Keep the configured current year even when it has no results yet.
          if (mergedYears.length) setAvailableAcademicYears(mergedYears);

          const effectiveAcademicYear = selectedAcademicYear
            ? selectedAcademicYear
            : (currentAcademicYear || discoveredYears[0] || mergedYears[0] || '');

          if (!selectedAcademicYear && effectiveAcademicYear) {
            setSelectedAcademicYear(effectiveAcademicYear);
          }
          const cumulativePositionMap = normalizedTerm === 'third'
            ? calculateCumulativePositionMap(resultsArray
                .filter(({ resultObj }) => !effectiveAcademicYear || resultObj.academicYear === effectiveAcademicYear)
                .map(({ studentId, resultObj }) => ({
                  studentId,
                  overallScore: resultObj.overallScore
                })))
            : {};
          resultsArray.forEach(({ studentId, resultObj }) => {
            if (effectiveAcademicYear && resultObj.academicYear !== effectiveAcademicYear) {
              return;
            }
            if (normalizedTerm === 'third') {
              resultObj.cumulativePosition = cumulativePositionMap[studentId] || '';
            }
            newEditResults[studentId] = resultObj;
            // Use backend status fields for display
            if (resultObj._status?.verified) {
              newVerifiedStudents[studentId] = 'verified';
            } else if (resultObj._status?.reviewed) {
              newVerifiedStudents[studentId] = 'reviewed';
            } else {
              newVerifiedStudents[studentId] = 'pending';
            }
          });
          setEditResults(newEditResults);
          setVerifiedStudents(newVerifiedStudents);
          if (normalizedTerm === 'third') {
            fetch(`${API_BASE_URL}/api/results/update-cumulative-positions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ className: students[0]?.className || selectedClass, academicYear: effectiveAcademicYear || selectedAcademicYear })
            }).catch(() => {});
          }
          setLoadingStage('');
          setLoading(false);
        })
        .catch((err) => {
          if (cancelled || err.name === 'AbortError') return;
          setMessage(err.message || "Unable to load student results.");
          setEditResults({});
          setVerifiedStudents({});
          setLoadingStage('');
          setLoading(false);
        });
    }
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [students, selectedClass, selectedTerm, selectedAcademicYear, refreshKey, currentAcademicYear]);

  // Handle result modification
  const handleResultChange = (studentId, field, value) => {
    setEditResults(prev => {
      const prevStudent = prev[studentId] || {};
      // If it's a subject field (cat1, exam, grade, remark)
      if (prevStudent.subjects && prevStudent.subjects.includes(field)) {
        let newResult = { ...prevStudent[field], ...value };
        // Auto-calculate grade and remark if cat1 or exam changes
        const cat1 = Number(newResult.cat1 ?? '');
        const exam = Number(newResult.exam ?? '');
        const total = cat1 + exam;
        // Only auto-calculate if the field being changed is cat1 or exam
        if ('cat1' in value || 'exam' in value) {
          newResult.grade = getGrade(total);
          newResult.remark = getRemark(newResult.grade);
        }
        // --- Clear manual average if CAT or Exam is changed ---
        let newStudent = {
          ...prevStudent,
          [field]: newResult,
        };
        if ('cat1' in value || 'exam' in value) {
          newStudent.average = '';
        }
        return {
          ...prev,
          [studentId]: newStudent,
        };
      } else {
        // Meta/key field: value is a primitive
        const updatedStudent = {
          ...prevStudent,
          [field]: value,
        };
        if (isThirdTerm && ['firstTermCumulative', 'secondTermCumulative', 'thirdTermCumulative'].includes(field)) {
          updatedStudent[field] = clampCumulativeScore(value);
          updatedStudent.overallScore = calculateCumulativeOverall(
            updatedStudent.firstTermCumulative,
            updatedStudent.secondTermCumulative,
            updatedStudent.thirdTermCumulative
          );
          updatedStudent.promoted = getPromotionStatus(updatedStudent.overallScore);
        }
        return {
          ...prev,
          [studentId]: updatedStudent
        };
      }
    });
    setVerifiedStudents(prev => ({
      ...prev,
      [studentId]: 'pending'
    }));
  };
 const handleSaveChanges = async (studentId) => {
  setSaveLoading(true);
  const result = editResults[studentId];
  if (!result || !result.subjects || result.subjects.length === 0) {
    alert('No changes to save.');
    setSaveLoading(false);
    return;
  }
  // Save all subject results (set status to pending)
  for (const subject of result.subjects) {
    const subj = result[subject];
    if (subj && subj._id) {
      const updateUrl = `${API_BASE_URL}/api/results/update/${subj._id}`;
      const subjectPayload = {
        firstCatScore: Number(subj.cat1 ?? 0),
        examScore: Number(subj.exam ?? 0),
        maxScore: subj.maxScore ?? '',
        minScore: subj.minScore ?? '',
        grade: subj.grade ?? '',
        remark: subj.remark ?? '',
        ...(selectedAcademicYear ? { academicYear: selectedAcademicYear } : {}),
        reviewed: false,
        pending: true,
        verified: false
      };
      await fetch(updateUrl, {
        method: 'PUT',
        body: JSON.stringify(subjectPayload),
        headers: { 'Content-Type': 'application/json' }
      });
    }
  }
  // Save "Overall" result (if present)
  if (result._overallId) {
    const overallFields = {};
    [
      'position', 'average',
      ...(isThirdTerm ? ['firstTermCumulative', 'secondTermCumulative', 'thirdTermCumulative', 'overallScore', 'cumulativePosition', 'promoted'] : []),
      'handwriting', 'punctuality', 'initiative', 'obedience', 'honesty', 'neatness',
      'attentiveness', 'respect', 'attitude', 'creativity'
    ].forEach(field => {
      if (result[field] !== undefined) {
        overallFields[field] = result[field];
      }
    });
    if (selectedAcademicYear) overallFields.academicYear = selectedAcademicYear;
    overallFields.nextTerm = "13/1/2027";
    const avg = Number(result.average ?? 0);
    overallFields.teacherComment = getDeansRemark(avg);
    overallFields.headTeacherRemark = getRectorsRemark(avg);
    overallFields.reviewed = false;
    overallFields.pending = true;
    overallFields.verified = false;
    await fetch(`${API_BASE_URL}/api/results/update/${result._overallId}`, {
      method: 'PUT',
      body: JSON.stringify(overallFields),
      headers: { 'Content-Type': 'application/json' }
    });
  }
  alert('Changes saved!');
  setSaveLoading(false);
};
  // Update handleRemoveSubject to support both individual and all-students removal
  const handleRemoveSubject = async (subject, forAll = true) => {
    if (forAll) {
      // --- REMOVE FOR ALL STUDENTS (existing logic, unchanged) ---
      const subjectResultIds = [];
      Object.keys(editResults).forEach(studentId => {
        const subjObj = editResults[studentId]?.[subject];
        if (subjObj && subjObj._id) {
          subjectResultIds.push(subjObj._id);
        }
      });

      setEditResults(prevResults => {
        const updatedResults = { ...prevResults };
        Object.keys(updatedResults).forEach(studentId => {
          if (updatedResults[studentId]) {
            Object.keys(updatedResults[studentId]).forEach(key => {
              if (key === subject || key.startsWith(`${subject}_`)) {
                delete updatedResults[studentId][key];
              }
            });
            if (Array.isArray(updatedResults[studentId].subjects)) {
              updatedResults[studentId].subjects = updatedResults[studentId].subjects.filter(s => s !== subject);
            }
          }
        });
        return updatedResults;
      });

 // Remove from unpushedSubjectsMap for all students
      setUnpushedSubjectsMap(prev => {
        const updated = { ...prev };
        Object.keys(updated).forEach(studentId => {
          if (updated[studentId]?.unpushedSubjects) {
            updated[studentId].unpushedSubjects = updated[studentId].unpushedSubjects.filter(s => s !== subject);
          }
        });
        return updated;
      });

      for (const resultId of subjectResultIds) {
        try {
          await fetch(`${API_BASE_URL}/api/results/delete/${resultId}`, {
            method: 'DELETE'
          });
        } catch (err) {
          // Optionally handle error
        }
      }
    } else {
      // --- REMOVE FOR INDIVIDUAL ONLY ---
      const studentId = viewingStudent;
      const subjObj = editResults[studentId]?.[subject];
      // 1. Update local state for just this student
      setEditResults(prevResults => {
        const updatedResults = { ...prevResults };
        if (updatedResults[studentId]) {
          Object.keys(updatedResults[studentId]).forEach(key => {
            if (key === subject || key.startsWith(`${subject}_`)) {
              delete updatedResults[studentId][key];
            }
          });
          if (Array.isArray(updatedResults[studentId].subjects)) {
            updatedResults[studentId].subjects = updatedResults[studentId].subjects.filter(s => s !== subject);
          }
        }
        return updatedResults;
      });

         // 2. Remove from unpushedSubjectsMap for this student
      setUnpushedSubjectsMap(prev => {
        const updated = { ...prev };
        if (updated[studentId]?.unpushedSubjects) {
          updated[studentId].unpushedSubjects = updated[studentId].unpushedSubjects.filter(s => s !== subject);
        }
        return updated;
      });

      // 2. Delete from backend for just this student
      if (subjObj && subjObj._id) {
        try {
          await fetch(`${API_BASE_URL}/api/results/delete/${subjObj._id}`, {
            method: 'DELETE'
          });
        } catch (err) {
          // Optionally handle error
        }
      }
    }
    setConfirmRemoveSubject(null); // close modal after removal
  };
  // Save modified result
  const handleSaveResult = (studentId, subject) => {
    const result = editResults[studentId][subject];
    if (!result || !result._id) {
      alert('No result document found for update.');
      return;
    }
    const updateUrl = `${API_BASE_URL}/api/results/update/${result._id}`;
    console.log('Saving result:', updateUrl, result);
    fetch(updateUrl, {
      method: 'PUT',
      body: JSON.stringify(result),
      headers: { 'Content-Type': 'application/json' }
    })
      .then(res => res.json())
      .then(() => {
        alert('Result updated!');
      });
  };

  // Helper to check if all subjects for a student are reviewed
  const checkStudentReviewed = async (studentId) => {
    const normalizedClassName = getHistoricalClassName(studentId).toLowerCase();
    const normalizedTerm = selectedTerm ? selectedTerm.toLowerCase() : '';
    const resultsUrl = `${API_BASE_URL}/api/results/student/${studentId}/all?className=${encodeURIComponent(normalizedClassName)}&term=${normalizedTerm}${selectedAcademicYear ? `&academicYear=${encodeURIComponent(selectedAcademicYear)}` : ''}`;
    const res = await fetch(resultsUrl);
    const results = await readListResponse(res, ["results"], "Student results");

    if (!Array.isArray(results)) return false;

    // Only consider subject results (not 'Overall')
    const subjectResults = results.filter(r => r.subject && r.subject !== 'Overall');
    // Student is reviewed only if all subject results are reviewed
    return subjectResults.length > 0 && subjectResults.every(r => r.reviewed === true && r.pending === false);
  };

  // Helper to check if all subjects for a student are verified (after token verification)
  const checkStudentVerified = async (studentId) => {
    const normalizedClassName = getHistoricalClassName(studentId).toLowerCase();
    const normalizedTerm = selectedTerm ? selectedTerm.toLowerCase() : '';
    const resultsUrl = `${API_BASE_URL}/api/results/student/${studentId}/all?className=${encodeURIComponent(normalizedClassName)}&term=${normalizedTerm}${selectedAcademicYear ? `&academicYear=${encodeURIComponent(selectedAcademicYear)}` : ''}`;
    const res = await fetch(resultsUrl);
    const results = await readListResponse(res, ["results"], "Student results");

    if (!Array.isArray(results)) return false;

    // Only consider subject results (not 'Overall')
    const subjectResults = results.filter(r => r.subject && r.subject !== 'Overall');
    // Student is verified only if all subject results are verified and pending is false
    return subjectResults.length > 0 && subjectResults.every(r => r.verified === true && r.pending === false);
  };

  // Mark individual student result as reviewed (admin review)
  const handleReviewStudent = async (studentId, retryCount = 0, options = {}) => {
    const { bulk = false } = options;
    if (!bulk) {
      setMessage('');
      setReviewLoading(true);
    }
    if (!adminId) {
      if (!bulk) {
        setMessage('Admin ID not found. Please log in again.');
        setReviewLoading(false);
      }
      return false;
    }
    if (!isValidObjectId(studentId)) {
      if (!bulk) {
        setMessage('Invalid student ID.');
        setReviewLoading(false);
      }
      return false;
    }
    const normalizedClassName = getHistoricalClassName(studentId).toLowerCase();
    const normalizedTerm = selectedTerm ? selectedTerm.toLowerCase() : '';

    // 1. Update only subjects currently in the tray
    const currentSubjects = editResults[studentId]?.subjects || [];
    const subjectUpdatePromises = currentSubjects.map(subject => {
      const subj = editResults[studentId][subject];
      if (subj && subj._id) {
        // Only send fields for subjects currently in the tray
        const subjectPayload = {
          firstCatScore: Number(subj.cat1 ?? 0),
          examScore: Number(subj.exam ?? 0),
          maxScore: subj.maxScore ?? '',
          minScore: subj.minScore ?? '',
          grade: subj.grade ?? '',
          remark: subj.remark ?? '',
        };
        return fetch(`${API_BASE_URL}/api/results/update/${subj._id}`, {
          method: 'PUT',
          body: JSON.stringify(subjectPayload),
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return Promise.resolve();
    });

    // 2. Update the "Overall" result (key ratings/meta fields/comments/header)
    const overallId = editResults[studentId]?._overallId;
    if (overallId) {
      const overallFields = {};
      [
        'position', 'average',
        ...(isThirdTerm ? ['firstTermCumulative', 'secondTermCumulative', 'thirdTermCumulative', 'overallScore', 'cumulativePosition', 'promoted'] : []),
        'handwriting', 'punctuality', 'initiative', 'obedience', 'honesty', 'neatness',
        'attentiveness', 'respect', 'attitude', 'creativity'
      ].forEach(field => {
        if (editResults[studentId][field] !== undefined) {
          overallFields[field] = field === 'average'
            ? (
                editResults[studentId][field] !== undefined &&
                editResults[studentId][field] !== null &&
                editResults[studentId][field] !== ''
                  ? Number(editResults[studentId][field])
                  : (() => {
                      const subjectTotals = currentSubjects.map(subject => {
                        const subjObj = editResults[studentId]?.[subject];
                        const cat1 = Number(subjObj?.cat1 ?? 0);
                        const exam = Number(subjObj?.exam ?? 0);
                        return cat1 + exam;
                      });
                      let autoAverage =
                        subjectTotals.length > 0
                          ? (subjectTotals.reduce((a, b) => a + b, 0) / subjectTotals.length)
                          : 0;
                      if (autoAverage > 100) autoAverage = 100;
                      return Number(autoAverage.toFixed(1));
                    })()
            )
          : editResults[studentId][field];
        }
      });
      if (selectedAcademicYear) overallFields.academicYear = selectedAcademicYear;
      overallFields.nextTerm = "13/1/2027";
      // --- Set deans and rectors remark dynamically based on average ---
      const avg = Number(overallFields.average ?? 0);
      overallFields.teacherComment = getDeansRemark(avg);
      overallFields.headTeacherRemark = getRectorsRemark(avg);

      await fetch(`${API_BASE_URL}/api/results/update/${overallId}`, {
        method: 'PUT',
        body: JSON.stringify(overallFields),
        headers: { 'Content-Type': 'application/json' }
      });
    }

    try {
      await Promise.all(subjectUpdatePromises);

      // 3. Now mark as reviewed
      const reviewUrl = `${API_BASE_URL}/api/results/review-student-all`;
      const res = await fetch(reviewUrl, {
        method: 'POST',
        body: JSON.stringify({
          studentId,
          className: normalizedClassName,
          term: normalizedTerm,
          academicYear: selectedAcademicYear
        }),
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setVerifiedStudents(prev => ({
          ...prev,
          [studentId]: 'reviewed'
        }));
        if (!bulk) {
          setMessage('Result updated and marked as reviewed!');
          setTimeout(() => setMessage(''), 1500);
          setTimeout(() => setRefreshKey(prev => prev + 1), 700);
          setReviewLoading(false);
        }
        return true;
      } else {
        if (!bulk) {
          setMessage(data.error || 'Failed to mark as reviewed.');
          setReviewLoading(false);
        }
        return false;
      }
    } catch (err) {
      if (!bulk) {
        setMessage('Network error. Please try again.');
        setReviewLoading(false);
      }
      return false;
    }
  };

  // Check if all students are reviewed
  useEffect(() => {
    if (
      students.length > 0 &&
      students.every(s => verifiedStudents[s._id] === 'reviewed')
    ) {
      setAllVerified(true);
    } else {
      setAllVerified(false);
    }
  }, [verifiedStudents, students]);

  // Finalize verification for the class (with token)
  const handleClassVerification = () => {
    const classVerifyUrl = `${API_BASE_URL}/api/results/verify-class`;
    setMessage(''); // Clear previous messages
    setClassVerificationLoading(true);
    fetch(classVerifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        className: students[0]?.className || selectedClass,
        term: selectedTerm,
        academicYear: selectedAcademicYear,
        token: tokenInput // <-- use the actual input value
      })
    })
      .then(async res => {
        const data = await res.json();
        if (!res.ok) {
          setMessage(data.error || 'Verification failed. Please check the token and try again.');
          setClassVerificationLoading(false);
          return;
        }
        alert('Class results verified and pushed to students!');
        setSelectedClass(null);
        setStudents([]);
        setVerifiedStudents({});
        setTokenInput('');
        setEditResults({});
        setViewingStudent(null);
        setAllVerified(false);
        setClassVerificationLoading(false);
      })
      .catch(() => {
        setMessage('Network error. Please try again.');
        setClassVerificationLoading(false);
      });
  };
// Helper to wrap edit actions with confirmation if verified
const confirmOrProceedEdit = (editAction) => {
  if (verifiedStudents[viewingStudent] === 'verified') {
    setPendingEditAction(() => editAction);
    setShowEditConfirmModal(true);
  } else {
    editAction();
  }
};

// Wrap handleResultChange for table and meta fields
const safeHandleResultChange = (studentId, field, value) => {
  confirmOrProceedEdit(() => handleResultChange(studentId, field, value));
};
  // Utility function for ObjectId validation
  const isValidObjectId = id => typeof id === 'string' && /^[a-fA-F0-9]{24}$/.test(id);

  // --- Add these helper functions at the top, just like in the teacher portal ---
  function getGrade(score) {
    if (score >= 75 && score <= 100) return "A1";
    if (score >= 70 && score < 75) return "B2";
    if (score >= 65 && score < 70) return "B3";
    if (score >= 60 && score < 65) return "C4";
    if (score >= 55 && score < 60) return "C5";
    if (score >= 50 && score < 55) return "C6";
    if (score >= 45 && score < 50) return "D7";
    if (score >= 40 && score < 45) return "E8";
    return "F9";
  }
  function getRemark(grade) {
    if (grade === "A1") return "Excellent";
    if (grade === "B2" || grade === "B3") return "Very Good";
    if (grade === "C4" || grade === "C5" || grade === "C6") return "Good";
    if (grade === "D7" || grade === "E8") return "Pass";
    if (grade === "F9") return "Fail";
    return "";
  }
  // Add this helper function at the top (outside the component)
  function getRectorsRemark(average) {
    if (average >= 70) return "Excellent result, keep it up";
    if (average >= 65) return "Very good result";
    if (average >= 60) return "Good performance";
    if (average >= 50) return "Average result, work harder";
    return "Below average";
  }
  // Add this helper function at the top (outside the component)
  function getDeansRemark(average) {
    if (average >= 70) return "Exceptional result, sustain this excellence";
    if (average >= 65) return "High quality performance";
    if (average >= 60) return "Competent work";
    if (average >= 50) return "Middle-of-the road, strive for more";
    return "Not meeting the required benchmark";
  }

  // New function to handle reviewing all students
  const handleReviewAllClick = () => {
    setShowReviewAllConfirmModal(true);
  };

  const handleReviewAllStudents = async () => {
    setMessage('');
    setReviewLoading(true);
    if (!adminId) {
      setMessage('Admin ID not found. Please log in again.');
      setReviewLoading(false);
      return;
    }
    
    if (!selectedClass || !selectedTerm) {
      setMessage('Please select a class and term.');
      setReviewLoading(false);
      return;
    }

    // Check for incomplete students
    const incompleteStudents = [];
for (const student of students) {
    const result = editResults[student._id];
    if (!result || !result.subjects || result.subjects.length === 0) {
        incompleteStudents.push(student.name);
    }
}
    if (incompleteStudents.length > 0) {
      setMessage(
        `Cannot review all. The following students have incomplete subject fields: ${incompleteStudents.join(', ')}`
      );
      setReviewLoading(false);
      return;
    }

    // Review with limited concurrency: the browser remains interactive and
    // the API is not flooded with every student's writes at once.
    try {
      const concurrency = Math.min(3, students.length);
      let nextIndex = 0;
      let completed = 0;
      const failedStudents = [];
      const worker = async () => {
        while (true) {
          const index = nextIndex++;
          if (index >= students.length) return;
          const student = students[index];
          const reviewed = await handleReviewStudent(student._id, 0, { bulk: true });
          if (!reviewed) failedStudents.push(student.name);
          completed += 1;
          setBulkReviewProgress({ completed, total: students.length });
        }
      };
      setBulkReviewProgress({ completed: 0, total: students.length });
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      if (failedStudents.length) {
        setMessage(`Some results could not be reviewed: ${failedStudents.join(', ')}. Retry those students individually.`);
      } else {
        setMessage('All students reviewed!');
      }
      setTimeout(() => setMessage(''), 2500);
      setTimeout(() => setRefreshKey(prev => prev + 1), 700);
    } catch (err) {
      setMessage('An error occurred while reviewing all students.');
    }
    setReviewLoading(false);
    setShowReviewAllConfirmModal(false);
  };

  const noResultsPushed = students.every(
    s => !editResults[s._id] || !editResults[s._id].subjects || editResults[s._id].subjects.length === 0
  );

  const allResultsPushedAndComplete = students.length > 0 && students.every(student => {
    const result = editResults[student._id];
    return result && result.subjects && result.subjects.length > 0;
  });
  const incompleteStudents = students
    .filter(student => {
      const result = editResults[student._id];
      return !result || !result.subjects || result.subjects.length === 0;
    })
    .map(student => student.name);
  const linkedStudents = students.filter(student => student.userLinked !== false);
  const historicalStudents = students.filter(student => student.userLinked === false);
  return (
    <div className="min-w-0 w-full">
      <h2 className="mb-4 text-lg font-bold sm:text-xl">Verify Results</h2>
      {/* Display message bar */}
      {message && (
        <div className="mb-4 break-words rounded bg-red-100 p-3 text-center text-sm font-semibold text-red-700 sm:p-2 sm:text-base">
          {message}
        </div>
      )}
      {!selectedClass && classListLoading && (
        <div className="rounded-2xl border border-border bg-card p-6 text-center text-muted-foreground shadow-sm">
          <span className="mx-auto mb-3 block h-8 w-8 animate-spin rounded-full border-4 border-primary/20 border-t-primary" />
          Loading classes from the school database...
        </div>
      )}
      {!selectedClass && classListError && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
          {classListError}
        </div>
      )}
      {!selectedClass && !classListLoading && classList.length > 0 && (
        <div className="mb-8 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          {classList.map(cls => (
            <div
              key={cls.id}
              className="flex min-h-28 min-w-0 cursor-pointer flex-col items-center justify-center rounded-xl border border-primary bg-primary/10 p-4 text-center shadow-sm transition hover:shadow-lg sm:min-h-32 sm:p-6"
              onClick={() => setSelectedClass(cls.id)}
            >
              <span className="mb-2 break-words font-heading text-base font-bold text-primary sm:text-lg">{cls.name}</span>
              <span className="text-xs text-muted-foreground sm:text-sm">Click to verify results for {cls.name}</span>
            </div>
          ))}
        </div>
      )}

      {loading && (
        <div className="my-6 overflow-hidden rounded-2xl border border-border bg-card shadow-lg" role="status" aria-live="polite">
          <div className="h-1.5 overflow-hidden bg-muted">
            <div className="h-full w-1/3 animate-[verify-progress_1.5s_ease-in-out_infinite] rounded-full bg-primary" />
          </div>
          <div className="p-4 sm:p-8">
            <div className="flex flex-col items-center text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
                <span className="h-7 w-7 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary" />
              </div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Results workspace</p>
              <h3 className="mt-2 break-words text-lg font-bold text-foreground sm:text-xl">{loadingStage || 'Fetching academic results'}</h3>
              <p className="mt-2 max-w-lg break-words text-sm text-muted-foreground">
                Loading {selectedClass?.toUpperCase() || 'class'}{selectedAcademicYear ? ` · ${selectedAcademicYear}` : ''}{selectedTerm ? ` · ${selectedTerm} term` : ''}. Please wait while records are organized.
              </p>
            </div>
            <div className="mx-auto mt-7 grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-3">
              {[1, 2, 3].map(item => (
                <div key={item} className="rounded-xl border border-border bg-muted/30 p-4">
                  <div className="mb-3 h-3 w-2/3 animate-pulse rounded bg-muted" />
                  <div className="h-6 w-1/2 animate-pulse rounded bg-muted" />
                </div>
              ))}
            </div>
            <div className="mt-5 space-y-2">
              {[1, 2, 3].map(item => <div key={item} className="h-2 animate-pulse rounded-full bg-muted" />)}
            </div>
          </div>
        </div>
      )}
      <style>{`@keyframes verify-progress { 0% { transform: translateX(-120%); } 100% { transform: translateX(360%); } }`}</style>

      {selectedClass && (
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <button
            className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80 sm:w-auto"
            onClick={() => {
              setSelectedClass(null);
              setSelectedTerm('');
              setSelectedAcademicYear('');
              setStudents([]);
              setVerifiedStudents({});
              setTokenInput('');
              setEditResults({});
              setViewingStudent(null);
            }}
          >
            Back to Class List
          </button>

          <div className="flex w-full flex-col gap-1 sm:w-auto sm:flex-row sm:items-center sm:gap-2">
            <label className="font-semibold">Select Term:</label>
            <select
              value={selectedTerm}
              onChange={e => setSelectedTerm(e.target.value)}
              className="w-full rounded border border-border bg-background px-3 py-2 sm:w-auto"
            >
              <option value="">-- Select Term --</option>
              <option value="first">First Term</option>
              <option value="second">Second Term</option>
              <option value="third">Third Term</option>
            </select>
          </div>
          {selectedTerm && availableAcademicYears.length > 0 && (
            <span className="flex w-full flex-col gap-1 sm:ml-auto sm:w-auto sm:flex-row sm:items-center sm:gap-2">
              <label htmlFor="verify-academic-year" className="font-semibold">Academic Year:</label>
              <select
                id="verify-academic-year"
                value={selectedAcademicYear}
                onChange={e => setSelectedAcademicYear(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-primary sm:w-auto sm:min-w-[150px]"
              >
                {availableAcademicYears.map(year => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </span>
          )}
        </div>
      )}

      {selectedClass && selectedTerm && students.length === 0 && !loading && (
        <p className="mt-4 rounded-lg border border-border bg-muted/20 p-4 text-center text-sm text-muted-foreground sm:text-base">No students were found for that term.</p>
      )}

      {selectedClass && selectedTerm && students.length > 0 && (
        <div className="mb-4 flex flex-col items-stretch gap-2 sm:items-end">
          {incompleteStudents.length > 0 && (
            <div className="break-words text-left font-semibold text-warning sm:text-right">
              Incomplete results for: {incompleteStudents.join(', ')}
            </div>
          )}
          <button
            className="w-full rounded-xl border border-emerald-500 bg-gradient-to-r from-emerald-600 to-green-700 px-4 py-2.5 font-semibold text-white shadow-md shadow-emerald-900/15 transition hover:-translate-y-0.5 hover:from-emerald-500 hover:to-green-600 hover:shadow-lg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300/60 disabled:cursor-not-allowed disabled:from-slate-400 disabled:to-slate-500 disabled:border-slate-300 disabled:shadow-none sm:w-auto"
            onClick={handleReviewAllClick}
            disabled={
              reviewLoading ||
              !allResultsPushedAndComplete ||
              (students.length > 0 &&
                students.every(s => verifiedStudents[s._id] === 'reviewed' || verifiedStudents[s._id] === 'verified'))
            }
          >
            {!allResultsPushedAndComplete
              ? 'All results must be pushed and complete'
              : reviewLoading
              ? 'Reviewing All...'
              : students.length > 0 && students.every(s => verifiedStudents[s._id] === 'verified')
              ? 'Verified'
              : students.length > 0 && students.every(s => verifiedStudents[s._id] === 'reviewed' || verifiedStudents[s._id] === 'verified')
              ? 'Reviewed'
              : 'Review for All'}
          </button>
        </div>
      )}
      {selectedClass && selectedTerm && students.length > 0 && (
        <div>
          <div className="mb-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <h3 className="min-w-0 break-words text-base font-semibold sm:text-lg">
              Linked student records in {classList.find(c => c.id === selectedClass)?.name}
              {students[0]?.className && students[0].className.toLowerCase() !== String(selectedClass).toLowerCase() && (
                <span className="ml-2 text-sm font-normal text-gray-500">(historical class: {students[0].className.toUpperCase()})</span>
              )}
            </h3>
         
<button
  className="w-full shrink-0 rounded-xl border border-indigo-500 bg-gradient-to-r from-indigo-600 to-violet-700 px-4 py-2.5 font-semibold text-white shadow-md shadow-indigo-900/15 transition hover:-translate-y-0.5 hover:from-indigo-500 hover:to-violet-600 hover:shadow-lg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-300/60 sm:w-auto"
  onClick={() => navigate('/admin/spreadsheet', {
    state: {
      selectedClass,
      selectedTerm,
      selectedAcademicYear,
      students: linkedStudents,
      editResults, // pass the processed results object
      verifiedStudents
    }
  })}
>
  View Result as Spreadsheet
</button>
          </div>
          <p className="mb-3 text-sm text-muted-foreground">
            {linkedStudents.length} student record(s) with linked accounts in this class/year/term
            {historicalStudents.length > 0
              ? ` · ${historicalStudents.length} unlinked historical record(s) listed separately below`
              : ''}
          </p>
          {linkedStudents.length > 0 ? (
            <>
              <StudentPositionBoard
                students={linkedStudents}
                results={editResults}
                statuses={verifiedStudents}
                className={classList.find(c => c.id === selectedClass)?.name || students[0]?.className || selectedClass}
                academicYear={selectedAcademicYear}
                term={selectedTerm}
              />
              <div className="mb-4 space-y-3 md:hidden">
                {linkedStudents.map(student => (
                  <div key={student._id} className="rounded-xl border border-border bg-card p-3 shadow-sm">
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <span className="min-w-0 break-words font-bold text-primary">{student.name}</span>
                      {verifiedStudents[student._id] === 'verified' ? (
                        <span className="shrink-0 text-xs font-semibold text-success">Verified</span>
                      ) : verifiedStudents[student._id] === 'reviewed' ? (
                        <span className="shrink-0 text-xs font-semibold text-info">Reviewed</span>
                      ) : (
                        <span className="shrink-0 text-xs font-semibold text-warning">Pending</span>
                      )}
                    </div>
                    <button
                      className="mt-3 w-full rounded bg-accent px-3 py-2 text-white transition hover:bg-accent/80"
                      onClick={() => setViewingStudent(student._id)}
                    >
                      View Result
                    </button>
                  </div>
                ))}
              </div>
              <div className="mb-4 hidden max-w-full overflow-x-auto rounded-xl border border-border md:block">
              <table className="w-full min-w-[620px]">
                <thead>
                  <tr>
                    <th className="px-2 py-2 border-r border-border">Name</th>
                    <th className="px-2 py-2 border-r border-border">View Result</th>
                    <th className="px-2 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {linkedStudents.map(student => (
                    <tr key={student._id}>
                      <td className="px-2 py-2 border-r border-border">
                        <span className="font-bold text-lg text-primary">{student.name}</span>
                      </td>
                      <td className="px-2 py-2 border-r border-border">
                        <button
                          className="px-3 py-1 bg-accent text-white rounded hover:bg-accent/80 transition"
                          onClick={() => setViewingStudent(student._id)}
                        >
                          View Result
                        </button>
                      </td>
                      <td className="px-2 py-2">
                        {verifiedStudents[student._id] === 'verified' ? (
                          <span className="text-success font-semibold">Verified</span>
                        ) : verifiedStudents[student._id] === 'reviewed' ? (
                          <span className="text-info font-semibold">Reviewed</span>
                        ) : (
                          <span className="text-warning font-semibold">Pending</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          ) : (
            <p className="mb-4 rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
              No current student accounts are linked to this class and term.
            </p>
          )}

          {historicalStudents.length > 0 && (
            <section className="mb-6 rounded-xl border border-amber-200 bg-amber-50/60 p-3 sm:p-4">
              <div className="mb-3">
                <h3 className="font-semibold text-amber-950">
                  Unlinked historical records ({historicalStudents.length})
                </h3>
                <p className="mt-1 text-sm text-amber-900/80">
                  These results are retained for review, but no current student account is linked.
                </p>
              </div>
              <div className="space-y-2 md:hidden">
                {historicalStudents.map(student => (
                  <div key={student._id} className="rounded-lg border border-amber-200 bg-white p-3">
                    <p className="break-words font-medium text-foreground">
                      {student.name?.startsWith('Name unavailable')
                        ? `Historical student · ${String(student._id).slice(-6)}`
                        : student.name}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      {verifiedStudents[student._id] === 'verified' ? (
                        <span className="text-xs font-semibold text-success">Verified</span>
                      ) : verifiedStudents[student._id] === 'reviewed' ? (
                        <span className="text-xs font-semibold text-info">Reviewed</span>
                      ) : (
                        <span className="text-xs font-semibold text-warning">Pending</span>
                      )}
                      <button
                        className="rounded bg-accent px-3 py-2 text-white transition hover:bg-accent/80"
                        onClick={() => setViewingStudent(student._id)}
                      >
                        View Result
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden overflow-x-auto rounded-lg border border-amber-200 bg-white md:block">
                <table className="w-full min-w-[560px]">
                  <thead>
                    <tr className="border-b border-amber-200 text-left text-sm text-amber-950">
                      <th className="px-3 py-2">Historical record</th>
                      <th className="px-3 py-2">View result</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historicalStudents.map(student => (
                      <tr key={student._id} className="border-b border-amber-100 last:border-b-0">
                        <td className="px-3 py-2">
                          <span className="font-medium text-foreground">
                            {student.name?.startsWith('Name unavailable')
                              ? `Historical student · ${String(student._id).slice(-6)}`
                              : student.name}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <button
                            className="rounded bg-accent px-3 py-1 text-white transition hover:bg-accent/80"
                            onClick={() => setViewingStudent(student._id)}
                          >
                            View Result
                          </button>
                        </td>
                        <td className="px-3 py-2">
                          {verifiedStudents[student._id] === 'verified' ? (
                            <span className="font-semibold text-success">Verified</span>
                          ) : verifiedStudents[student._id] === 'reviewed' ? (
                            <span className="font-semibold text-info">Reviewed</span>
                          ) : (
                            <span className="font-semibold text-warning">Pending</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {viewingStudent && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-2 sm:p-4">
              <div className="relative max-h-[calc(100dvh-1rem)] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-lg bg-white p-3 shadow-lg sm:max-h-[90vh] sm:p-6">
                <button
                  aria-label="Close result preview"
                  className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full text-lg"
                  onClick={() => setViewingStudent(null)}
                >
                  &times;
                </button>
                {/* Header Section */}
                <div className="mb-4">
                  <h4 className="mb-1 break-words pr-10 text-base font-bold sm:text-lg">Preview & Modify Result</h4>
                  <div className="flex flex-wrap items-start gap-x-4 gap-y-2 text-xs text-muted-foreground sm:text-sm">
                    <span className="min-w-0 max-w-full break-words"><b>Name:</b> {students.find(s => s._id === viewingStudent)?.name || 'N/A'}</span>
                    <span><b>Class:</b> {classList.find(c => c.id === selectedClass)?.name || 'N/A'}</span>
                    <span><b>Term:</b> {selectedTerm ? selectedTerm.charAt(0).toUpperCase() + selectedTerm.slice(1) + ' Term' : 'N/A'}</span>
                    {/* --- Position Field --- */}
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <b>Position:</b>
                      <input
                        type="text"
                        className="w-20 rounded border border-border px-2 py-1 sm:w-24"
                        value={editResults[viewingStudent]?.position ?? ''}
                        onChange={e =>
                          setEditResults(prev => ({
                            ...prev,
                            [viewingStudent]: {
                              ...(prev[viewingStudent] || {}),
                              position: e.target.value
                            }
                          }))
                        }
                        placeholder="Position"
                        title="This is the position as pushed by the teacher. You can override it by typing."
                      />
                    </span>
                    {/* --- Average Field (moved here) --- */}
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <b>Average:</b>
                      {(() => {
                        const manualAverage = editResults[viewingStudent]?.average;
                        const subjectTotals = editResults[viewingStudent]?.subjects?.map(subject => {
                          const subjObj = editResults[viewingStudent]?.[subject];
                          const cat1 = Number(subjObj?.cat1 || subjObj?.[`${subject}_cat1`] || 0);
                          const exam = Number(subjObj?.exam || subjObj?.[`${subject}_exam`] || 0);
                          return cat1 + exam;
                        }) || [];
                        let autoAverage =
                          subjectTotals.length > 0
                            ? (subjectTotals.reduce((a, b) => a + b, 0) / subjectTotals.length)
                            : '';
                        if (autoAverage !== '' && autoAverage > 100) autoAverage = 100;
                        autoAverage = autoAverage !== '' ? Number(autoAverage).toFixed(1) : '';
                        const displayAverage =
                          manualAverage !== undefined && manualAverage !== null && manualAverage !== ''
                            ? manualAverage
                            : autoAverage;
                        return (
                          <input
                            type="number"
                            step="0.1"
                            className="w-20 rounded border border-border px-2 py-1 sm:w-24"
                            value={displayAverage}
                            onChange={e =>
                              handleResultChange(viewingStudent, 'average', e.target.value)
                            }
                            placeholder="Average"
                          />
                        );
                      })()}
                    </span>
                  </div>
                </div>
                {/* If no result pushed */}
                {!editResults[viewingStudent] ||
                  !editResults[viewingStudent].subjects ||
                  editResults[viewingStudent].subjects.length === 0 ? (
                  <div className="py-8 text-center text-base text-muted-foreground sm:text-lg">
                    No result has been pushed by the teacher.
                  </div>
                ) : (
                  <>
                    {/* Results Table */}
                    <div className="mb-4 max-w-full overflow-x-auto overscroll-x-contain rounded-lg border border-border touch-pan-x">
                    <table className="min-w-[700px] border-collapse">
                      <thead>
                        <tr>
                          <th className="px-2 py-2 border-r border-border text-center">Subject</th>
                          <th className="px-2 py-2 border-r border-border text-center">C.A.T (30%)</th>
                          <th className="px-2 py-2 border-r border-border text-center">Exam (70%)</th>
                          <th className="px-2 py-2 border-r border-border text-center">Total (100%)</th>
                          {/* Removed Max Score */}
                          {/* Removed Min Score */}
                          <th className="px-2 py-2 border-r border-border text-center">Grade</th>
                          <th className="px-2 py-2 text-center">Remark</th>
                        </tr>
                      </thead>
                      <tbody>
                        {editResults[viewingStudent]?.subjects?.map(subject => {
                          const cat1 = Number(editResults[viewingStudent]?.[subject]?.cat1 ?? 0);
                          const exam = Number(editResults[viewingStudent]?.[subject]?.exam ?? 0);
                          const total = cat1 + exam;
                          const grade = editResults[viewingStudent]?.[subject]?.grade || '';
                          const remark = editResults[viewingStudent]?.[subject]?.remark || '';
                          return (
                            <tr key={subject}>
                              <td className="px-2 py-2 border-r border-border text-center">{subject}</td>
                              <td className="px-2 py-2 border-r border-border text-center">
                                <input
                                  type="number"
                                  min="0"
                                  max="30"
                                  value={editResults[viewingStudent]?.[subject]?.cat1 ?? ''}
                                  onChange={async e => {
                                    // Clamp value between 0 and 30
                                    let value = e.target.value === "" ? "" : Math.max(0, Math.min(Number(e.target.value), 30));
                                    safeHandleResultChange(
                                      viewingStudent,
                                      subject,
                                      { ...editResults[viewingStudent][subject], cat1: value }
                                    );
                                    // Instant save logic (like spreadsheet)
                                    const result = editResults[viewingStudent][subject];
                                    if (result && result._id) {
                                      const updateUrl = `${API_BASE_URL}/api/results/update/${result._id}`;
                                      const subjectPayload = {
                                        ...result,
                                        cat1: value,
                                        firstCatScore: value,
                                        examScore: Number(result.exam ?? 0),
                                        grade: getGrade(value + Number(result.exam ?? 0)),
                                        remark: getRemark(getGrade(value + Number(result.exam ?? 0))),
                                        reviewed: false,
                                        pending: true,
                                        verified: false
                                      };
                                      await fetch(updateUrl, {
                                        method: 'PUT',
                                        body: JSON.stringify(subjectPayload),
                                        headers: { 'Content-Type': 'application/json' }
                                      });
                                    }
                                  }}
                                  className="border rounded px-2 py-1 w-16 text-center"
                                />
                              </td>
                              <td className="px-2 py-2 border-r border-border text-center">
                                <input
                                  type="number"
                                  min="0"
                                  max="70"
                                  value={editResults[viewingStudent]?.[subject]?.exam ?? ''}
                                  onChange={async e => {
                                    // Clamp value between 0 and 70
                                    let value = e.target.value === "" ? "" : Math.max(0, Math.min(Number(e.target.value), 70));
                                    safeHandleResultChange(
                                      viewingStudent,
                                      subject,
                                      { ...editResults[viewingStudent][subject], exam: value }
                                    );
                                    // Instant save logic (like spreadsheet)
                                    const result = editResults[viewingStudent][subject];
                                    if (result && result._id) {
                                      const updateUrl = `${API_BASE_URL}/api/results/update/${result._id}`;
                                      const subjectPayload = {
                                        ...result,
                                        exam: value,
                                        examScore: value,
                                        firstCatScore: Number(result.cat1 ?? 0),
                                        grade: getGrade(Number(result.cat1 ?? 0) + value),
                                        remark: getRemark(getGrade(Number(result.cat1 ?? 0) + value)),
                                        reviewed: false,
                                        pending: true,
                                        verified: false
                                      };
                                      await fetch(updateUrl, {
                                        method: 'PUT',
                                        body: JSON.stringify(subjectPayload),
                                        headers: { 'Content-Type': 'application/json' }
                                      });
                                    }
                                  }}
                                  className="border rounded px-2 py-1 w-16 text-center"
                                />
                              </td>
                              <td className="px-2 py-2 border-r border-border text-center font-bold text-primary">{total}</td>
                              <td className="px-2 py-2 border-r border-border text-center">
                                <input
                                  type="text"
                                  value={
                                    editResults[viewingStudent]?.[subject]?.grade !== undefined && editResults[viewingStudent]?.[subject]?.grade !== ''
                                      ? editResults[viewingStudent]?.[subject]?.grade
                                      : getGrade(Number(editResults[viewingStudent]?.[subject]?.cat1 ?? 0) + Number(editResults[viewingStudent]?.[subject]?.exam ?? 0))
                                  }
                                  onChange={e => safeHandleResultChange(viewingStudent, subject, { ...editResults[viewingStudent][subject], grade: e.target.value })}
                                  className="border rounded px-2 py-1 w-16 text-center"
                                />
                              </td>
                              <td className="px-2 py-2 text-center">
                                <input
                                  type="text"
                                  value={
                                    editResults[viewingStudent]?.[subject]?.remark !== undefined && editResults[viewingStudent]?.[subject]?.remark !== ''
                                      ? editResults[viewingStudent]?.[subject]?.remark
                                      : getRemark(
                                          editResults[viewingStudent]?.[subject]?.grade !== undefined && editResults[viewingStudent]?.[subject]?.grade !== ''
                                            ? editResults[viewingStudent]?.[subject]?.grade
                                            : getGrade(Number(editResults[viewingStudent]?.[subject]?.cat1 ?? 0) + Number(editResults[viewingStudent]?.[subject]?.exam ?? 0))
                                      )
                                  }
                                  onChange={e => safeHandleResultChange(viewingStudent, subject, { ...editResults[viewingStudent][subject], remark: e.target.value })}
                                  className="border rounded px-2 py-1 w-24 text-center"
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>

                    {/* Cumulative Scores and Promotion - Third Term Only */}
                    {isThirdTerm && (
                      <div className="mb-4">
                        <h3 className="font-bold text-md mb-2">Cumulative Scores</h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                          {[
                            ['firstTermCumulative', 'First Term Average'],
                            ['secondTermCumulative', 'Second Term Average'],
                            ['thirdTermCumulative', 'Third Term Average']
                          ].map(([field, label]) => (
                            <div key={field}>
                              <label className="font-semibold text-sm">{label}:</label>
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="0.1"
                                className="border rounded px-2 py-1 w-full bg-gray-100"
                                value={editResults[viewingStudent]?.[field] ?? ''}
                                readOnly
                                disabled
                                placeholder="Not available"
                              />
                            </div>
                          ))}
                          <div>
                            <label className="font-semibold text-sm">Cumulative Average:</label>
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="0.1"
                              className="border rounded px-2 py-1 w-full bg-gray-100 font-semibold"
                              value={editResults[viewingStudent]?.overallScore ?? ''}
                              readOnly
                              disabled
                              placeholder="Waiting for all terms"
                            />
                          </div>
                          <div>
                            <label className="font-semibold text-sm">Cumulative Position:</label>
                            <input
                              type="text"
                              className="border rounded px-2 py-1 w-full bg-gray-100 font-semibold"
                              value={editResults[viewingStudent]?.cumulativePosition ?? ''}
                              readOnly
                              disabled
                              placeholder="Position"
                            />
                          </div>
                          <div>
                            <label className="font-semibold text-sm">Promoted:</label>
                            <input
                              type="text"
                              className="border rounded px-2 py-1 w-full bg-gray-100 font-semibold"
                              value={editResults[viewingStudent]?.promoted ?? ''}
                              readOnly
                              disabled
                              placeholder="Yes/No"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Subjects List */}
                    <div className="my-4">
                      <h3 className="font-bold text-md mb-2">Subjects</h3>
                      <div className="flex flex-wrap gap-2">
                        {editResults[viewingStudent].subjects?.map(subj => (
                          <span key={subj} className="px-2 py-1 bg-primary/10 border border-primary rounded text-primary text-xs font-semibold flex items-center">
                            {subj}
                            <button
                              type="button"
                              className="ml-2 text-red-500 hover:text-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
                              title={
                                verifiedStudents[viewingStudent] === 'verified'
                                  ? "Cannot remove subject after verification"
                                  : "Remove subject for all students"
                              }
                              onClick={() => setConfirmRemoveSubject(subj)}
                              disabled={verifiedStudents[viewingStudent] === 'verified'}
                            >
                              &times;
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Key Rating Section */}
                    <div className="key-rating-section mb-4">
                      <h3 className="font-bold text-lg mb-2 text-center">Key Rating</h3>
                      <div className="max-w-full overflow-x-auto overscroll-x-contain touch-pan-x">
                      <table className="min-w-[900px] border border-gray-300 rounded-lg mb-4">
                          <thead>
                            <tr className="bg-gray-100">
                              {[
                                'Handwriting', 'Punctuality', 'Initiative', 'Obedience', 'Honesty',
                                'Neatness', 'Attentiveness', 'Respect', 'Attitude', 'Creativity'
                              ].map(label => (
                                <th key={label} className="px-2 py-1">{label}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              {[
                                'handwriting', 'punctuality', 'initiative', 'obedience', 'honesty',
                                'neatness', 'attentiveness', 'respect', 'attitude', 'creativity'
                              ].map(key => (
                                <td key={key}>
                                  <input
                                    type="number"
                                    min="1"
                                    max="5"
                                    value={editResults[viewingStudent]?.[key] || ''}
                                    onChange={e => safeHandleResultChange(viewingStudent, key, e.target.value)}
                                    className="border rounded px-2 py-1 w-16"
                                  />
                                  <div className="text-xs text-muted-foreground mt-1">
                                    {(() => {
                                      const val = Number(editResults[viewingStudent]?.[key]);
                                      if (val === 5) return 'EXCELLENT';
                                      if (val === 4) return 'VERY GOOD';
                                      if (val === 3) return 'SATISFACTORY';
                                      if (val === 2) return 'POOR';
                                      if (val === 1) return 'VERY POOR';
                                      return '';
                                    })()}
                                  </div>
                                </td>
                              ))}
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Comments Section */}
                    <div className="comments-section mt-4 flex flex-col justify-between gap-4 lg:flex-row">
                      <div className="min-w-0 flex-1">
                        <label className="font-semibold">Deans Remark:</label>
                        <textarea
                          className="border rounded px-2 py-1 w-full"
                          rows={2}
                          value={
                            (() => {
                              const avg = Number(editResults[viewingStudent]?.average ?? 0);
                              return getDeansRemark(avg);
                            })()
                          }
                          readOnly
                          disabled
                          placeholder="Deans Remark"
                        />
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col items-center justify-center">
                        <label className="font-semibold">Rector's Signature:</label>
                        <div className="flex items-center mt-2 justify-center">
                          <img
                            src="/assets/images/rector-signature.jpg"
                            alt="Rector's Signature"
                            className="h-16 object-contain"
                            style={{ background: '#fff', borderRadius: '4px', border: '1px solid #eee', padding: '4px' }}
                          />
                        </div>
                      </div>
                      <div className="mt-4 min-w-0 flex-1 lg:mt-0">
                        <label className="font-semibold">Rectors Remark:</label>
                        <textarea
                          className="border rounded px-2 py-1 w-full"
                          rows={2}
                          value={
                            (() => {
                              const avg = Number(editResults[viewingStudent]?.average ?? 0);
                              return getRectorsRemark(avg);
                            })()
                          }
                          readOnly
                          disabled
                          placeholder="Rectors Remark"
                        />
                      </div>
                    </div>

                    {/* Meta Fields Section */}
                    <div className="meta-fields-section mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <label className="font-semibold">Academic Session:</label>
                        <input
                          type="text"
                          className="border rounded px-2 py-1 w-full"
                          value="2026/2027"
                          readOnly
                          disabled
                          placeholder="Academic Session"
                        />
                      </div>
                      {/* --- REMOVED AVERAGE FIELD FROM HERE --- */}
                      <div>
                        <label className="font-semibold">Next Term Begins:</label>
                        <input
                          type="text"
                          className="border rounded px-2 py-1 w-full"
                          value="13/1/2027"
                          readOnly
                          disabled
                          placeholder="Next Term Begins"
                        />
                      </div>
                    </div>

                    {/* Review Button for Individual Student */}
                    <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                      <button
                        className="w-full rounded bg-primary px-4 py-2 text-white transition hover:bg-primary/80 sm:w-auto"
                        onClick={() => handleSaveChanges(viewingStudent)}
                        disabled={verifiedStudents[viewingStudent] === 'verified' || saveLoading}
                      >
                        {saveLoading ? 'Saving...' : 'Save Changes'}
                      </button>
                      <button
                        className="w-full rounded bg-success px-4 py-2 text-white transition hover:bg-success/80 sm:w-auto"
                        onClick={() => handleReviewStudent(viewingStudent)}
                        disabled={verifiedStudents[viewingStudent] === 'reviewed' || verifiedStudents[viewingStudent] === 'verified' || reviewLoading}
                      >
                        {reviewLoading
                          ? 'Marking...'
                          : verifiedStudents[viewingStudent] === 'verified'
                          ? 'Verified'
                          : verifiedStudents[viewingStudent] === 'reviewed'
                          ? 'Reviewed'
                          : 'Mark as Reviewed'}
                      </button>
                    </div>

                    {/* Verification Token Input for Individual Student */}
                    {verifiedStudents[viewingStudent] === 'reviewed' && (
                      <div className="mt-6 flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                        <input
                          type="text"
                          placeholder="Enter verification token"
                          value={studentTokenInput}
                          onChange={e => setStudentTokenInput(e.target.value)}
                          className="w-full rounded border border-border px-3 py-2 sm:w-auto"
                        />
                        <button
                          className="w-full rounded bg-success px-4 py-2 text-white transition hover:bg-success/80 sm:w-auto"
                          onClick={async () => {
                            setStudentVerificationLoading(true);
                            // Call backend to verify this student's result
                            const overallId = editResults[viewingStudent]?._overallId;
                            const res = await fetch(`${API_BASE_URL}/api/results/verify-student`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                resultId: overallId,
                                adminId,
                                token: studentTokenInput
                              })
                            });
                            const data = await res.json();
                            if (res.ok && data.success) {
                              // --- Recalculate and update all positions for the class ---
                              // 1. Build positionsArray [{ studentId, position }]
                              const positionsArray = students.map(student => ({
                                studentId: student._id,
                                position: editResults[student._id]?.position || ''
                              }));
                              // 2. Update all positions in backend
                              await updateAllPositions(students.find(student => String(student._id) === String(viewingStudent))?.className || selectedClass, selectedTerm, positionsArray, selectedAcademicYear);

                              setVerifiedStudents(prev => ({
                                ...prev,
                                [viewingStudent]: 'verified'
                              }));
                              setStudentTokenInput('');
                            } else {
                              alert(data.error || 'Verification failed.');
                            }
                            setStudentVerificationLoading(false);
                          }}
                          disabled={!studentTokenInput || studentVerificationLoading}
                        >
                          {studentVerificationLoading ? 'Verifying...' : 'Verify Result'}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* After all students verified, show token input */}
          {allVerified && (
            <div className="mt-6 flex flex-col items-stretch gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 sm:flex-row sm:items-center sm:p-4">
              <div className="text-sm font-semibold text-success sm:mb-0">
                All students reviewed! Please enter the token to push results.
              </div>
              <input
                type="text"
                placeholder="Enter verification token"
                value={tokenInput}
                onChange={e => setTokenInput(e.target.value)}
                className="w-full rounded border border-border px-3 py-2 sm:w-auto"
              />
              <button
                className="w-full rounded bg-success px-4 py-2 text-white transition hover:bg-success/80 sm:w-auto"
                onClick={handleClassVerification}
                disabled={!tokenInput || classVerificationLoading}
              >
                {classVerificationLoading ? 'Verifying...' : 'Confirm Class Verification'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modal for Subject Removal */}
      {confirmRemoveSubject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="font-bold text-lg mb-4">Remove Subject</h3>
            <p className="mb-4">
              Are you sure you want to <span className="font-semibold text-red-600">remove</span> the subject <br />
              <span className="font-bold text-primary">{confirmRemoveSubject}</span> <br />
              <span className="font-bold">?</span>
            </p>
            <div className="flex flex-col gap-2 mt-6">
              <button
                className="w-full rounded bg-danger px-4 py-2 text-white transition hover:bg-danger/80"
                onClick={() => setShowDeleteConfirmModal({ type: 'individual', subject: confirmRemoveSubject })}
              >
                Remove for This Student Only
              </button>
              <button
                className="w-full rounded bg-warning px-4 py-2 text-white transition hover:bg-warning/80"
                onClick={() => setShowDeleteConfirmModal({ type: 'all', subject: confirmRemoveSubject })}
              >
                Remove for All Students
              </button>
              <button
                className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80"
                onClick={() => setConfirmRemoveSubject(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Additional Confirmation Modal for Individual or General Delete */}
      {showDeleteConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="mb-4 break-words text-lg font-bold">
              {showDeleteConfirmModal.type === 'individual'
                ? 'Confirm Individual Subject Removal'
                : 'Confirm General Subject Removal'}
            </h3>
            <p className="mb-4">
              Are you <span className="font-semibold text-red-600">sure</span> you want to{" "}
              <span className="font-bold">
                remove the subject <span className="text-primary">{showDeleteConfirmModal.subject}</span>
              </span>{" "}
              {showDeleteConfirmModal.type === 'individual'
                ? 'for this student only'
                : 'for all students'}
              ?
            </p>
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center sm:gap-4">
              <button
                className={`w-full rounded px-4 py-2 text-white transition hover:opacity-90 sm:w-auto ${showDeleteConfirmModal.type === 'individual' ? 'bg-danger' : 'bg-warning'}`}
                onClick={async () => {
                  await handleRemoveSubject(
                    showDeleteConfirmModal.subject,
                    showDeleteConfirmModal.type === 'all'
                  );
                  setShowDeleteConfirmModal(null);
                  setConfirmRemoveSubject(null);
                }}
              >
                Yes, Remove
              </button>
              <button
                className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80 sm:w-auto"
                onClick={() => setShowDeleteConfirmModal(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Editing Verified Result */}
      {showEditConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="mb-4 break-words text-lg font-bold">Modify Verified Result?</h3>
            <p className="mb-4 break-words">
              This student's result is already <span className="text-success font-semibold">verified</span>.<br />
              Are you sure you want to modify it? This will set the result back to <span className="text-warning font-semibold">pending</span>.
            </p>
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center sm:gap-4">
              <button
                className="w-full rounded bg-danger px-4 py-2 text-white transition hover:bg-danger/80 sm:w-auto"
                onClick={() => {
                  setShowEditConfirmModal(false);
                  if (pendingEditAction) pendingEditAction();
                  setPendingEditAction(null);
                }}
              >
                Yes, Modify
              </button>
              <button
                className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80 sm:w-auto"
                onClick={() => {
                  setShowEditConfirmModal(false);
                  setPendingEditAction(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Review All Confirmation Modal */}
      {showReviewAllConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="mb-4 break-words text-lg font-bold">Confirm Review All Students</h3>
            <p className="mb-6 break-words">
              Are you sure you want to mark all students as reviewed? This action cannot be undone.
            </p>
            {reviewLoading && (
              <div className="mb-5 text-left" aria-live="polite">
                <div className="mb-2 flex items-center justify-between text-sm text-muted-foreground">
                  <span>Reviewing results…</span>
                  <span>{bulkReviewProgress.completed} / {bulkReviewProgress.total}</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
                    style={{ width: `${bulkReviewProgress.total ? (bulkReviewProgress.completed / bulkReviewProgress.total) * 100 : 0}%` }}
                  />
                </div>
              </div>
            )}
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center sm:gap-4">
              <button
                className="w-full rounded-xl border border-emerald-500 bg-gradient-to-r from-emerald-600 to-green-700 px-4 py-2.5 font-semibold text-white shadow-md shadow-emerald-900/15 transition hover:-translate-y-0.5 hover:from-emerald-500 hover:to-green-600 hover:shadow-lg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300/60 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                onClick={async () => {
                  await handleReviewAllStudents();
                }}
                disabled={reviewLoading}
              >
                {reviewLoading ? 'Reviewing...' : 'Yes, Review All'}
              </button>
              <button
                className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80 sm:w-auto"
                onClick={() => setShowReviewAllConfirmModal(false)}
                disabled={reviewLoading}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VerifyResult;