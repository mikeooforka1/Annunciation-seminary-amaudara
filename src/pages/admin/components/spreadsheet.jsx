import React, { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { TiArrowBackOutline } from "react-icons/ti";
import StudentPositionBoard from '../../../components/StudentPositionBoard';
import SpreadsheetExportHeader from './SpreadsheetExportHeader';
import { FixedSizeList as List } from 'react-window';
import { addToQueue, getQueue, clearQueue } from '../../../utils/offlineQueue';
import { loadOfflineState, saveOfflineState } from '../../../utils/offlineQueue';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';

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
const ACADEMIC_SESSION = "2026/2027";
const NEXT_TERM_BEGINS = "13/1/2027";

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

// ✅ localStorage utility functions for persisting subject order
const STORAGE_KEY_PREFIX = 'spreadsheet_subject_order_';

const saveSubjectOrderToStorage = (classId, term, order, academicYear = '') => {
  if (!classId || !term) return;
  const key = `${STORAGE_KEY_PREFIX}${classId}_${term}_${academicYear || 'unspecified'}`;
  try {
    localStorage.setItem(key, JSON.stringify(order));
  } catch (err) {
    console.error('Failed to save subject order to localStorage:', err);
  }
};

const getSubjectOrderFromStorage = (classId, term, academicYear = '') => {
  if (!classId || !term) return null;
  const key = `${STORAGE_KEY_PREFIX}${classId}_${term}_${academicYear || 'unspecified'}`;
  try {
    // Preserve existing users' saved subject order from the pre-year-aware key.
    const stored = localStorage.getItem(key)
      || localStorage.getItem(`${STORAGE_KEY_PREFIX}${classId}_${term}`);
    const parsed = stored ? JSON.parse(stored) : null;
    return Array.isArray(parsed) ? parsed : null;
  } catch (err) {
    console.error('Failed to load subject order from localStorage:', err);
    return null;
  }
};

const clearSubjectOrderFromStorage = (classId, term, academicYear = '') => {
  if (!classId || !term) return;
  const key = `${STORAGE_KEY_PREFIX}${classId}_${term}_${academicYear || 'unspecified'}`;
  try {
    localStorage.removeItem(key);
  } catch (err) {
    console.error('Failed to clear subject order from localStorage:', err);
  }
};

const Spreadsheet = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const selectedClass = location.state?.selectedClass || "";
  const selectedTerm = location.state?.selectedTerm || "";
  const selectedAcademicYear = location.state?.selectedAcademicYear
    || Object.values(location.state?.editResults || {}).find(result => result?.academicYear)?.academicYear
    || "";
  const isThirdTerm = selectedTerm.toLowerCase() === 'third';
  const [dataError, setDataError] = useState("");
  const [students, setStudents] = useState(Array.isArray(location.state?.students) ? location.state.students : []);
  const [editResults, setEditResults] = useState(location.state?.editResults || {});
  const [subjects, setSubjects] = useState([]);
  const [resultsMap, setResultsMap] = useState({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmRemoveSubject, setConfirmRemoveSubject] = useState(null);
  const [showDeleteConfirmModal, setShowDeleteConfirmModal] = useState(null);
  const [editedStudents, setEditedStudents] = useState(new Set());
  const [showStudentSelectModal, setShowStudentSelectModal] = useState(null);
  const [selectedStudentForDelete, setSelectedStudentForDelete] = useState(null);
  const [studentSearch, setStudentSearch] = useState("");
  const saveQueue = React.useRef({});
  const [subjectsOrder, setSubjectsOrder] = useState([]);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [wasOffline, setWasOffline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [showInstallBtn, setShowInstallBtn] = useState(false);
  const [hasShownOnlineModal, setHasShownOnlineModal] = useState(false);
  const [syncProgress, setSyncProgress] = useState(0);
  const [showSyncRetryModal, setShowSyncRetryModal] = useState(false);
  const [syncRetryProgress, setSyncRetryProgress] = useState(0);
  const [syncRetryMessage, setSyncRetryMessage] = useState("");

  // --- New state for 3-dot dropdown ---
  const [openDropdownSubject, setOpenDropdownSubject] = useState(null);
  const [showAddSubjectAllModal, setShowAddSubjectAllModal] = useState(false);
  const [showAddSubjectIndividualModal, setShowAddSubjectIndividualModal] = useState(false);
  const [newSubjectName, setNewSubjectName] = useState('');
  const [addSubjectStudentSearch, setAddSubjectStudentSearch] = useState('');
  const [selectedStudentForAdd, setSelectedStudentForAdd] = useState(null);
  const [showAddSubjectIndividualConfirm, setShowAddSubjectIndividualConfirm] = useState(false);
  const [addSubjectLoading, setAddSubjectLoading] = useState(false);
  const [addSubjectForSubject, setAddSubjectForSubject] = useState(null);
  const [isExportingPDF, setIsExportingPDF] = useState(false);

  const [resultStatusMap, setResultStatusMap] = useState(location.state?.verifiedStudents || {});

  // ✅ Drag & Drop states for subject reordering
  const [draggedSubject, setDraggedSubject] = useState(null);
  const [dragOverSubject, setDragOverSubject] = useState(null);

  // ✅ Fetch students only (term-independent) - triggered when class changes
  const fetchData = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/user/class/${selectedClass}/all/students`);
      let studentData = await readListResponse(res, ["students", "users"], "Students");
      studentData = Array.isArray(studentData)
        ? [...studentData].sort((a, b) =>
            (a.name || a.fullName || a.username || '').localeCompare(
              b.name || b.fullName || b.username || ''
            )
          )
        : [];
      setStudents(studentData);
    } catch (err) {
      setDataError(err.message || "Unable to load students.");
      setStudents([]);
    }
  };

  // ✅ Fetch results only (term-dependent) - triggered when term or students change
  const fetchResults = async (studentList) => {
    setDataError("");
    try {
      const fetches = studentList.map(student => Promise.all([
        fetch(`${API_BASE_URL}/api/results/student/${student._id}/pushed?className=${selectedClass}&term=${selectedTerm}${selectedAcademicYear ? `&academicYear=${encodeURIComponent(selectedAcademicYear)}` : ''}`)
          .then(res => readListResponse(res, ["results"], "Student results")),
        isThirdTerm
          ? fetch(`${API_BASE_URL}/api/results/student/${student._id}/cumulative-averages?className=${selectedClass}`)
              .then(res => res.ok ? res.json() : null)
              .catch(() => null)
          : Promise.resolve(null)
      ]).then(([results, cumulative]) => ({ studentId: student._id, results, cumulative })));

      const resultsArr = await Promise.all(fetches);
      const allSubjectsSet = new Set();
      const allSubjectsOrdered = [];
      const map = {};
      const editMap = {};
      const statusMap = {};

      resultsArr.forEach(({ studentId, results, cumulative }) => {
        const overallForYear = results.find(r => r.subject === "Overall");
        const recordAcademicYear = overallForYear?.academicYear || results.find(r => r.academicYear)?.academicYear || '';
        const resultsForYear = selectedAcademicYear
          ? (recordAcademicYear === selectedAcademicYear ? results : [])
          : results;
        map[studentId] = {};
        editMap[studentId] = {};
        const subjects = [];

        resultsForYear.forEach(r => {
          if (r.subject && r.subject !== "Overall") {
            subjects.push(r.subject);
            map[studentId][r.subject] = r;
            editMap[studentId][r.subject] = {
              cat: r.firstCatScore || "",
              exam: r.examScore || "",
              grade: r.grade ?? "",
              remark: r.remark ?? "",
              _id: r._id,
              notOffering: false
            };
            if (!allSubjectsSet.has(r.subject)) {
              allSubjectsSet.add(r.subject);
              allSubjectsOrdered.push(r.subject);
            }
          } else if (r.subject === "Overall") {
            map[studentId]._overall = r;
            editMap[studentId]._overall = {
              ...r,
              handwriting: r.handwriting ?? "",
              punctuality: r.punctuality ?? "",
              initiative: r.initiative ?? "",
              obedience: r.obedience ?? "",
              honesty: r.honesty ?? "",
              neatness: r.neatness ?? "",
              attentiveness: r.attentiveness ?? "",
              respect: r.respect ?? "",
              attitude: r.attitude ?? "",
              creativity: r.creativity ?? "",
              firstTermCumulative: r.firstTermCumulative ?? "",
              secondTermCumulative: r.secondTermCumulative ?? "",
              thirdTermCumulative: r.thirdTermCumulative ?? "",
              overallScore: r.overallScore ?? "",
              cumulativePosition: r.cumulativePosition ?? "",
              promoted: r.promoted ?? getPromotionStatus(r.overallScore)
            };
          }
        });

        if (isThirdTerm) {
          if (!editMap[studentId]._overall) editMap[studentId]._overall = {};
          editMap[studentId]._overall.firstTermCumulative = cumulative
            ? cumulative.firstTermCumulative ?? ""
            : editMap[studentId]._overall.firstTermCumulative ?? "";
          editMap[studentId]._overall.secondTermCumulative = cumulative
            ? cumulative.secondTermCumulative ?? ""
            : editMap[studentId]._overall.secondTermCumulative ?? "";
          editMap[studentId]._overall.thirdTermCumulative = cumulative
            ? cumulative.thirdTermCumulative ?? editMap[studentId]._overall.average ?? ""
            : editMap[studentId]._overall.thirdTermCumulative ?? editMap[studentId]._overall.average ?? "";
          editMap[studentId]._overall.overallScore = calculateCumulativeOverall(
            editMap[studentId]._overall.firstTermCumulative,
            editMap[studentId]._overall.secondTermCumulative,
            editMap[studentId]._overall.thirdTermCumulative
          );
          editMap[studentId]._overall.promoted = getPromotionStatus(editMap[studentId]._overall.overallScore);
          editMap[studentId]._overall.cumulativePosition = cumulative?.cumulativePosition
            ?? editMap[studentId]._overall.cumulativePosition
            ?? "";
        }

        editMap[studentId].subjects = subjects;

        allSubjectsOrdered.forEach(subject => {
          if (!subjects.includes(subject)) {
            editMap[studentId][subject] = { notOffering: true };
          }
        });

        // Build status map from the fetched results
        const subjectResults = resultsForYear.filter(r => r.subject && r.subject !== "Overall");
        let isReviewed = false;
        let isVerified = false;
        let isPending = false;

        if (subjectResults.length > 0) {
          isReviewed = subjectResults.every(r => r.reviewed === true && r.pending === false);
          isVerified = subjectResults.every(r => r.verified === true && r.pending === false);
          isPending = subjectResults.some(r => r.pending === true);
        }

        if (isVerified) {
          statusMap[studentId] = 'verified';
        } else if (isReviewed) {
          statusMap[studentId] = 'reviewed';
        } else {
          statusMap[studentId] = 'pending';
        }
      });

      Object.keys(editMap).forEach(studentId => {
        const studentSubjects = Object.keys(editMap[studentId]).filter(s => s !== "_overall" && s !== "subjects" && editMap[studentId][s] && !editMap[studentId][s].notOffering);
        allSubjectsOrdered.forEach(subject => {
          if (!studentSubjects.includes(subject)) {
            editMap[studentId][subject] = { notOffering: true };
          }
        });
      });

      // ✅ Load saved subject order from localStorage and apply it
      const savedOrder = getSubjectOrderFromStorage(selectedClass, selectedTerm, selectedAcademicYear);
      let finalOrder = allSubjectsOrdered;

      if (savedOrder && savedOrder.length > 0) {
        // Merge: keep saved order for existing subjects, add new subjects at the end
        const orderedSubjects = [];
        const addedSubjects = new Set();

        // First, add subjects in the saved order (if they still exist)
        savedOrder.forEach(subject => {
          if (allSubjectsOrdered.includes(subject)) {
            orderedSubjects.push(subject);
            addedSubjects.add(subject);
          }
        });

        // Then, add any new subjects that weren't in the saved order
        allSubjectsOrdered.forEach(subject => {
          if (!addedSubjects.has(subject)) {
            orderedSubjects.push(subject);
          }
        });

        finalOrder = orderedSubjects;
      }

      if (isThirdTerm) {
        const cumulativePositionMap = calculateCumulativePositionMap(
          Object.keys(editMap).map(studentId => ({
            studentId,
            overallScore: editMap[studentId]?._overall?.overallScore
          }))
        );
        Object.keys(editMap).forEach(studentId => {
          if (!editMap[studentId]._overall) editMap[studentId]._overall = {};
          editMap[studentId]._overall.cumulativePosition = cumulativePositionMap[studentId] || "";
        });
      }

      setSubjects(allSubjectsOrdered);
      setSubjectsOrder(finalOrder);
      setResultsMap(map);
      setEditResults(editMap);
      setResultStatusMap(statusMap);
      if (isThirdTerm) {
        fetch(`${API_BASE_URL}/api/results/update-cumulative-positions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ className: selectedClass, academicYear: selectedAcademicYear })
        }).catch(() => {});
      }
      setLoading(false);
    } catch (err) {
      setDataError(err.message || "Unable to load student results.");
      setSubjects([]);
      setSubjectsOrder([]);
      setResultsMap({});
      setEditResults({});
      setResultStatusMap({});
      setLoading(false);
    }
  };

  // ✅ FIRST useEffect: Fetch students when class changes (no term filter)
  useEffect(() => {
    let didSetFromState = false;

    if (
      Array.isArray(location.state?.students) &&
      location.state?.editResults &&
      location.state?.verifiedStudents
    ) {
      const currentStudents = location.state.students.filter(student => student.userLinked !== false);

      // Use pre-loaded data from verify page
      setStudents(currentStudents);

      const allSubjectsOrdered = [];
      const allSubjectsSet = new Set();
      currentStudents.forEach(student => {
        const studentSubjects = location.state.editResults[student._id]?.subjects || [];
        studentSubjects.forEach(subject => {
          if (!allSubjectsSet.has(subject)) {
            allSubjectsSet.add(subject);
            allSubjectsOrdered.push(subject);
          }
        });
      });

      // ✅ Load saved subject order from localStorage and apply it
      const savedOrder = getSubjectOrderFromStorage(selectedClass, selectedTerm, selectedAcademicYear);
      let finalSubjectsOrder = allSubjectsOrdered;

      if (savedOrder && savedOrder.length > 0) {
        // Merge: keep saved order for existing subjects, add new subjects at the end
        const orderedSubjects = [];
        const addedSubjects = new Set();

        // First, add subjects in the saved order (if they still exist)
        savedOrder.forEach(subject => {
          if (allSubjectsOrdered.includes(subject)) {
            orderedSubjects.push(subject);
            addedSubjects.add(subject);
          }
        });

        // Then, add any new subjects that weren't in the saved order
        allSubjectsOrdered.forEach(subject => {
          if (!addedSubjects.has(subject)) {
            orderedSubjects.push(subject);
          }
        });

        finalSubjectsOrder = orderedSubjects;
      }

      setSubjects(allSubjectsOrdered);
      setSubjectsOrder(finalSubjectsOrder);

      const fixedEditResults = {};
      currentStudents.forEach(student => {
        const result = location.state.editResults[student._id] || {};
        fixedEditResults[student._id] = {};

        if (Array.isArray(result.subjects)) {
          fixedEditResults[student._id].subjects = [...result.subjects];
          result.subjects.forEach(subject => {
            fixedEditResults[student._id][subject] = { ...result[subject] };
          });
        }

        [
          "_overallId", "position", "average", "schoolOpened", "present", "absent",
          "teacherComment", "headTeacherRemark", "academicYear", "nextTerm",
          "firstTermCumulative", "secondTermCumulative", "thirdTermCumulative", "overallScore", "cumulativePosition", "promoted",
          "handwriting", "punctuality", "initiative", "obedience", "honesty",
          "neatness", "attentiveness", "respect", "attitude", "creativity"
        ].forEach(field => {
          if (result[field] !== undefined) {
            fixedEditResults[student._id][field] = result[field];
          }
        });

        fixedEditResults[student._id]._overall = {
          handwriting: result.handwriting ?? "",
          punctuality: result.punctuality ?? "",
          initiative: result.initiative ?? "",
          obedience: result.obedience ?? "",
          honesty: result.honesty ?? "",
          neatness: result.neatness ?? "",
          attentiveness: result.attentiveness ?? "",
          respect: result.respect ?? "",
          attitude: result.attitude ?? "",
          creativity: result.creativity ?? "",
          average: result.average ?? "",
          position: result.position ?? "",
          teacherComment: result.teacherComment ?? "",
          headTeacherRemark: result.headTeacherRemark ?? "",
          academicYear: result.academicYear ?? "",
          nextTerm: result.nextTerm ?? "",
          firstTermCumulative: result.firstTermCumulative ?? "",
          secondTermCumulative: result.secondTermCumulative ?? "",
          thirdTermCumulative: result.thirdTermCumulative ?? "",
          overallScore: result.overallScore ?? "",
          cumulativePosition: result.cumulativePosition ?? "",
          promoted: result.promoted ?? getPromotionStatus(result.overallScore),
          _id: result._overallId ?? ""
        };
      });
      setEditResults(fixedEditResults);
      didSetFromState = true;
    }

    if (!navigator.onLine) {
      (async () => {
        const offlineState = await loadOfflineState();
        if (offlineState) {
          setStudents(Array.isArray(offlineState.students) ? offlineState.students : []);
          setEditResults(offlineState.editResults || {});
          setSubjects(offlineState.subjects || []);
          setSubjectsOrder(offlineState.subjectsOrder || []);
        }
      })();
      return;
    }

    if (!selectedClass) return;

    // ✅ Only fetch students if not from location.state
    if (!didSetFromState) {
      setLoading(true);
      fetchData();
    }
  }, [selectedClass, location.state]);  // ✅ REMOVED selectedTerm - only fetch when class changes

  // ✅ SECOND useEffect: Fetch results when term changes (or students changes)
  useEffect(() => {
    if (!navigator.onLine) return;
    if (!selectedClass || !selectedTerm) return;
    if (students.length === 0) return;

    setLoading(true);
    fetchResults(students);
  }, [selectedClass, selectedTerm, students]);  // ✅ Fetches results when term changes

  const handleInputChange = (studentId, subject, field, value) => {
    setEditResults(prev => {
      const updated = { ...prev };
      if (!updated[studentId]) updated[studentId] = {};
      if (!updated[studentId][subject]) updated[studentId][subject] = {};

      let newValue = value;
      if (field === "cat") {
        newValue = value === "" ? "" : Math.max(0, Math.min(Number(value), 30));
        updated[studentId][subject][field] = newValue;
        updated[studentId][subject]["cat1"] = newValue;
      } else if (field === "exam") {
        newValue = value === "" ? "" : Math.max(0, Math.min(Number(value), 70));
        updated[studentId][subject][field] = newValue;
      } else {
        updated[studentId][subject][field] = value;
      }

      if (field === "cat" || field === "exam") {
        const cat = Number(updated[studentId][subject].cat ?? updated[studentId][subject].cat1 ?? 0);
        const exam = Number(updated[studentId][subject].exam ?? 0);
        const total = cat + exam;
        updated[studentId][subject].grade = getGrade(total);
        updated[studentId][subject].remark = getRemark(updated[studentId][subject].grade);
      }

      saveStudentResults(studentId, updated);

      saveOfflineState({
        students,
        editResults: updated,
        subjects,
        subjectsOrder
      });

      return updated;
    });
    setEditedStudents(prev => new Set(prev).add(studentId));
  };

  const handleKeyRatingChange = (studentId, field, value) => {
    setEditResults(prev => {
      const updated = { ...prev };
      if (!updated[studentId]) updated[studentId] = {};
      if (!updated[studentId]._overall) updated[studentId]._overall = {};
      updated[studentId]._overall[field] = value;
      saveStudentResults(studentId, updated);
      saveOfflineState({
        students,
        editResults: updated,
        subjects,
        subjectsOrder
      });
      return updated;
    });
    setEditedStudents(prev => new Set(prev).add(studentId));
  };

  const handleCumulativeChange = (studentId, field, value) => {
    setEditResults(prev => {
      const updated = { ...prev };
      if (!updated[studentId]) updated[studentId] = {};
      if (!updated[studentId]._overall) updated[studentId]._overall = {};
      const nextOverall = { ...updated[studentId]._overall };
      nextOverall[field] = clampCumulativeScore(value);
      nextOverall.overallScore = calculateCumulativeOverall(
        nextOverall.firstTermCumulative,
        nextOverall.secondTermCumulative,
        nextOverall.thirdTermCumulative
      );
      nextOverall.promoted = getPromotionStatus(nextOverall.overallScore);
      updated[studentId] = { ...updated[studentId], _overall: nextOverall };
      saveStudentResults(studentId, updated);
      saveOfflineState({
        students,
        editResults: updated,
        subjects,
        subjectsOrder
      });
      return updated;
    });
    setEditedStudents(prev => new Set(prev).add(studentId));
  };

  const handleRemoveSubjectAll = async (subject) => {
    const subjectResultIds = [];
    Object.keys(editResults).forEach(studentId => {
      const subjObj = editResults[studentId]?.[subject];
      if (subjObj && subjObj._id) {
        subjectResultIds.push(subjObj._id);
      }
    });

    const newSubjects = subjects.filter(s => s !== subject);
    const newSubjectsOrder = subjectsOrder.filter(s => s !== subject);

    setEditResults(prevResults => {
      const updatedResults = { ...prevResults };
      Object.keys(updatedResults).forEach(studentId => {
        if (updatedResults[studentId]) {
          const copy = { ...updatedResults[studentId] };
          delete copy[subject];
          Object.keys(copy).forEach(key => {
            if (key.startsWith(`${subject}_`)) {
              delete copy[key];
            }
          });
          if (Array.isArray(copy.subjects)) {
            copy.subjects = copy.subjects.filter(s => s !== subject);
          }
          updatedResults[studentId] = copy;
        }
      });

      // Save offline state after update
      saveOfflineState({
        students,
        editResults: updatedResults,
        subjects: newSubjects,
        subjectsOrder: newSubjectsOrder
      });

      return updatedResults;
    });

    setSubjects(newSubjects);
    setSubjectsOrder(newSubjectsOrder);

    // ✅ Save to localStorage when subject is removed
    saveSubjectOrderToStorage(selectedClass, selectedTerm, newSubjectsOrder, selectedAcademicYear);

    if (navigator.onLine) {
      for (const resultId of subjectResultIds) {
        try {
          await fetch(`${API_BASE_URL}/api/results/delete/${resultId}`, {
            method: 'DELETE'
          });
        } catch (err) {}
      }
    } else {
      // Queue each delete for syncing later
      for (const resultId of subjectResultIds) {
        await addToQueue({
          type: 'deleteResult',
          resultId
        });
      }
    }
  };

  const handleRemoveSubjectIndividual = async (studentId, subject) => {
    const subjObj = editResults[studentId]?.[subject];
    const resultId = subjObj?._id;

    setEditResults(prev => {
      const updated = { ...prev };
      if (!updated[studentId]) updated[studentId] = {};
      updated[studentId] = { ...updated[studentId] };
      updated[studentId][subject] = { ...updated[studentId][subject], notOffering: true };
      if (Array.isArray(updated[studentId].subjects)) {
        updated[studentId].subjects = updated[studentId].subjects.filter(s => s !== subject);
      }

      // Save offline state after update
      saveOfflineState({
        students,
        editResults: updated,
        subjects,
        subjectsOrder
      });

      return updated;
    });

    if (resultId) {
      if (navigator.onLine) {
        try {
          await fetch(`${API_BASE_URL}/api/results/delete/${resultId}`, {
            method: 'DELETE'
          });
        } catch (err) {}
      } else {
        await addToQueue({
          type: 'deleteResult',
          resultId
        });
      }
    }
  };

  // --- Add Subject for All Students ---
  const handleAddSubjectAll = async () => {
    const subject = newSubjectName.trim();
    if (!subject) return;
    if (subjects.includes(subject)) {
      alert(`Subject "${subject}" already exists.`);
      return;
    }
    setAddSubjectLoading(true);

    const updatedSubjects = [...subjects, subject];
    const updatedSubjectsOrder = [...subjectsOrder, subject];

    // Update local state immediately
    setEditResults(prev => {
      const updated = { ...prev };
      students.forEach(student => {
        if (!updated[student._id]) updated[student._id] = {};
        updated[student._id] = { ...updated[student._id] };
        updated[student._id][subject] = {
          cat: "",
          exam: "",
          grade: "",
          remark: "",
          _id: null,
          notOffering: false
        };
        if (Array.isArray(updated[student._id].subjects)) {
          if (!updated[student._id].subjects.includes(subject)) {
            updated[student._id].subjects = [...updated[student._id].subjects, subject];
          }
        } else {
          updated[student._id].subjects = [subject];
        }
      });

      saveOfflineState({
        students,
        editResults: updated,
        subjects: updatedSubjects,
        subjectsOrder: updatedSubjectsOrder
      });

      return updated;
    });

    setSubjects(updatedSubjects);
    setSubjectsOrder(updatedSubjectsOrder);

    // ✅ Save to localStorage when subject is added
    saveSubjectOrderToStorage(selectedClass, selectedTerm, updatedSubjectsOrder, selectedAcademicYear);

    if (navigator.onLine) {
      try {
        const setRes = await fetch(`${API_BASE_URL}/api/class-subjects/set`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            className: selectedClass,
            term: selectedTerm,
            subjects: updatedSubjects
          }),
        });
        if (!setRes.ok) {
          const err = await setRes.json();
          alert(`Failed to update class subjects: ${err.error || 'Unknown error'}`);
          setAddSubjectLoading(false);
          return;
        }

        let failCount = 0;
        for (const student of students) {
          const addRes = await fetch(`${API_BASE_URL}/api/class-subjects/add-subject-individual`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              studentId: student._id,
              className: selectedClass,
              term: selectedTerm,
              subject
            }),
          });
          if (!addRes.ok) {
            const errData = await addRes.json().catch(() => ({}));
            if (errData.error && !errData.error.includes('already exists')) {
              failCount++;
              console.error(`Failed to add subject for student ${student._id}:`, errData.error);
            }
          }
        }

        if (failCount > 0) {
          alert(`Subject added but failed for ${failCount} student(s). Check console for details.`);
        }

        // Refresh to get _id values from backend
        setLoading(true);
        await fetchData();
      } catch (err) {
        console.error('Error adding subject for all:', err);
        alert('An error occurred while adding the subject.');
      }
    } else {
      // Queue for syncing later
      await addToQueue({
        type: 'addSubjectAll',
        className: selectedClass,
        term: selectedTerm,
        subject,
        studentIds: students.map(s => s._id),
        academicYear: selectedAcademicYear
      });
    }

    setNewSubjectName('');
    setShowAddSubjectAllModal(false);
    setOpenDropdownSubject(null);
    setAddSubjectLoading(false);
  };


// Add this function inside the Spreadsheet component
const handleExportPDF = async () => {
  setIsExportingPDF(true);
  const savedStyles = new Map();
  let openedBoardForExport = false;
  const setTemporaryStyles = (element, styles) => {
    if (!element) return;
    if (!savedStyles.has(element)) savedStyles.set(element, element.getAttribute("style"));
    Object.assign(element.style, styles);
  };
  const waitForRender = () =>
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  try {
    const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a3", compress: true });
    const margin = 8;
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const imageWidth = pageWidth - margin * 2;
    const pageCssWidth = Math.floor(imageWidth * 96 / 25.4);

    const reportHeader = document.getElementById("spreadsheet-export-header");
    const printArea = document.getElementById("printable-table");
    const table = printArea?.querySelector(".results-table");
    const scrollArea = printArea?.querySelector(".spreadsheet-scroll-area");
    const tableFrame = scrollArea?.parentElement;
    const tableHead = table?.querySelector("thead");
    const tableBody = table?.querySelector("tbody");
    const positionBoard = document.getElementById("spreadsheet-position-board");
    const boardSection = positionBoard?.querySelector("section");
    const boardToggle = positionBoard?.querySelector('button[aria-controls="student-position-board-panel"]');
    if (!reportHeader || !printArea || !table || !scrollArea || !tableFrame || !tableHead || !tableBody) {
      throw new Error("The spreadsheet is not ready to export.");
    }

    if (boardToggle?.getAttribute("aria-expanded") !== "true") {
      boardToggle?.click();
      openedBoardForExport = Boolean(boardToggle);
      if (openedBoardForExport) await waitForRender();
    }

    const scaleCanvas = element => {
      const bounds = element.getBoundingClientRect();
      const width = Math.max(1, bounds.width);
      const height = Math.max(1, bounds.height);
      return Math.min(1.5, 16000 / width, 16000 / height, Math.sqrt(32000000 / (width * height)));
    };

    setTemporaryStyles(reportHeader, {
      position: "fixed",
      left: "0",
      top: "0",
      opacity: "0",
      pointerEvents: "none",
      width: `${pageCssWidth}px`,
      maxWidth: "none"
    });
    const headerCanvas = await html2canvas(reportHeader, {
      backgroundColor: "#fff",
      scale: scaleCanvas(reportHeader),
      useCORS: true,
      logging: false,
      windowWidth: pageCssWidth,
      scrollX: 0,
      scrollY: 0,
      onclone: clonedDocument => {
        const clonedHeader = clonedDocument.getElementById("spreadsheet-export-header");
        if (clonedHeader) clonedHeader.style.opacity = "1";
      }
    });
    const reportHeaderImage = headerCanvas.toDataURL("image/png");
    const reportHeaderHeight = Math.min(38, headerCanvas.height / headerCanvas.width * imageWidth);
    const contentTop = margin + reportHeaderHeight + 10;
    const contentHeight = pageHeight - contentTop - margin - 8;

    let hasPdfPage = false;
    let pageNumber = 0;
    const beginPdfPage = title => {
      if (hasPdfPage) pdf.addPage();
      hasPdfPage = true;
      pageNumber += 1;
      pdf.addImage(reportHeaderImage, "PNG", margin, margin, imageWidth, reportHeaderHeight, undefined, "FAST");
      pdf.setFontSize(11);
      pdf.setTextColor(30, 41, 59);
      pdf.text(title, margin, contentTop - 3);
    };
    const addCanvasSlice = (canvas, startY, endY, maxPageWidth, drawContent) => {
      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = maxPageWidth;
      pageCanvas.height = endY - startY;
      const context = pageCanvas.getContext("2d");
      if (!context) throw new Error("The PDF page could not be prepared.");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      drawContent(context, startY);
      const imageData = pageCanvas.toDataURL("image/jpeg", 0.94);
      const heightMm = pageCanvas.height / pageCanvas.width * imageWidth;
      pageCanvas.width = 0;
      pageCanvas.height = 0;
      return { imageData, heightMm };
    };
    const addPageFooter = () => {
      pdf.setFontSize(8);
      pdf.setTextColor(100);
      pdf.text(`Page ${pageNumber}`, pageWidth - margin, pageHeight - 3, { align: "right" });
    };

    setTemporaryStyles(printArea, { width: "max-content", maxWidth: "none", overflow: "visible", background: "#fff" });
    setTemporaryStyles(tableFrame, { width: "max-content", maxWidth: "none", overflow: "visible" });
    setTemporaryStyles(scrollArea, {
      width: "max-content",
      maxWidth: "none",
      height: "auto",
      minHeight: "0",
      maxHeight: "none",
      overflow: "visible",
      position: "static"
    });
    setTemporaryStyles(table, { width: "max-content", minWidth: "max-content" });
    setTemporaryStyles(tableHead, { position: "static" });
    table.querySelectorAll(".sheet-status-column, .sheet-student-column").forEach(cell => {
      setTemporaryStyles(cell, {
        position: "static",
        left: "auto",
        zIndex: "auto",
        width: cell.classList.contains("sheet-status-column") ? "96px" : "200px",
        minWidth: cell.classList.contains("sheet-status-column") ? "96px" : "200px"
      });
    });

    const tableWidth = Math.max(table.scrollWidth, Math.ceil(table.getBoundingClientRect().width));
    setTemporaryStyles(tableFrame, { width: `${tableWidth}px` });
    setTemporaryStyles(scrollArea, { width: `${tableWidth}px` });
    setTemporaryStyles(table, { width: `${tableWidth}px` });

    const tableBounds = table.getBoundingClientRect();
    const tableCanvas = await html2canvas(table, {
      backgroundColor: "#fff",
      scale: scaleCanvas(table),
      useCORS: true,
      logging: false,
      windowWidth: Math.ceil(Math.max(document.documentElement.clientWidth, tableWidth)),
      windowHeight: Math.ceil(Math.max(document.documentElement.clientHeight, table.scrollHeight)),
      scrollX: 0,
      scrollY: 0,
      onclone: clonedDocument => {
        const clonedTable = clonedDocument.querySelector(".results-table");
        if (!clonedTable) return;
        clonedTable.querySelectorAll("input").forEach(input => {
          const value = input.value.trim() || "—";
          const replacement = clonedDocument.createElement("span");
          replacement.textContent = value;
          replacement.style.cssText = [
            "display:inline-block",
            `width:${Math.max(40, input.getBoundingClientRect().width)}px`,
            "padding:4px",
            "border:1px solid #cbd5e1",
            "border-radius:4px",
            "background:#fff",
            "color:#0f172a",
            "font:600 11px Arial,sans-serif",
            "line-height:1.2",
            "text-align:center",
            "box-sizing:border-box"
          ].join(";");
          input.replaceWith(replacement);
        });
        clonedTable.querySelectorAll("button, .subject-dropdown .subject-dropdown").forEach(element => element.remove());
        clonedTable.querySelectorAll("th, td").forEach(cell => {
          cell.style.position = "static";
          cell.style.left = "auto";
          cell.style.top = "auto";
          cell.style.zIndex = "auto";
          cell.style.transition = "none";
        });
      }
    });
    if (!tableCanvas.width || !tableCanvas.height) throw new Error("The spreadsheet could not be rendered for PDF export.");

    const canvasScaleY = tableCanvas.height / Math.max(1, tableBounds.height);
    const tableHeadBounds = tableHead.getBoundingClientRect();
    const headerTop = Math.max(0, Math.floor((tableHeadBounds.top - tableBounds.top) * canvasScaleY));
    const headerHeight = Math.max(1, Math.min(
      tableCanvas.height - headerTop,
      Math.ceil(tableHeadBounds.height * canvasScaleY)
    ));
    const rowEnds = Array.from(tableBody.rows).map(row =>
      Math.min(tableCanvas.height, Math.ceil((row.getBoundingClientRect().bottom - tableBounds.top) * canvasScaleY))
    );
    const findPageEnd = (start, limit) =>
      rowEnds.filter(end => end > start && end <= limit).pop() || limit;

    const tablePageHeight = Math.max(1, Math.floor(tableCanvas.width * contentHeight / imageWidth));
    let tableStart = 0;
    let tablePage = 0;
    while (tableStart < tableCanvas.height) {
      const repeatsTableHeader = tablePage > 0;
      const repeatedHeaderHeight = repeatsTableHeader ? Math.min(headerHeight, tablePageHeight - 1) : 0;
      const bodyCapacity = tablePageHeight - repeatedHeaderHeight;
      let tableEnd = findPageEnd(tableStart, Math.min(tableCanvas.height, tableStart + bodyCapacity));
      if (tableEnd <= tableStart) tableEnd = Math.min(tableCanvas.height, tableStart + bodyCapacity);

      beginPdfPage("Results Spreadsheet");
      const sliceHeight = tableEnd - tableStart + repeatedHeaderHeight;
      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = tableCanvas.width;
      pageCanvas.height = sliceHeight;
      const context = pageCanvas.getContext("2d");
      if (!context) throw new Error("The PDF page could not be prepared.");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      if (repeatsTableHeader) {
        context.drawImage(tableCanvas, 0, headerTop, tableCanvas.width, repeatedHeaderHeight, 0, 0, tableCanvas.width, repeatedHeaderHeight);
      }
      context.drawImage(
        tableCanvas,
        0,
        tableStart,
        tableCanvas.width,
        tableEnd - tableStart,
        0,
        repeatedHeaderHeight,
        tableCanvas.width,
        tableEnd - tableStart
      );
      const imageData = pageCanvas.toDataURL("image/jpeg", 0.94);
      const imageHeight = sliceHeight / tableCanvas.width * imageWidth;
      pageCanvas.width = 0;
      pageCanvas.height = 0;

      pdf.addImage(imageData, "JPEG", margin, contentTop, imageWidth, imageHeight, undefined, "FAST");
      addPageFooter();
      tableStart = tableEnd;
      tablePage += 1;
    }

    if (boardSection && positionBoard) {
      setTemporaryStyles(positionBoard, { width: `${pageCssWidth}px`, maxWidth: "none" });
      setTemporaryStyles(boardSection, {
        width: `${pageCssWidth}px`,
        maxWidth: "none",
        overflow: "visible",
        margin: "0",
        boxShadow: "none"
      });
      boardSection.querySelectorAll(".overflow-y-auto").forEach(element => {
        setTemporaryStyles(element, { height: "auto", maxHeight: "none", overflow: "visible" });
      });

      const boardScale = scaleCanvas(boardSection);
      const boardBounds = boardSection.getBoundingClientRect();
      const boardCanvas = await html2canvas(boardSection, {
        backgroundColor: "#fff",
        scale: boardScale,
        useCORS: true,
        logging: false,
        windowWidth: pageCssWidth,
        windowHeight: Math.ceil(Math.max(pageCssWidth, boardSection.scrollHeight)),
        scrollX: 0,
        scrollY: 0,
        onclone: clonedDocument => {
          clonedDocument.querySelectorAll("#spreadsheet-position-board button").forEach(button => button.remove());
        }
      });
      const boardScaleY = boardCanvas.height / Math.max(1, boardBounds.height);
      const boardRows = Array.from(positionBoard.querySelectorAll("#student-position-board-panel .overflow-y-auto > div"))
        .map(row => Math.min(boardCanvas.height, Math.ceil((row.getBoundingClientRect().bottom - boardBounds.top) * boardScaleY)));
      const boardPageHeight = Math.max(1, Math.floor(boardCanvas.width * contentHeight / imageWidth));
      let boardStart = 0;
      while (boardStart < boardCanvas.height) {
        const boardLimit = Math.min(boardCanvas.height, boardStart + boardPageHeight);
        const boardEnd = boardRows.filter(end => end > boardStart && end <= boardLimit).pop() || boardLimit;
        beginPdfPage("Class Position Board");
        const slice = addCanvasSlice(boardCanvas, boardStart, boardEnd, boardCanvas.width, (context, start) => {
          context.drawImage(boardCanvas, 0, start, boardCanvas.width, boardEnd - start, 0, 0, boardCanvas.width, boardEnd - start);
        });
        pdf.addImage(slice.imageData, "JPEG", margin, contentTop, imageWidth, slice.heightMm, undefined, "FAST");
        addPageFooter();
        boardStart = boardEnd;
      }
    }

    pdf.setProperties({
      title: `${selectedClass.toUpperCase()} Results Spreadsheet`,
      subject: `${selectedTerm} term ${ACADEMIC_SESSION}`
    });
    const fileName = `${selectedClass || "class"}_${ACADEMIC_SESSION}_${selectedTerm || "term"}_Results.pdf`
      .replace(/[<>:"/\\|?*]+/g, "_");
    pdf.save(fileName);
  } catch (error) {
    console.error('Export failed:', error);
    alert(error.message || "Failed to export PDF.");
  } finally {
    if (openedBoardForExport) {
      const toggle = document.querySelector('#spreadsheet-position-board button[aria-controls="student-position-board-panel"]');
      if (toggle?.getAttribute("aria-expanded") === "true") toggle.click();
    }
    savedStyles.forEach((style, element) => {
      if (style === null) element.removeAttribute("style");
      else element.setAttribute("style", style);
    });
    setIsExportingPDF(false);
  }
};
  // --- Add Subject for Individual Student ---
  const handleAddSubjectIndividual = async () => {
    const subject = addSubjectForSubject || newSubjectName.trim();
    if (!subject || !selectedStudentForAdd) return;
    setAddSubjectLoading(true);

    const needsNewSubjectColumn = !subjects.includes(subject);
    const updatedSubjects = needsNewSubjectColumn ? [...subjects, subject] : subjects;
    const updatedSubjectsOrder = needsNewSubjectColumn ? [...subjectsOrder, subject] : subjectsOrder;

    // Update local state immediately
    setEditResults(prev => {
      const updated = { ...prev };
      if (!updated[selectedStudentForAdd]) updated[selectedStudentForAdd] = {};
      updated[selectedStudentForAdd] = { ...updated[selectedStudentForAdd] };
      updated[selectedStudentForAdd][subject] = {
        cat: "",
        exam: "",
        grade: "",
        remark: "",
        _id: null,
        notOffering: false
      };
      if (Array.isArray(updated[selectedStudentForAdd].subjects)) {
        if (!updated[selectedStudentForAdd].subjects.includes(subject)) {
          updated[selectedStudentForAdd].subjects = [...updated[selectedStudentForAdd].subjects, subject];
        }
      } else {
        updated[selectedStudentForAdd].subjects = [subject];
      }

      // If new subject column, mark all other students as notOffering
      if (needsNewSubjectColumn) {
        students.forEach(student => {
          if (student._id !== selectedStudentForAdd) {
            if (!updated[student._id]) updated[student._id] = {};
            updated[student._id] = { ...updated[student._id] };
            if (!updated[student._id][subject]) {
              updated[student._id][subject] = { notOffering: true };
            }
          }
        });
      }

      // Save offline state after update
      saveOfflineState({
        students,
        editResults: updated,
        subjects: updatedSubjects,
        subjectsOrder: updatedSubjectsOrder
      });

      return updated;
    });

    if (needsNewSubjectColumn) {
      setSubjects(updatedSubjects);
      setSubjectsOrder(updatedSubjectsOrder);
      // ✅ Save to localStorage when new subject is added for individual
      saveSubjectOrderToStorage(selectedClass, selectedTerm, updatedSubjectsOrder, selectedAcademicYear);
    }

    if (navigator.onLine) {
      try {
        if (needsNewSubjectColumn) {
          const setRes = await fetch(`${API_BASE_URL}/api/class-subjects/set`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              className: selectedClass,
              term: selectedTerm,
              subjects: updatedSubjects
            }),
          });
          if (!setRes.ok) {
            const err = await setRes.json();
            alert(`Failed to update class subjects: ${err.error || 'Unknown error'}`);
            setAddSubjectLoading(false);
            return;
          }
        }

        const addRes = await fetch(`${API_BASE_URL}/api/class-subjects/add-subject-individual`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            studentId: selectedStudentForAdd,
            className: selectedClass,
            term: selectedTerm,
            subject
          }),
        });

        if (!addRes.ok) {
          const errData = await addRes.json().catch(() => ({}));
          alert(`Failed to add subject: ${errData.error || 'Unknown error'}`);
          setAddSubjectLoading(false);
          return;
        }

        // Refresh to get _id values from backend
        setLoading(true);
        await fetchData();
      } catch (err) {
        console.error('Error adding subject for individual:', err);
        alert('An error occurred while adding the subject.');
      }
    } else {
      // Queue for syncing later
      await addToQueue({
        type: 'addSubjectIndividual',
        className: selectedClass,
        term: selectedTerm,
        subject,
        studentId: selectedStudentForAdd,
        needsNewSubjectColumn,
        allSubjects: updatedSubjects
      });
    }

    setNewSubjectName('');
    setSelectedStudentForAdd(null);
    setShowAddSubjectIndividualConfirm(false);
    setShowAddSubjectIndividualModal(false);
    setAddSubjectForSubject(null);
    setOpenDropdownSubject(null);
    setAddSubjectLoading(false);
  };

  const fetchUpdatedResultsForEdited = async () => {
    const updatedEditResults = { ...editResults };
    for (const studentId of editedStudents) {
      const res = await fetch(`${API_BASE_URL}/api/results/student/${studentId}/pushed?className=${selectedClass}&term=${selectedTerm}${selectedAcademicYear ? `&academicYear=${encodeURIComponent(selectedAcademicYear)}` : ''}`);
      const results = await readListResponse(res, ["results"], "Student results");
      const overallForYear = results.find(r => r.subject === "Overall");
      const recordAcademicYear = overallForYear?.academicYear || results.find(r => r.academicYear)?.academicYear || '';
      const resultsForYear = selectedAcademicYear
        ? (recordAcademicYear === selectedAcademicYear ? results : [])
        : results;
      const studentResult = {};
      const subjects = [];
      resultsForYear.forEach(r => {
        if (r.subject && r.subject !== "Overall") {
          subjects.push(r.subject);
          studentResult[r.subject] = {
            cat: r.firstCatScore || "",
            exam: r.examScore || "",
            grade: r.grade ?? "",
            remark: r.remark ?? "",
            _id: r._id,
            notOffering: false
          };
        } else if (r.subject === "Overall") {
          studentResult._overall = {
            ...r,
            handwriting: r.handwriting ?? "",
            punctuality: r.punctuality ?? "",
            initiative: r.initiative ?? "",
            obedience: r.obedience ?? "",
            honesty: r.honesty ?? "",
            neatness: r.neatness ?? "",
            attentiveness: r.attentiveness ?? "",
            respect: r.respect ?? "",
            attitude: r.attitude ?? "",
            creativity: r.creativity ?? ""
          };
        }
      });
      studentResult.subjects = subjects;
      updatedEditResults[studentId] = studentResult;
    }
    setEditResults(updatedEditResults);
  };

  async function saveStudentResults(studentId, nextEditResults = null) {
    const results = nextEditResults || editResults;
    const action = {
      type: 'saveStudentResults',
      studentId,
      results,
      subjects,
    };

    if (!navigator.onLine) {
      await addToQueue(action);
      return;
    }

    saveQueue.current[studentId] = (saveQueue.current[studentId] || Promise.resolve()).then(async () => {
      for (const subject of subjects) {
        const subjEdit = results[studentId]?.[subject];
        if (subjEdit && !subjEdit.notOffering && subjEdit._id) {
          await fetch(`${API_BASE_URL}/api/results/update/${subjEdit._id}`, {
            method: 'PUT',
            body: JSON.stringify({
              firstCatScore: Number(subjEdit.cat ?? subjEdit.cat1 ?? 0),
              examScore: Number(subjEdit.exam ?? 0),
              grade: subjEdit.grade ?? "",
              remark: subjEdit.remark ?? "",
              reviewed: false,
              pending: true,
              verified: false
            }),
            headers: { 'Content-Type': 'application/json' }
          });
        }
      }
      const overall = results[studentId]?._overall;
      if (overall && overall._id) {
        await fetch(`${API_BASE_URL}/api/results/update/${overall._id}`, {
          method: 'PUT',
          body: JSON.stringify({
            handwriting: overall.handwriting,
            punctuality: overall.punctuality,
            initiative: overall.initiative,
            obedience: overall.obedience,
            honesty: overall.honesty,
            neatness: overall.neatness,
            attentiveness: overall.attentiveness,
            respect: overall.respect,
            attitude: overall.attitude,
            creativity: overall.creativity,
            ...(isThirdTerm ? {
              firstTermCumulative: overall.firstTermCumulative,
              secondTermCumulative: overall.secondTermCumulative,
              thirdTermCumulative: overall.thirdTermCumulative,
              overallScore: overall.overallScore,
              cumulativePosition: overall.cumulativePosition || undefined,
              promoted: overall.promoted || undefined
            } : {}),
            reviewed: false,
            pending: true,
            verified: false
          }),
          headers: { 'Content-Type': 'application/json' }
        });
      }
      await clearQueue();
    }).catch(() => {});
  }

  const handleSaveAll = async () => {
    setSaving(true);
    for (const studentId of editedStudents) {
      for (const subject of subjects) {
        const subjEdit = editResults[studentId][subject];
        if (subjEdit && !subjEdit.notOffering && subjEdit._id) {
          await fetch(`${API_BASE_URL}/api/results/update/${subjEdit._id}`, {
            method: 'PUT',
            body: JSON.stringify({
              firstCatScore: Number(subjEdit.cat ?? subjEdit.cat1 ?? 0),
              examScore: Number(subjEdit.exam ?? 0),
              grade: subjEdit.grade ?? "",
              remark: subjEdit.remark ?? "",
              reviewed: false,
              pending: true,
              verified: false
            }),
            headers: { 'Content-Type': 'application/json' }
          });
        }
      }
      const overall = editResults[studentId]._overall;
      if (overall && overall._id) {
        await fetch(`${API_BASE_URL}/api/results/update/${overall._id}`, {
          method: 'PUT',
          body: JSON.stringify({
            handwriting: overall.handwriting,
            punctuality: overall.punctuality,
            initiative: overall.initiative,
            obedience: overall.obedience,
            honesty: overall.honesty,
            neatness: overall.neatness,
            attentiveness: overall.attentiveness,
            respect: overall.respect,
            attitude: overall.attitude,
            creativity: overall.creativity,
            ...(isThirdTerm ? {
              firstTermCumulative: overall.firstTermCumulative,
              secondTermCumulative: overall.secondTermCumulative,
              thirdTermCumulative: overall.thirdTermCumulative,
              overallScore: overall.overallScore,
              cumulativePosition: overall.cumulativePosition || undefined,
              promoted: overall.promoted || undefined
            } : {}),
            reviewed: false,
            pending: true,
            verified: false
          }),
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }
    setSaving(false);
    await fetchUpdatedResultsForEdited();
    setEditedStudents(new Set());
    alert("All changes saved!");
  };

  useEffect(() => {
  async function syncQueuedActions(queue) {
    setSyncProgress(0);
   // Collect subjects added offline so we can sync their scores after
    const addedSubjects = [];
    const total = queue.length;
    let done = 0;
    let syncFailed = false;

    for (const action of queue) {
      try {
        if (action.type === 'saveStudentResults') {
          for (const subject of action.subjects) {
            const subjEdit = action.results[action.studentId]?.[subject];
            if (subjEdit && !subjEdit.notOffering && subjEdit._id) {
              await fetch(`${API_BASE_URL}/api/results/update/${subjEdit._id}`, {
                method: 'PUT',
                body: JSON.stringify({
                  firstCatScore: Number(subjEdit.cat ?? subjEdit.cat1 ?? 0),
                  examScore: Number(subjEdit.exam ?? 0),
                  grade: subjEdit.grade ?? "",
                  remark: subjEdit.remark ?? "",
                  reviewed: false,
                  pending: true,
                  verified: false
                }),
                headers: { 'Content-Type': 'application/json' }
              });
            }
          }
          const overall = action.results[action.studentId]?._overall;
          if (overall && overall._id) {
            await fetch(`${API_BASE_URL}/api/results/update/${overall._id}`, {
              method: 'PUT',
              body: JSON.stringify({
                handwriting: overall.handwriting,
                punctuality: overall.punctuality,
                initiative: overall.initiative,
                obedience: overall.obedience,
                honesty: overall.honesty,
                neatness: overall.neatness,
                attentiveness: overall.attentiveness,
                respect: overall.respect,
                attitude: overall.attitude,
                creativity: overall.creativity,
                ...(isThirdTerm ? {
                  firstTermCumulative: overall.firstTermCumulative,
                  secondTermCumulative: overall.secondTermCumulative,
                  thirdTermCumulative: overall.thirdTermCumulative,
                  overallScore: overall.overallScore,
                  cumulativePosition: overall.cumulativePosition || undefined,
                  promoted: overall.promoted || undefined
                } : {}),
                reviewed: false,
                pending: true,
                verified: false
              }),
              headers: { 'Content-Type': 'application/json' }
            });
          }
        } else if (action.type === 'deleteResult') {
          await fetch(`${API_BASE_URL}/api/results/delete/${action.resultId}`, {
            method: 'DELETE'
          });
        } else if (action.type === 'addSubjectAll') {
          const currentSubjectsRes = await fetch(`${API_BASE_URL}/api/class-subjects/${action.className}?term=${action.term}`);
          const currentSubjects = await currentSubjectsRes.json();
          if (!currentSubjects.includes(action.subject)) {
            await fetch(`${API_BASE_URL}/api/class-subjects/set`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                className: action.className,
                term: action.term,
                subjects: [...currentSubjects, action.subject]
              }),
            });
          }
          for (const studentId of action.studentIds) {
            await fetch(`${API_BASE_URL}/api/class-subjects/add-subject-individual`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                studentId,
                className: action.className,
                term: action.term,
                subject: action.subject
              }),
            }).catch(() => {});
          }
          // Track for score sync
          addedSubjects.push({
            subject: action.subject,
            studentIds: action.studentIds,
            className: action.className,
            term: action.term
          });
        } else if (action.type === 'addSubjectIndividual') {
          if (action.needsNewSubjectColumn) {
            const currentSubjectsRes = await fetch(`${API_BASE_URL}/api/class-subjects/${action.className}?term=${action.term}`);
            const currentSubjects = await currentSubjectsRes.json();
            if (!currentSubjects.includes(action.subject)) {
              await fetch(`${API_BASE_URL}/api/class-subjects/set`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  className: action.className,
                  term: action.term,
                  subjects: [...currentSubjects, action.subject]
                }),
              });
            }
          }
          await fetch(`${API_BASE_URL}/api/class-subjects/add-subject-individual`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              studentId: action.studentId,
              className: action.className,
              term: action.term,
              subject: action.subject
            }),
          }).catch(() => {});
          // Track for score sync
          addedSubjects.push({
            subject: action.subject,
            studentIds: [action.studentId],
            className: action.className,
            term: action.term
          });
        }
      } catch (err) {
        syncFailed = true;
        console.error('Error syncing queued action:', err);
        break;
      }
      done++;
      setSyncProgress(Math.round((done / total) * 100));
    }

    // After all add-subject actions, sync offline scores for newly added subjects
    if (addedSubjects.length > 0) {
      const offlineState = await loadOfflineState();
      const offlineEditResults = offlineState?.editResults || editResults;

      for (const added of addedSubjects) {
        for (const studentId of added.studentIds) {
          const offlineSubjEdit = offlineEditResults[studentId]?.[added.subject];
          if (
            offlineSubjEdit &&
            !offlineSubjEdit.notOffering &&
            (Number(offlineSubjEdit.cat ?? offlineSubjEdit.cat1 ?? 0) !== 0 ||
             Number(offlineSubjEdit.exam ?? 0) !== 0)
          ) {
            try {
              const resArr = await fetch(
                `${API_BASE_URL}/api/results/student/${studentId}/pushed?className=${added.className}&term=${added.term}`
              ).then(r => readListResponse(r, ["results"], "Student results"));

              const matchingResult = resArr.find(r => r.subject === added.subject);
              if (matchingResult && matchingResult._id) {
                const cat = Number(offlineSubjEdit.cat ?? offlineSubjEdit.cat1 ?? 0);
                const exam = Number(offlineSubjEdit.exam ?? 0);
                const total = cat + exam;
                await fetch(`${API_BASE_URL}/api/results/update/${matchingResult._id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    firstCatScore: cat,
                    examScore: exam,
                    grade: getGrade(total),
                    remark: getRemark(getGrade(total)),
                    reviewed: false,
                    pending: true,
                    verified: false
                  }),
                  headers: { 'Content-Type': 'application/json' }
                });
              }
            } catch (err) {
              console.error(`Error syncing scores for ${added.subject} / ${studentId}:`, err);
            }
          }
        }
      }
    }

    if (!syncFailed) {
      await clearQueue();
      setSyncMessage("Offline changes have been synced to the online database.");
      await fetchData();
      setSyncing(false);
      setWasOffline(false);
      setShowSyncRetryModal(false);
    } else {
      setSyncMessage("Sync interrupted due to connection issues. Your changes are safe and will sync automatically when the connection is restored.");
      setSyncing(false);
      setShowSyncRetryModal(true);
      setSyncRetryProgress(syncProgress);
      setSyncRetryMessage("Sync failed due to poor or lost connection. Progress: " + syncProgress + "%. Retrying when connection is restored...");
      // Do NOT clear the queue, so it will retry on next connection
    }
  }

  async function checkUnsyncedQueue() {
    const queue = await getQueue();
    const hasUnsyncedChanges = queue && queue.length > 0;

    if (hasUnsyncedChanges && navigator.onLine) {
      setSyncMessage("Unsynced offline changes detected. Syncing to online database...");
      setShowSyncModal(true);
      setSyncing(true);

      await syncQueuedActions(queue);
    } else if (navigator.onLine && !hasUnsyncedChanges) {
      setShowSyncModal(false);
      setSyncing(false);
      setShowSyncRetryModal(false);
    }
  }

  if (navigator.onLine) {
    checkUnsyncedQueue();
  }

  window.addEventListener('online', checkUnsyncedQueue);

  return () => window.removeEventListener('online', checkUnsyncedQueue);
}, []);

// ...existing code...

  useEffect(() => {
    function handleOffline() {
      setSyncMessage("You are now working offline. Changes will sync when online.");
      setShowSyncModal(true);
      setWasOffline(true);
    }

    window.addEventListener('offline', handleOffline);

    if (!navigator.onLine) {
      setWasOffline(true);
      handleOffline();
    }

    return () => {
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    function handleBeforeInstallPrompt(e) {
      e.preventDefault();
      setDeferredPrompt(e);
      setShowInstallBtn(true);
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  }, []);

  useEffect(() => {
    if (students.length > 0) {
      const studentTotals = students.map(student => {
        const studentId = student._id;
        let totalScore = 0;
        let subjectCount = 0;
        const result = editResults[student._id];
        if (result) {
          subjectsOrder.forEach(subject => {
            const subjEdit = result[subject];
            if (subjEdit && !subjEdit.notOffering) {
              const cat = Number(subjEdit.cat ?? subjEdit.cat1 ?? 0);
              const exam = Number(subjEdit.exam ?? 0);
              if (cat !== 0 || exam !== 0) {
                totalScore += cat + exam;
                subjectCount += 1;
              }
            }
          });
        }
        if (subjectCount === 0 && result) {
          subjectCount = subjectsOrder.filter(
            s => result[s] && !result[s].notOffering
          ).length;
        }
        let average = subjectCount > 0 ? totalScore / subjectCount : 0;
        if (average > 100) average = 100;
        return {
          studentId,
          totalScore,
          average: Number(average.toFixed(1)),
        };
      });

      const sorted = [...studentTotals].sort((a, b) => b.average - a.average);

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

      const cumulativePositionMap = isThirdTerm
        ? calculateCumulativePositionMap(students.map(student => {
            const studentId = student._id;
            const currentOverall = editResults[studentId]?._overall || {};
            const thirdTermAverage = studentTotals.find(item => item.studentId === studentId)?.average ?? '';
            return {
              studentId,
              overallScore: calculateCumulativeOverall(
                currentOverall.firstTermCumulative,
                currentOverall.secondTermCumulative,
                thirdTermAverage
              )
            };
          }))
        : {};

      setEditResults(prev => {
        let changed = false;
        const updated = { ...prev };
        students.forEach(student => {
          const studentId = student._id;
          const autoAverage = studentTotals.find(s => s.studentId === studentId)?.average || 0;
          const autoPosition = positionMap[studentId]
            ? `${positionMap[studentId]}${positionMap[studentId] === 1 ? 'st' : positionMap[studentId] === 2 ? 'nd' : positionMap[studentId] === 3 ? 'rd' : 'th'}`
            : '';
          const currentResult = prev[studentId];
          const currentOverall = currentResult?._overall || {};
          if (currentOverall.manualPosition === true) return;

          const derivedOverall = {
            average: autoAverage,
            position: autoPosition,
            teacherComment: getDeansRemark(autoAverage),
            headTeacherRemark: getRectorsRemark(autoAverage),
          };
          if (isThirdTerm) {
            derivedOverall.thirdTermCumulative = clampCumulativeScore(autoAverage);
            derivedOverall.overallScore = calculateCumulativeOverall(
              currentOverall.firstTermCumulative,
              currentOverall.secondTermCumulative,
              derivedOverall.thirdTermCumulative
            );
            derivedOverall.promoted = getPromotionStatus(derivedOverall.overallScore);
            derivedOverall.cumulativePosition = cumulativePositionMap[studentId] || '';
          }

          const hasChanged = !currentResult?._overall
            || Object.entries(derivedOverall).some(([field, value]) => currentOverall[field] !== value);
          if (hasChanged) {
            updated[studentId] = {
              ...(currentResult || {}),
              _overall: { ...currentOverall, ...derivedOverall },
            };
            changed = true;
          }
        });
        return changed ? updated : prev;
      });
    }
  }, [students, editResults, subjectsOrder, isThirdTerm]);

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

  // ✅ Drag & Drop Handlers for Subject Reordering
  const handleDragStart = (subject) => {
    setDraggedSubject(subject);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragEnter = (subject) => {
    if (draggedSubject && draggedSubject !== subject) {
      setDragOverSubject(subject);
    }
  };

  const handleDragLeave = () => {
    setDragOverSubject(null);
  };

  const handleDropSubject = (targetSubject) => {
    if (!draggedSubject || draggedSubject === targetSubject) {
      setDraggedSubject(null);
      setDragOverSubject(null);
      return;
    }

    // Reorder subjects in subjectsOrder
    const draggedIndex = subjectsOrder.indexOf(draggedSubject);
    const targetIndex = subjectsOrder.indexOf(targetSubject);

    if (draggedIndex === -1 || targetIndex === -1) {
      setDraggedSubject(null);
      setDragOverSubject(null);
      return;
    }

    const newOrder = [...subjectsOrder];
    newOrder.splice(draggedIndex, 1);
    newOrder.splice(targetIndex, 0, draggedSubject);

    setSubjectsOrder(newOrder);
    setDraggedSubject(null);
    setDragOverSubject(null);

    // ✅ Save to localStorage for persistence across page refresh/navigation
    saveSubjectOrderToStorage(selectedClass, selectedTerm, newOrder, selectedAcademicYear);

    // Also save to offline state
    saveOfflineState({
      students,
      editResults,
      subjects,
      subjectsOrder: newOrder
    });
  };
  function getRemark(grade) {
    if (grade === "A1") return "Excellent";
    if (grade === "B2" || grade === "B3") return "Very Good";
    if (grade === "C4" || grade === "C5" || grade === "C6") return "Good";
    if (grade === "D7" || grade === "E8") return "Pass";
    if (grade === "F9") return "Fail";
    return "";
  }
  function getRectorsRemark(average) {
    if (average >= 70) return "Excellent result, keep it up";
    if (average >= 65) return "Very good result";
    if (average >= 60) return "Good performance";
    if (average >= 50) return "Average result, work harder";
    return "Below average";
  }
  function getDeansRemark(average) {
    if (average >= 70) return "Exceptional result, sustain this excellence";
    if (average >= 65) return "High quality performance";
    if (average >= 60) return "Competent work";
    if (average >= 50) return "Middle-of-the road, strive for more";
    return "Not meeting the required benchmark";
  }

  const anyReviewedOrVerified = students.some(
    s => resultStatusMap[s._id] === 'reviewed' || resultStatusMap[s._id] === 'verified'
  );

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(e) {
      if (openDropdownSubject && !e.target.closest('.subject-dropdown')) {
        setOpenDropdownSubject(null);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [openDropdownSubject]);

  const [resetLoading, setResetLoading] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);
  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);
  const [showOfflineResetModal, setShowOfflineResetModal] = useState(false);

  // --- Reset All Results to Pending ---
  const handleResetToPending = async () => {
    setShowResetConfirmModal(false);
    setResetLoading(true);

    try {
      // Use the new batch endpoint for efficiency
      await fetch(`${API_BASE_URL}/api/results/reset-all-to-pending`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          className: selectedClass,
          term: selectedTerm,
          academicYear: selectedAcademicYear
        })
      });

      // Update the local status map immediately
      const updatedStatusMap = {};
      students.forEach(student => {
        updatedStatusMap[student._id] = 'pending';
      });
      setResultStatusMap(updatedStatusMap);

      alert('All results have been reset to pending. You can now edit.');

      // Refresh data to reflect changes - reload editResults from backend
      setLoading(true);
      await fetchData();
      await fetchResults(students);
    } catch (err) {
      console.error('Error resetting to pending:', err);
      alert('An error occurred while resetting results.');
    }

    setResetLoading(false);
  };
  return (
    <>
    {isExportingPDF && (
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
        role="status"
        aria-live="polite"
        aria-busy="true"
        aria-labelledby="pdf-export-title"
      >
        <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/30 bg-white shadow-2xl shadow-slate-950/30">
          <div className="h-1.5 overflow-hidden bg-blue-100">
            <div className="h-full w-1/3 animate-[pdf-export-progress_1.4s_ease-in-out_infinite] rounded-full bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-600" />
          </div>
          <div className="flex items-center gap-4 p-5 sm:p-6">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
              <span className="h-6 w-6 animate-spin rounded-full border-[3px] border-indigo-200 border-t-indigo-700" />
            </span>
            <div className="min-w-0">
              <h2 id="pdf-export-title" className="text-base font-extrabold text-slate-900 sm:text-lg">
                Preparing your PDF
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">
                Creating the full spreadsheet and position board. Please keep this page open.
              </p>
            </div>
          </div>
        </div>
      </div>
    )}
    <div
      className="min-h-screen min-w-0 bg-slate-50/60 px-2 py-3 sm:px-4 sm:py-4 lg:px-6"
      inert={isExportingPDF ? "" : undefined}
      aria-hidden={isExportingPDF ? "true" : undefined}
      aria-busy={isExportingPDF}
    >
      {dataError && <div role="alert" className="m-4 rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">{dataError}</div>}
      {/* Online/Offline Status Indicator */}
      <div className="mb-4 flex items-center">
        <span
          style={{
            display: "inline-block",
            width: 12,
            height: 12,
            borderRadius: "50%",
            background: navigator.onLine ? "#22c55e" : "#f87171",
            marginRight: 8,
            border: "1px solid #222"
          }}
        ></span>
        <span className="font-bold" style={{ color: navigator.onLine ? "#22c55e" : "#f87171" }}>
          {navigator.onLine ? "Online" : "Offline"}
        </span>
      </div>
      {/* Back Button */}
      <button
        className="mb-4 flex w-full items-center justify-center rounded bg-gray-200 px-3 py-2 font-semibold text-gray-800 transition hover:bg-gray-300 sm:w-auto sm:justify-start"
        onClick={() =>
          navigate("/admin/verify", {
            state: {
              selectedClass,
              selectedTerm,
              selectedAcademicYear,
            },
          })
        }
      >
        <TiArrowBackOutline className="mr-2" size={20} />
        Back to Student List
      </button>

      <h2 className="mb-5 break-words text-xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
        Spreadsheet View for {selectedClass.toUpperCase()}
        {selectedTerm && ` (${selectedTerm.charAt(0).toUpperCase() + selectedTerm.slice(1)} Term)`}
        {selectedAcademicYear && ` · ${selectedAcademicYear}`}
      </h2>

      {anyReviewedOrVerified && (
        <div className="mb-4 break-words rounded bg-yellow-100 p-3 text-center text-sm font-semibold text-yellow-800 sm:p-2 sm:text-base">
    You cannot modify results here after review or verification. You can do that individually in the main page.
    <br />
    <button
      className="mt-2 w-full break-words rounded bg-red-600 px-4 py-2 font-semibold text-white transition hover:bg-red-700 sm:w-auto"
      onClick={() => {
        if (!navigator.onLine) {
          setShowOfflineResetModal(true);
        } else {
          setShowResetModal(true);
        }
      }}
      disabled={resetLoading}
    >
      {resetLoading ? 'Resetting...' : '🔄 Reset All to Pending (Enable Editing)'}
    </button>
  </div>
)}

      <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <button
          className="w-full rounded-xl bg-blue-600 px-4 py-2.5 font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-400 sm:w-auto"
          onClick={handleExportPDF}
          disabled={isExportingPDF || loading}
          title={isExportingPDF ? "Exporting PDF..." : "Export spreadsheet to PDF"}
        >
          {isExportingPDF ? (
            <>
              <span className="mr-2 inline-block animate-spin">⏳</span>
              Exporting...
            </>
          ) : (
            "📄 Export to PDF"
          )}
        </button>
        <button
          className="w-full rounded-xl bg-primary px-4 py-2.5 font-semibold text-white shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
          onClick={handleSaveAll}
          disabled={saving}
        >
          {saving ? "Saving..." : "Save Changes"}
        </button>
      </div>
      

      {loading && (
        <div className="my-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl" role="status" aria-live="polite">
          <div className="h-1.5 overflow-hidden bg-slate-100">
            <div className="h-full w-1/3 animate-[spreadsheet-progress_1.5s_ease-in-out_infinite] rounded-full bg-blue-600" />
          </div>
          <div className="p-6 sm:p-8">
            <div className="flex flex-col items-center text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50">
                <span className="h-7 w-7 animate-spin rounded-full border-[3px] border-blue-200 border-t-blue-700" />
              </div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-700">Spreadsheet workspace</p>
              <h3 className="mt-2 text-xl font-bold text-slate-900">Preparing class results</h3>
              <p className="mt-2 max-w-lg text-sm text-slate-500">
                Fetching {selectedClass.toUpperCase()}{selectedAcademicYear ? ` · ${selectedAcademicYear}` : ''}{selectedTerm ? ` · ${selectedTerm} term` : ''} and arranging student scores. Please keep this page open.
              </p>
            </div>
            <div className="mt-7 overflow-hidden rounded-xl border border-slate-200">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 sm:grid-cols-4">
                {[1, 2, 3, 4].map(item => <div key={item} className="h-3 animate-pulse rounded bg-slate-200" />)}
              </div>
              {[1, 2, 3, 4, 5].map(row => (
                <div key={row} className="grid grid-cols-2 gap-3 border-t border-slate-100 p-3 sm:grid-cols-4">
                  {[1, 2, 3, 4].map(cell => <div key={cell} className="h-4 animate-pulse rounded bg-slate-100" />)}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      <style>{`
        @keyframes spreadsheet-progress { 0% { transform: translateX(-120%); } 100% { transform: translateX(360%); } }
        @keyframes pdf-export-progress { 0% { transform: translateX(-120%); } 100% { transform: translateX(360%); } }
        #printable-table .spreadsheet-scroll-area {
          width: 100%;
          max-width: 100%;
          height: min(78vh, 900px);
          height: min(78dvh, 900px);
          min-height: 280px;
          overflow: auto;
          position: relative;
          -webkit-overflow-scrolling: touch;
          overscroll-behavior: contain;
          scroll-behavior: smooth;
          touch-action: pan-x pan-y;
          scrollbar-color: #94a3b8 #e2e8f0;
          scrollbar-width: thin;
        }
        #printable-table .spreadsheet-scroll-area::-webkit-scrollbar { width: 10px; height: 10px; }
        #printable-table .spreadsheet-scroll-area::-webkit-scrollbar-track { background: #e2e8f0; border-radius: 999px; }
        #printable-table .spreadsheet-scroll-area::-webkit-scrollbar-thumb { background: #94a3b8; border: 2px solid #e2e8f0; border-radius: 999px; }
        #printable-table .spreadsheet-scroll-area::-webkit-scrollbar-thumb:hover { background: #64748b; }
        #printable-table .results-table { width: 100%; min-width: max-content; border-collapse: separate; border-spacing: 0; }
        #printable-table .results-table thead th {
          position: sticky;
          top: 0;
          z-index: 10;
          padding: 0.75rem 0.65rem;
          border-right: 1px solid #e2e8f0;
          border-bottom: 1px solid #cbd5e1;
          background: linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%);
          color: #334155;
          font-size: 0.72rem;
          font-weight: 800;
          letter-spacing: 0.035em;
          white-space: nowrap;
        }
        #printable-table .results-table th,
        #printable-table .results-table td { box-sizing: border-box; }
        #printable-table .results-table .sheet-status-column {
          left: 0;
          width: 72px;
          min-width: 72px;
          position: sticky;
        }
        #printable-table .results-table .sheet-student-column {
          left: 72px;
          width: 132px;
          min-width: 132px;
          position: sticky;
          overflow-wrap: anywhere;
        }
        #printable-table .results-table thead .sheet-status-column,
        #printable-table .results-table thead .sheet-student-column { z-index: 20; }
        #printable-table .results-table tbody .sheet-status-column,
        #printable-table .results-table tbody .sheet-student-column {
          z-index: 9;
          background-color: #fff;
        }
        @media (min-width: 640px) {
          #printable-table .results-table .sheet-status-column { width: 96px; min-width: 96px; }
          #printable-table .results-table .sheet-student-column { left: 96px; width: 200px; min-width: 200px; }
        }
        #printable-table .results-table td {
          padding: 0.65rem;
          border-right: 1px solid #e2e8f0;
          border-bottom: 1px solid #e2e8f0;
          background-color: #fff;
          vertical-align: middle;
        }
        #printable-table .results-table td.subject-grade-cell {
          min-width: 92px;
          color: #1d4ed8;
          font-weight: 800;
          text-align: center;
        }
        #printable-table .results-table td.subject-grade-cell > span {
          display: inline-flex;
          min-width: 2.5rem;
          justify-content: center;
          padding: 0.3rem 0.6rem;
          border: 1px solid #bfdbfe;
          border-radius: 9999px;
          background: linear-gradient(145deg, #fff 0%, #dbeafe 100%);
          box-shadow: 0 2px 6px rgb(37 99 235 / 10%);
        }
        #printable-table .results-table td.subject-remark-cell { min-width: 160px; }
        #printable-table .results-table td.subject-remark-cell > span {
          display: block;
          min-width: 140px;
          max-width: 240px;
          padding: 0.45rem 0.6rem;
          border: 1px solid #fde68a;
          border-radius: 0.6rem;
          background: linear-gradient(145deg, #fff 0%, #fffbeb 100%);
          color: #854d0e;
          font-size: 0.8rem;
          line-height: 1.35;
          white-space: normal;
        }
        #printable-table .results-table tbody tr:nth-child(even) td { background-color: #f8fafc; }
        #printable-table .results-table tbody tr:hover td { background-color: #eff6ff; }
        #printable-table .results-table tbody tr:hover td.sheet-status-column,
        #printable-table .results-table tbody tr:hover td.sheet-student-column { background-color: #eff6ff !important; }
        #printable-table .results-table input {
          min-height: 2.25rem;
          border-color: #cbd5e1;
          border-radius: 0.5rem;
          text-align: center;
          transition: border-color 150ms ease, box-shadow 150ms ease;
        }
        #printable-table .results-table input:focus {
          border-color: #3b82f6;
          outline: 2px solid transparent;
          box-shadow: 0 0 0 3px rgb(59 130 246 / 18%);
        }
      `}</style>
      {!loading && selectedClass && (
        <SpreadsheetExportHeader
          classLabel={selectedClass}
          academicYear={selectedAcademicYear || ACADEMIC_SESSION}
          academicSession={ACADEMIC_SESSION}
          term={selectedTerm ? `${selectedTerm.charAt(0).toUpperCase()}${selectedTerm.slice(1)} Term` : ""}
          nextTermBegins={NEXT_TERM_BEGINS}
          studentCount={students.length}
          subjectCount={subjectsOrder.length}
        />
      )}
      {!loading && selectedClass && students.length > 0 && (
        <div id="spreadsheet-position-board">
          <StudentPositionBoard
            students={students}
            results={editResults}
            statuses={resultStatusMap}
            className={selectedClass}
            academicYear={selectedAcademicYear}
            term={selectedTerm}
          />
        </div>
      )}
      {!loading && selectedClass && (
  <div id="printable-table" className="mt-4 min-w-0 max-w-full">
    <div className="mb-3 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div>
        <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-blue-700">Class results</p>
        <h3 className="mt-1 text-lg font-extrabold tracking-tight text-slate-900 sm:text-xl">Results spreadsheet</h3>
        <p className="mt-1 text-xs text-slate-500 sm:text-sm">Scroll horizontally to view all subjects and vertically to browse students.</p>
      </div>
      <div className="flex flex-wrap gap-2 text-xs font-bold text-slate-600">
        <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5">{students.length} students</span>
        <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5">{subjectsOrder.length} subjects</span>
      </div>
    </div>
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg shadow-slate-200/60">
      <div
        className="spreadsheet-scroll-area max-w-full"
      >
        <table className="results-table min-w-max">
                           <thead style={{ position: "sticky", top: 0, zIndex: 10 }}>
                <tr>
                  <th className="sheet-status-column border px-2 py-1 bg-gray-100">Status</th>
                  <th className="sheet-student-column border px-2 py-1 bg-gray-100">Student Name</th>
                  {subjectsOrder.map(subject => (
                    <React.Fragment key={subject}>
                      <th 
                        className={`border px-2 py-1 bg-gray-100 relative subject-dropdown cursor-move transition-all ${
                          dragOverSubject === subject ? 'border-l-4 border-l-blue-500' : ''
                        }`}
                        style={{ minWidth: 90 }}
                        draggable
                        onDragStart={() => handleDragStart(subject)}
                        onDragOver={handleDragOver}
                        onDragEnter={() => handleDragEnter(subject)}
                        onDragLeave={handleDragLeave}
                        onDrop={() => handleDropSubject(subject)}
                        title="Drag to reorder subjects"
                      >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          {subject} CAT
                          <button
                            type="button"
                            title="Subject options"
                            className="subject-dropdown-trigger"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenDropdownSubject(openDropdownSubject === subject ? null : subject);
                            }}
                            disabled={anyReviewedOrVerified}
                          >
                            ⋮
                          </button>
                          {openDropdownSubject === subject && (
                            <div
                              className="subject-dropdown"
                              style={{
                                position: "absolute",
                                top: "100%",
                                right: 0,
                                zIndex: 100,
                                background: "#fff",
                                border: "1px solid #ddd",
                                borderRadius: 8,
                                boxShadow: "0 4px 16px rgba(0,0,0,0.15)",
                                minWidth: 180,
                                padding: "4px 0"
                              }}
                            >
                              <button
                                type="button"
                                className="subject-dropdown-btn add-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setNewSubjectName('');
                                  setShowAddSubjectAllModal(true);
                                  setOpenDropdownSubject(null);
                                }}
                              >
                                ➕ Add Subject
                              </button>
                              {students.some(student => {
                                const studentSubjects = editResults[student._id]?.subjects || [];
                                return !studentSubjects.includes(subject);
                              }) && (
                                <button
                                  type="button"
                                  className="subject-dropdown-btn add-individual-btn"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setAddSubjectForSubject(subject);
                                    setAddSubjectStudentSearch('');
                                    setSelectedStudentForAdd(null);
                                    setShowAddSubjectIndividualModal(true);
                                    setOpenDropdownSubject(null);
                                  }}
                                >
                                  ➕ Add "{subject}" for Individual
                                </button>
                              )}
                              <button
                                type="button"
                                className="subject-dropdown-btn delete-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmRemoveSubject(subject);
                                  setOpenDropdownSubject(null);
                                }}
                              >
                                🗑️ Delete Subject
                              </button>
                            </div>
                          )}
                        </span>
                      </th>
                      <th className="border px-2 py-1 bg-gray-100">{subject} Exam</th>
                      <th className="border px-2 py-1 bg-gray-100">{subject} Total</th>
                      <th className="border px-2 py-1 bg-gray-100">{subject} Grade</th>
                      <th className="border px-2 py-1 bg-gray-100">{subject} Remark</th>
                    </React.Fragment>
                  ))}
                  <th className="border px-2 py-1 bg-gray-100">Average</th>
                  <th className="border px-2 py-1 bg-gray-100">Position</th>
                  {isThirdTerm && (
                    <>
                      <th className="border px-2 py-1 bg-gray-100">First Term Average</th>
                      <th className="border px-2 py-1 bg-gray-100">Second Term Average</th>
                      <th className="border px-2 py-1 bg-gray-100">Third Term Average</th>
                      <th className="border px-2 py-1 bg-gray-100">Cumulative Average</th>
                      <th className="border px-2 py-1 bg-gray-100">Cumulative Position</th>
                      <th className="border px-2 py-1 bg-gray-100">Promoted</th>
                    </>
                  )}
                  <th>Handwriting</th>
                  <th>Punctuality</th>
                  <th>Initiative</th>
                  <th>Obedience</th>
                  <th>Honesty</th>
                  <th>Neatness</th>
                  <th>Attentiveness</th>
                  <th>Respect</th>
                  <th>Attitude</th>
                  <th>Creativity</th>
                  <th className="border px-2 py-1 bg-gray-100">Deans Remark</th>
                  <th className="border px-2 py-1 bg-gray-100">Rectors Remark</th>
                  <th className="border px-2 py-1 bg-gray-100">Academic Session</th>
                  <th className="border px-2 py-1 bg-gray-100">Next Term Begins</th>
                  <th className="border px-2 py-1 bg-gray-100">Rector's Signature</th>
                </tr>
              </thead>
              <tbody>
                {students.map(student => {
                  const studentResults = editResults[student._id] || {};
                  const overall = studentResults._overall || {};
                  function getKeyRatingLabel(val) {
                    val = Number(val);
                    if (val === 5) return 'EXCELLENT';
                    if (val === 4) return 'VERY GOOD';
                    if (val === 3) return 'SATISFACTORY';
                    if (val === 2) return 'POOR';
                    if (val === 1) return 'VERY POOR';
                    return '';
                  }
                  const studentSubjects = Array.isArray(studentResults.subjects) ? studentResults.subjects : [];
                  const isLocked = resultStatusMap[student._id] === 'reviewed' || resultStatusMap[student._id] === 'verified';
                  return (
                    <tr key={student._id}>
                      <td className="sheet-status-column border px-2 py-1">
                        {resultStatusMap[student._id] === 'verified' ? (
                          <span className="text-success font-semibold">Verified</span>
                        ) : resultStatusMap[student._id] === 'reviewed' ? (
                          <span className="text-info font-semibold">Reviewed</span>
                        ) : (
                          <span className="text-warning font-semibold">Pending</span>
                        )}
                      </td>
                      <td className="sheet-student-column border px-2 py-1">
                        {student.name || student.fullName || student.username}
                      </td>
                      {subjectsOrder.map(subject => {
                        if (!studentSubjects.includes(subject)) {
                          return (
                            <td
                              key={subject}
                              colSpan={5}
                              className="text-center bg-gray-50 font-bold"
                              style={{ color: "#111", fontWeight: 700 }}
                            >
                              Not Offering
                            </td>
                          );
                        }
                        const subjEdit = editResults[student._id]?.[subject];
                        return (
                          <React.Fragment key={subject}>
                            <td>
                              <input
                                type="number"
                                value={subjEdit?.cat ?? subjEdit?.cat1 ?? ""}
                                onChange={e => handleInputChange(student._id, subject, "cat", e.target.value)}
                                className="w-16 border rounded px-1"
                                disabled={isLocked}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                value={subjEdit?.exam ?? ""}
                                onChange={e => handleInputChange(student._id, subject, "exam", e.target.value)}
                                className="w-16 border rounded px-1"
                                disabled={isLocked}
                              />
                            </td>
                            <td>{Number(subjEdit?.cat ?? subjEdit?.cat1 ?? 0) + Number(subjEdit?.exam ?? 0)}</td>
                            <td className="subject-grade-cell"><span>{subjEdit?.grade ?? ""}</span></td>
                            <td className="subject-remark-cell"><span>{subjEdit?.remark ?? ""}</span></td>
                          </React.Fragment>
                        );
                      })}
                      <td className="border px-2 py-1">{editResults[student._id]?._overall?.average ?? ""}</td>
                      <td className="border px-2 py-1">{editResults[student._id]?._overall?.position ?? ""}</td>
                      {isThirdTerm && (
                        <>
                          {[
                            ['firstTermCumulative', 'First Term Average'],
                            ['secondTermCumulative', 'Second Term Average'],
                            ['thirdTermCumulative', 'Third Term Average']
                          ].map(([field, label]) => (
                            <td key={field} className="border px-2 py-1">
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="0.1"
                                aria-label={label}
                                value={editResults[student._id]?._overall?.[field] ?? ""}
                                className="w-20 border rounded px-1 bg-gray-100"
                                readOnly
                                disabled
                              />
                            </td>
                          ))}
                          <td className="border px-2 py-1">
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="0.1"
                              value={editResults[student._id]?._overall?.overallScore ?? ""}
                              className="w-20 border rounded px-1 bg-gray-100 font-semibold"
                              readOnly
                              disabled
                            />
                          </td>
                          <td className="border px-2 py-1 text-center font-semibold">
                            {editResults[student._id]?._overall?.cumulativePosition ?? ""}
                          </td>
                          <td className="border px-2 py-1 text-center font-semibold">
                            {editResults[student._id]?._overall?.promoted ?? ""}
                          </td>
                        </>
                      )}
                      {([
                        "handwriting", "punctuality", "initiative", "obedience", "honesty",
                        "neatness", "attentiveness", "respect", "attitude", "creativity"
                      ]).map(key => (
                        <td key={key} className="border px-2 py-1">
                          <div className="flex flex-col items-center">
                            <input
                              type="number"
                              min="1"
                              max="5"
                              value={editResults[student._id]?._overall?.[key] ?? ""}
                              onChange={e => handleKeyRatingChange(student._id, key, e.target.value)}
                              className="w-12 border rounded px-1"
                              disabled={isLocked}
                            />
                            <span className="text-xs text-muted-foreground mt-1">
                              {getKeyRatingLabel(overall[key])}
                            </span>
                          </div>
                        </td>
                      ))}
                      <td className="border px-2 py-1">
                        {editResults[student._id]?._overall?.teacherComment ?? ""}
                      </td>
                      <td className="border px-2 py-1">
                        {editResults[student._id]?._overall?.headTeacherRemark ?? ""}
                      </td>
                      <td className="border px-2 py-1">{ACADEMIC_SESSION}</td>
                      <td className="border px-2 py-1">{NEXT_TERM_BEGINS}</td>
                      <td className="border px-2 py-1">
                        <img
                          src="/assets/images/rector-signature.jpg"
                          alt="Rector's Signature"
                          style={{ height: 32, background: "#fff", borderRadius: 4, border: "1px solid #eee", padding: 2 }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
                   </table>
      </div>
    </div>
  </div>
)}

      {/* --- Add Subject for All Modal --- */}
      {showAddSubjectAllModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="font-bold text-lg mb-4">Add New Subject</h3>
            <p className="mb-2">Enter the new subject name to add for all students.</p>
            <input
              type="text"
              placeholder="Enter new subject name"
              value={newSubjectName}
              onChange={e => setNewSubjectName(e.target.value)}
              className="w-full mb-4 px-3 py-2 border rounded"
            />
            <div className="mt-2 flex flex-col gap-2">
              <button
                className="w-full break-words rounded bg-green-600 px-4 py-2 font-semibold text-white transition hover:bg-green-700"
                onClick={handleAddSubjectAll}
                disabled={!newSubjectName.trim() || addSubjectLoading}
              >
                {addSubjectLoading ? "Adding..." : "Add for All Students"}
              </button>
              <button
                className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80"
                onClick={() => {
                  setShowAddSubjectAllModal(false);
                  setNewSubjectName('');
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- Add Subject for Individual: Select Student Modal --- */}
      {showAddSubjectIndividualModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="font-bold text-lg mb-4">Select Student</h3>
            <p className="mb-4">
              Choose the student for whom you want to add the subject <br />
              <span className="font-bold text-primary">{addSubjectForSubject || newSubjectName}</span>
            </p>
            <input
              type="text"
              placeholder="Search student by name..."
              value={addSubjectStudentSearch}
              onChange={e => setAddSubjectStudentSearch(e.target.value)}
              className="w-full mb-4 px-3 py-2 border rounded"
            />
            <div className="mt-2 flex max-h-60 flex-col gap-2 overflow-y-auto">
              {students
                .filter(student => {
                  const subjectToAdd = addSubjectForSubject || newSubjectName.trim();
                  const studentSubjects = editResults[student._id]?.subjects || [];
                  return !studentSubjects.includes(subjectToAdd);
                })
                .filter(student =>
                  (student.name || student.fullName || student.username || "")
                    .toLowerCase()
                    .includes(addSubjectStudentSearch.toLowerCase())
                )
                .map(student => (
                  <button
                    key={student._id}
                    className="w-full break-words rounded bg-info px-4 py-2 text-white transition hover:bg-info/80"
                    onClick={() => {
                      setSelectedStudentForAdd(student._id);
                      setShowAddSubjectIndividualModal(false);
                      setShowAddSubjectIndividualConfirm(true);
                    }}
                  >
                    {student.name || student.fullName || student.username}
                  </button>
                ))}
              {students
                .filter(student => {
                  const subjectToAdd = addSubjectForSubject || newSubjectName.trim();
                  const studentSubjects = editResults[student._id]?.subjects || [];
                  return !studentSubjects.includes(subjectToAdd);
                })
                .filter(student =>
                  (student.name || student.fullName || student.username || "")
                    .toLowerCase()
                    .includes(addSubjectStudentSearch.toLowerCase())
                ).length === 0 && (
                <p className="text-gray-500 italic py-2">All students already offer this subject.</p>
              )}
              <button
                className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80"
                onClick={() => {
                  setShowAddSubjectIndividualModal(false);
                  setNewSubjectName('');
                  setAddSubjectForSubject(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- Add Subject for Individual: Confirm Modal --- */}
      {showAddSubjectIndividualConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="font-bold text-lg mb-4">Confirm Add Subject</h3>
            <p className="mb-4">
              Are you sure you want to add the subject <span className="text-primary font-bold">{addSubjectForSubject || newSubjectName}</span> for <br />
              <span className="font-bold">{students.find(s => s._id === selectedStudentForAdd)?.name || students.find(s => s._id === selectedStudentForAdd)?.fullName || students.find(s => s._id === selectedStudentForAdd)?.username || 'Selected Student'}</span>?
            </p>
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center sm:gap-4">
              <button
                className="w-full rounded bg-green-600 px-4 py-2 text-white transition hover:bg-green-700 sm:w-auto"
                onClick={handleAddSubjectIndividual}
                disabled={addSubjectLoading}
              >
                {addSubjectLoading ? "Adding..." : "Yes, Add"}
              </button>
              <button
                className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80 sm:w-auto"
                onClick={() => {
                  setShowAddSubjectIndividualConfirm(false);
                  setSelectedStudentForAdd(null);
                  setNewSubjectName('');
                  setAddSubjectForSubject(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- Delete Subject Modals (existing logic, unchanged) --- */}
      {confirmRemoveSubject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="font-bold text-lg mb-4">Remove Subject</h3>
            <p className="mb-4">
              Are you sure you want to <span className="font-semibold text-red-600">remove</span> the subject <br />
              <span className="font-bold text-primary">{confirmRemoveSubject}</span> <br />
              <span className="font-bold">?</span>
            </p>
            <div className="mt-6 flex flex-col gap-2">
              <button
                className="w-full break-words rounded bg-danger px-4 py-2 text-white transition hover:bg-danger/80"
                onClick={() => setShowDeleteConfirmModal({ type: 'individual', subject: confirmRemoveSubject })}
              >
                Remove for Individual Student
              </button>
              <button
                className="w-full break-words rounded bg-warning px-4 py-2 text-white transition hover:bg-warning/80"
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

      {showDeleteConfirmModal && showDeleteConfirmModal.type === 'individual' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="font-bold text-lg mb-4">Select Student</h3>
            <p className="mb-4">
              Choose the student for whom you want to remove the subject <br />
              <span className="font-bold text-primary">{showDeleteConfirmModal.subject}</span>
            </p>
            <input
              type="text"
              placeholder="Search student by name..."
              value={studentSearch}
              onChange={e => setStudentSearch(e.target.value)}
              className="w-full mb-4 px-3 py-2 border rounded"
            />
            <div className="mt-6 flex max-h-60 flex-col gap-2 overflow-y-auto">
              {students
                .filter(student =>
                  (student.name || student.fullName || student.username || "")
                    .toLowerCase()
                    .includes(studentSearch.toLowerCase())
                )
                .map(student => (
                  <button
                    key={student._id}
                    className="w-full break-words rounded bg-info px-4 py-2 text-white transition hover:bg-info/80"
                    onClick={() => {
                      setSelectedStudentForDelete(student._id);
                      setShowStudentSelectModal({ subject: showDeleteConfirmModal.subject });
                      setShowDeleteConfirmModal(null);
                      setConfirmRemoveSubject(null);
                    }}
                  >
                    {student.name || student.fullName || student.username}
                  </button>
                ))}
              <button
                className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80"
                onClick={() => {
                  setShowDeleteConfirmModal(null);
                  setConfirmRemoveSubject(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showStudentSelectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="font-bold text-lg mb-4">Confirm Individual Subject Removal</h3>
            <p className="mb-4">
              Are you sure you want to remove the subject <span className="text-primary font-bold">{showStudentSelectModal.subject}</span> for <br />
              <span className="font-bold">{students.find(s => s._id === selectedStudentForDelete)?.name || 'Selected Student'}</span>?
            </p>
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center sm:gap-4">
              <button
                className="w-full rounded bg-danger px-4 py-2 text-white transition hover:bg-danger/80 sm:w-auto"
                onClick={async () => {
                  await handleRemoveSubjectIndividual(selectedStudentForDelete, showStudentSelectModal.subject);
                  setShowStudentSelectModal(null);
                  setSelectedStudentForDelete(null);
                }}
              >
                Yes, Remove
              </button>
              <button
                className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80 sm:w-auto"
                onClick={() => {
                  setShowStudentSelectModal(null);
                  setSelectedStudentForDelete(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showDeleteConfirmModal && showDeleteConfirmModal.type === 'all' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
          <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
            <h3 className="font-bold text-lg mb-4">
              Confirm General Subject Removal
            </h3>
            <p className="mb-4">
              Are you <span className="font-semibold text-red-600">sure</span> you want to{" "}
              <span className="font-bold">
                remove the subject <span className="text-primary">{showDeleteConfirmModal.subject}</span>
              </span>{" "}
              for all students?
            </p>
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center sm:gap-4">
              <button
                className="w-full rounded bg-warning px-4 py-2 text-white transition hover:opacity-90 sm:w-auto"
                onClick={async () => {
                  await handleRemoveSubjectAll(showDeleteConfirmModal.subject);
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

      {showSyncModal && (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
    <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
      <h3 className="font-bold text-lg mb-4">Sync Status</h3>
      <p className="mb-4">{syncMessage}</p>
      {syncing && (
        <div className="flex flex-col items-center mb-4 w-full">
          <div className="w-full bg-gray-200 rounded-full h-4 mb-2">
            <div
              className="bg-blue-600 h-4 rounded-full transition-all"
              style={{ width: `${syncProgress}%` }}
            ></div>
          </div>
          <span className="text-sm">{syncProgress}%</span>
        </div>
      )}
      {!syncing && (
        <button
          className="w-full rounded bg-primary px-4 py-2 text-white sm:w-auto"
          onClick={() => setShowSyncModal(false)}
        >
          OK
        </button>
      )}
    </div>
  </div>
)}
 {/* --- Reset to Pending: First Confirmation Modal --- */}
  {showResetModal && (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
      <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
        <h3 className="font-bold text-lg mb-4 text-red-600">⚠️ Reset All Results</h3>
        <p className="mb-4">
          Are you sure you want to reset <span className="font-bold">all results</span> back to <span className="font-bold text-yellow-600">Pending</span>?
          <br /><br />
          This will <span className="font-semibold text-red-600">remove</span> all reviewed and verified statuses for <span className="font-bold">{selectedClass.toUpperCase()}</span>.
        </p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center sm:gap-4">
          <button
            className="w-full rounded bg-red-600 px-4 py-2 font-semibold text-white transition hover:bg-red-700 sm:w-auto"
            onClick={() => {
              setShowResetModal(false);
              setShowResetConfirmModal(true);
            }}
          >
            Yes, Continue
          </button>
          <button
            className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80 sm:w-auto"
            onClick={() => setShowResetModal(false)}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  )}

  {/* --- Reset to Pending: Second (Final) Confirmation Modal --- */}
  {showResetConfirmModal && (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
      <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
        <h3 className="font-bold text-lg mb-4 text-red-700">🔴 Final Confirmation</h3>
        <p className="mb-4">
          This action <span className="font-bold text-red-600">cannot be undone</span>.
          <br /><br />
          All <span className="font-bold">reviewed</span> and <span className="font-bold">verified</span> results for <span className="font-bold">{selectedClass.toUpperCase()}</span> will be set back to <span className="font-bold text-yellow-600">Pending</span>.
          <br /><br />
          Are you <span className="font-bold text-red-600">absolutely sure</span>?
        </p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center sm:gap-4">
          <button
            className="w-full break-words rounded bg-red-700 px-4 py-2 font-semibold text-white transition hover:bg-red-800 sm:w-auto"
            onClick={handleResetToPending}
            disabled={resetLoading}
          >
            {resetLoading ? 'Resetting...' : 'Yes, Reset All to Pending'}
          </button>
          <button
            className="w-full rounded bg-muted px-4 py-2 text-foreground transition hover:bg-muted/80 sm:w-auto"
            onClick={() => setShowResetConfirmModal(false)}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  )}

  {/* --- Reset to Pending: Offline Not Allowed Modal --- */}
  {showOfflineResetModal && (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
      <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
        <h3 className="font-bold text-lg mb-4 text-red-600">Not Available Offline</h3>
        <p className="mb-4">
          Resetting all results to pending is <span className="font-bold text-red-600">only available online</span> for safety and data integrity.
          <br /><br />
          Please connect to the internet and try again.
        </p>
        <button
          className="mt-4 w-full rounded bg-primary px-4 py-2 text-white sm:w-auto"
          onClick={() => setShowOfflineResetModal(false)}
        >
          OK
        </button>
      </div>
    </div>
  )}
  {showSyncRetryModal && (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4">
    <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-sm overflow-y-auto rounded-lg bg-white p-4 text-center shadow-lg sm:p-6">
      <h3 className="font-bold text-lg mb-4 text-red-600">Sync Failed</h3>
      <p className="mb-4">{syncRetryMessage}</p>
      <div className="flex flex-col items-center mb-4 w-full">
        <div className="w-full bg-gray-200 rounded-full h-4 mb-2">
          <div
            className="bg-red-600 h-4 rounded-full transition-all"
            style={{ width: `${syncRetryProgress}%` }}
          ></div>
        </div>
        <span className="text-sm">{syncRetryProgress}%</span>
      </div>
      <p className="mb-2 text-gray-700">
        The sync will retry automatically when your connection improves.
      </p>
      <button
        className="w-full rounded bg-primary px-4 py-2 text-white sm:w-auto"
        onClick={() => setShowSyncRetryModal(false)}
      >
        OK
      </button>
    </div>
  </div>
)}

    </div>
    </>
  );
};

export default Spreadsheet;