import React, { useEffect, useState, useRef } from "react";
import axios from "axios";
import Icon from "../../components/AppIcon";
import Button from "../../components/ui/Button";
import TeachersList from "./components/teachers";
import FormatorsList from "./components/formators";
import NonAcademicStaffList from "./components/non-academic staffs";
import VerifyResult from "./components/verify-result";
import { useNavigate, useLocation } from "react-router-dom";
import CURRENT_PLATFORM_VERSION, { fetchDeployedPlatformVersion } from "../../platformVersion";

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || "";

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

const adminCards = [
  {
    key: "students",
    icon: <Icon name="Users" size={36} className="text-primary mb-2" />,
    title: "Students",
    desc: "View all students by class",
  },
  {
    key: "teachers",
    icon: <Icon name="UserCheck" size={36} className="text-accent mb-2" />,
    title: "Teachers",
    desc: "See all teachers in the school",
  },
  {
    key: "formators",
    icon: <Icon name="Award" size={36} className="text-primary mb-2" />,
    title: "Formators",
    desc: "Meet all formators",
  },
  {
    key: "nonAcademic",
    icon: <Icon name="Briefcase" size={36} className="text-accent mb-2" />,
    title: "Non-Academic Staff",
    desc: "All non-academic staff",
  },
  {
    key: "verify",
    icon: <Icon name="CheckCircle" size={36} className="text-green-500 mb-2" />,
    title: "Verify Results",
    desc: "Verify student results",
  },
];

const AdminDashboard = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [classes, setClasses] = useState([]);
  const [selectedClass, setSelectedClass] = useState(null);
  const [students, setStudents] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [formators, setFormators] = useState([]);
  const [nonAcademic, setNonAcademic] = useState([]);
  const [showSection, setShowSection] = useState(
    location.pathname === "/admin/verify" || location.state?.showSection === "verify"
      ? "verify"
      : null
  );
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [currentAcademicYear, setCurrentAcademicYear] = useState("");
  const [academicYearDraft, setAcademicYearDraft] = useState("");
  const [academicYearLoading, setAcademicYearLoading] = useState(true);
  const [academicYearSaving, setAcademicYearSaving] = useState(false);
  const [platformVersion, setPlatformVersion] = useState(CURRENT_PLATFORM_VERSION);
  const [platformVersionLoading, setPlatformVersionLoading] = useState(true);
  const [platformVersionError, setPlatformVersionError] = useState("");
  const [editingStudentId, setEditingStudentId] = useState(null);
  const [editingStudentName, setEditingStudentName] = useState("");
  const [savingStudentId, setSavingStudentId] = useState(null);
  const [deletingStudentId, setDeletingStudentId] = useState(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    fetchClasses();
    fetchTeachers();
    fetchFormators();
    fetchNonAcademic();
  }, []);
 
  useEffect(() => {
    let active = true;
    setAcademicYearLoading(true);
    axios.get(`${API_BASE_URL}/api/results/academic-year/current`)
      .then(res => {
        if (!active) return;
        const year = res.data?.academicYear || '';
        setCurrentAcademicYear(year);
        setAcademicYearDraft(year);
      })
      .catch(err => {
        if (active) setErrorMsg(err.response?.data?.error || 'Unable to load the current academic year setting.');
      })
      .finally(() => {
        if (active) setAcademicYearLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const loadPlatformVersion = () => {
      fetchDeployedPlatformVersion()
        .then(version => {
          if (!active) return;
          setPlatformVersion(version);
          setPlatformVersionError("");
        })
        .catch(error => {
          if (active) setPlatformVersionError(error.message || 'Unable to load the platform version.');
        })
        .finally(() => {
          if (active) setPlatformVersionLoading(false);
        });
    };
    loadPlatformVersion();
    const interval = window.setInterval(loadPlatformVersion, 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  const saveCurrentAcademicYear = async () => {
    const year = academicYearDraft.trim();
    if (!/^\d{4}\/\d{4}$/.test(year) || Number(year.split('/')[1]) !== Number(year.split('/')[0]) + 1) {
      setErrorMsg('Enter a valid academic year, for example 2026/2027.');
      return;
    }
    let adminId = '';
    try { adminId = JSON.parse(localStorage.getItem('adminData') || '{}')._id || ''; } catch {}
    if (!adminId) {
      setErrorMsg('Administrator session not found. Please sign in again.');
      return;
    }
    setAcademicYearSaving(true);
    setErrorMsg('');
    try {
      const res = await axios.put(`${API_BASE_URL}/api/results/academic-year/current`, {
        academicYear: year,
        adminId
      });
      const savedYear = res.data?.academicYear || year;
      setCurrentAcademicYear(savedYear);
      setAcademicYearDraft(savedYear);
      setSuccessMsg(`Current academic year set to ${savedYear}.`);
      setTimeout(() => setSuccessMsg(''), 3500);
    } catch (err) {
      setErrorMsg(err.response?.data?.error || 'Unable to save the current academic year.');
    } finally {
      setAcademicYearSaving(false);
    }
  };

  const fetchClasses = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await axios.get(`${API_BASE_URL}/api/user/class-list`);
      setClasses(requireList(res.data, ["classes"], "Classes"));
    } catch (err) {
      setErrorMsg(err.message || "Failed to fetch classes.");
    }
    setLoading(false);
  };

  const fetchTeachers = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await axios.get(`${API_BASE_URL}/api/user?role=teacher`);
      setTeachers(requireList(res.data, ["teachers", "users"], "Teachers"));
    } catch (err) {
      setErrorMsg(err.message || "Failed to fetch teachers.");
    }
    setLoading(false);
  };

  const fetchFormators = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await axios.get(`${API_BASE_URL}/api/formators`);
      setFormators(requireList(res.data, ["formators"], "Formators"));
    } catch (err) {
      setErrorMsg(err.message || "Failed to fetch formators.");
    }
    setLoading(false);
  };

  const fetchNonAcademic = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await axios.get(`${API_BASE_URL}/api/non-academic`);
      setNonAcademic(requireList(res.data, ["nonAcademic", "staff"], "Non-academic staff"));
    } catch (err) {
      setErrorMsg(err.message || "Failed to fetch non-academic staff.");
    }
    setLoading(false);
  };

  const handleClassSelect = async (className) => {
    setSelectedClass(className);
    setLoading(true);
    setErrorMsg("");
    try {
      const studentsRes = await axios.get(
        `${API_BASE_URL}/api/user/class/${className}/all/students`
      );
      setStudents(requireList(studentsRes.data, ["students", "users"], "Students"));
    } catch (err) {
      setErrorMsg(err.message || "Failed to fetch class students.");
    }
    setLoading(false);
  };

  const handleLogout = () => {
    localStorage.removeItem("adminData");
    window.location.replace("/login-authentication");
  };

  const filterUsers = (users) => {
    if (!search.trim()) return users;
    return users.filter(
      (user) =>
        user.name?.toLowerCase().includes(search.toLowerCase()) ||
        user.className?.toLowerCase().includes(search.toLowerCase())
    );
  };

  const handleSection = async (section) => {
    if (section === "verify") {
      navigate("/admin/verify");
      return;
    }
    setShowSection(section);
    setSelectedClass(null);
    setSearch("");
    setErrorMsg("");
    if (section === "teachers") fetchTeachers();
    if (section === "formators") fetchFormators();
    if (section === "nonAcademic") fetchNonAcademic();
  };

  const handleStudentNameEdit = (student) => {
    setEditingStudentId(student._id);
    setEditingStudentName(student.name);
    setTimeout(() => {
      if (inputRef.current) inputRef.current.focus();
    }, 100);
  };

  const handleStudentNameChange = (e) => {
    setEditingStudentName(e.target.value);
  };

  const handleStudentNameSave = async (student) => {
    if (!editingStudentName.trim() || editingStudentName === student.name) {
      setEditingStudentId(null);
      setEditingStudentName("");
      return;
    }
    setSavingStudentId(student._id);
    try {
      await axios.put(`${API_BASE_URL}/api/user/${student._id}/update-name`, {
        name: editingStudentName.trim(),
      });
      setStudents((prev) =>
        prev.map((s) =>
          s._id === student._id ? { ...s, name: editingStudentName.trim() } : s
        )
      );
      setEditingStudentId(null);
      setEditingStudentName("");
      setSuccessMsg("Student name updated successfully!");
      setTimeout(() => setSuccessMsg(""), 3000);
    } catch (err) {
      setErrorMsg("Failed to update student name.");
    } finally {
      setSavingStudentId(null);
    }
  };

  const handleDeleteStudent = async (studentId) => {
    setDeletingStudentId(studentId);
    setErrorMsg("");
    try {
      await axios.delete(`${API_BASE_URL}/api/user/${studentId}`);

      setStudents((prev) => prev.filter((s) => s._id !== studentId));

      setClasses((prev) =>
        prev.map((cls) =>
          cls.className === selectedClass
            ? { ...cls, studentCount: Math.max(0, cls.studentCount - 1) }
            : cls
        )
      );

      setDeleteConfirmId(null);
      setSuccessMsg("Student deleted successfully!");
      setTimeout(() => setSuccessMsg(""), 3000);
    } catch (err) {
      setErrorMsg(err.response?.data?.error || "Failed to delete student.");
    } finally {
      setDeletingStudentId(null);
    }
  };

  const DeleteConfirmationDialog = ({ student, onConfirm, onCancel, isDeleting }) => (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg p-6 max-w-sm shadow-lg">
        <h3 className="text-lg font-semibold text-gray-800 mb-2">
          Delete Student?
        </h3>
        <p className="text-gray-600 mb-4">
          Are you sure you want to delete <strong>{student.name}</strong> from {selectedClass}?
        </p>
        <p className="text-red-600 text-sm mb-6 font-semibold">
          ⚠️ This action cannot be undone.
        </p>
        <div className="flex gap-3 justify-end">
          <Button
            variant="outline"
            onClick={onCancel}
            disabled={isDeleting}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={onConfirm}
            disabled={isDeleting}
          >
            {isDeleting ? "Deleting..." : "Delete"}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative min-h-screen bg-slate-50" style={{ backgroundColor: "#f4f7fb" }}>
      <header
        className="relative isolate w-full overflow-hidden border-b border-blue-950/30 shadow-[0_16px_48px_rgba(15,23,42,0.24)]"
        style={{ background: "linear-gradient(112deg, #0b1d32 0%, #123054 58%, #173c60 100%)" }}
      >
        <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-32 h-72 w-72 rounded-full border-[32px] border-white/5" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 left-1/3 h-56 w-56 rounded-full bg-blue-400/10 blur-3xl" />
        <div className="relative mx-auto flex max-w-7xl flex-col gap-5 px-4 py-5 sm:px-6 sm:py-7 lg:flex-row lg:items-center lg:justify-between lg:px-8">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/25 bg-white/15 shadow-lg shadow-blue-950/30 backdrop-blur sm:h-14 sm:w-14">
              <Icon name="BarChart3" size={30} className="text-white sm:hidden" />
              <Icon name="BarChart3" size={34} className="hidden text-white sm:block" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.22em] text-blue-100 sm:text-xs">
                Administrator workspace
              </p>
              <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-white sm:text-3xl lg:text-4xl">
                Admin Dashboard
              </h1>
              <p className="mt-1 text-sm font-medium text-slate-100 sm:text-base">
                School Management Control Panel
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleLogout}
            className="min-h-11 w-full rounded-xl border border-white/35 bg-white/15 px-5 font-bold text-white shadow-lg shadow-blue-950/20 transition hover:-translate-y-0.5 hover:bg-white/25 hover:shadow-xl focus-visible:ring-4 focus-visible:ring-blue-200/50 lg:w-auto"
            style={{
              background: "linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)",
              border: "1px solid rgba(191, 219, 254, 0.65)"
            }}
          >
            <Icon name="LogOut" size={16} className="mr-2" />
            Logout
          </Button>
        </div>
      </header>

      {/* Premium Navigation Cards Section */}
      {!showSection && (
        <div className="w-full border-b border-slate-200/80 bg-white/80 px-4 py-5 backdrop-blur-xl sm:py-7">
          <div className="mx-auto grid max-w-7xl grid-cols-1 gap-3 min-[480px]:grid-cols-2 sm:gap-4 md:grid-cols-3 xl:grid-cols-5">
            {adminCards.map((card) => (
              <div
                key={card.key}
                className="group relative flex min-h-40 min-w-0 cursor-pointer flex-col items-center overflow-hidden rounded-2xl border border-slate-200 px-4 py-5 text-center shadow-[0_8px_24px_rgba(15,23,42,0.06)] transition duration-200 hover:-translate-y-1 hover:border-blue-300 hover:shadow-[0_16px_34px_rgba(15,23,42,0.12)] sm:px-5"
                style={{ background: "linear-gradient(145deg, #ffffff 0%, #f8fbff 100%)" }}
                onClick={() =>
                  card.key === "teachers"
                    ? setShowSection("teachers")
                    : handleSection(card.key)
                }
              >
                <div
                  className="relative z-10 mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-blue-100 shadow-sm transition-transform duration-200 group-hover:scale-105"
                  style={{ background: "linear-gradient(145deg, #dbeafe 0%, #e0e7ff 100%)" }}
                >
                  {card.icon}
                </div>
                <h2 className="relative z-10 mb-1 text-base font-bold text-slate-900 sm:text-lg">{card.title}</h2>
                <p className="relative z-10 line-clamp-2 text-xs leading-relaxed text-slate-600 sm:text-sm">{card.desc}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {!showSection && (
        <section
          className="mx-auto w-full max-w-7xl px-4 pt-6 sm:px-6 lg:px-8"
          style={{ background: "transparent", border: 0, boxShadow: "none", borderRadius: 0, marginBottom: 0, backdropFilter: "none" }}
        >
          <div
            className="rounded-2xl border border-slate-200 p-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)] sm:p-6"
            style={{ background: "linear-gradient(145deg, #ffffff 0%, #fbfdff 100%)" }}
          >
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="max-w-xl">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-700">Academic session settings</p>
                <h2 className="mt-1 text-lg font-bold text-slate-900">Current academic year</h2>
                <p className="mt-1 text-sm text-slate-600">Set the active school session. Verify Results will default to this year while still allowing previous sessions to be selected.</p>
                <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-600">
                  <span>Currently active</span>
                  <strong className="rounded-full border border-blue-100 bg-blue-50 px-3 py-1 text-sm font-bold text-blue-800">
                    {academicYearLoading ? 'Loading…' : (currentAcademicYear || 'Not configured')}
                  </strong>
                </p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:flex-row md:max-w-md">
                <label className="sr-only" htmlFor="admin-current-academic-year">Current academic year</label>
                <input
                  id="admin-current-academic-year"
                  type="text"
                  inputMode="numeric"
                  placeholder="2026/2027"
                  value={academicYearDraft}
                  onChange={e => setAcademicYearDraft(e.target.value)}
                  disabled={academicYearLoading || academicYearSaving}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
                />
                <Button
                  onClick={saveCurrentAcademicYear}
                  disabled={academicYearLoading || academicYearSaving || !academicYearDraft.trim()}
                  className="min-h-11 w-full rounded-xl px-5 font-bold shadow-md transition hover:-translate-y-0.5 hover:shadow-lg sm:w-auto"
                  style={{
                    background: "linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)",
                    border: "1px solid #1d4ed8"
                  }}
                >
                  {academicYearSaving ? 'Saving…' : 'Save academic year'}
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}

      {!showSection && (
        <section className="mx-auto w-full max-w-7xl px-4 pt-4 sm:px-6 lg:px-8">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)] sm:p-6">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="max-w-xl">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-700">Platform settings</p>
                <h2 className="mt-1 text-lg font-bold text-slate-900">Application version</h2>
                <p className="mt-1 text-sm text-slate-600">
                  This version is generated automatically for each frontend deployment. Open pages check for a newer deployment and prompt users to refresh.
                </p>
                <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-600">
                  <span>Version on this page</span>
                  <strong className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-bold text-slate-800">
                    {CURRENT_PLATFORM_VERSION}
                  </strong>
                  <span>Latest deployed version</span>
                  <strong className="rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 font-bold text-indigo-800">
                    {platformVersionLoading ? 'Loading…' : (platformVersion || 'Not set')}
                  </strong>
                </p>
              </div>
            </div>
            {platformVersionError && (
              <p className="mt-3 text-sm font-medium text-red-700" role="alert">{platformVersionError}</p>
            )}
          </div>
        </section>
      )}

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 transition-all duration-200">
        {/* Error Message */}
        {errorMsg && (
          <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 shadow-sm flex items-center gap-3">
            <Icon name="AlertCircle" size={20} className="text-red-600 flex-shrink-0" />
            <span className="text-red-700 font-medium flex-1">{errorMsg}</span>
            <button onClick={() => setErrorMsg("")} className="text-red-600 hover:text-red-800 transition">
              ✕
            </button>
          </div>
        )}

        {/* Success Message */}
        {successMsg && (
          <div className="mb-6 p-4 rounded-xl bg-green-50 border border-green-200 shadow-sm flex items-center gap-3">
            <Icon name="CheckCircle" size={20} className="text-green-600 flex-shrink-0" />
            <span className="text-green-700 font-medium flex-1">{successMsg}</span>
            <button onClick={() => setSuccessMsg("")} className="text-green-600 hover:text-green-800 transition">
              ✕
            </button>
          </div>
        )}

        {/* Admin Quick Stats */}
        {!showSection && (
          <div className="space-y-6 sm:space-y-8">
            {/* Stats Cards Grid */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5">
              {/* Total Students Card */}
              <div
                className="group relative overflow-hidden rounded-2xl border border-slate-200 p-5 shadow-[0_10px_28px_rgba(15,23,42,0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_18px_38px_rgba(15,23,42,0.11)] sm:p-7"
                style={{ background: "linear-gradient(145deg, #ffffff 0%, #f8fbff 100%)" }}
              >
                <div aria-hidden="true" className="absolute -right-10 -top-12 h-36 w-36 rounded-full bg-blue-50" />
                <div className="relative z-10">
                  <div className="mb-5 flex items-center justify-between">
                    <div
                      className="flex h-12 w-12 items-center justify-center rounded-xl shadow-md shadow-blue-900/10 sm:h-14 sm:w-14"
                      style={{ background: "linear-gradient(145deg, #2563eb 0%, #1d4ed8 100%)" }}
                    >
                      <Icon name="Users" size={28} className="text-white" />
                    </div>
                    <div className="rounded-full border border-blue-100 bg-blue-50 px-3 py-1 text-xs font-bold uppercase tracking-wide text-blue-800">
                      Total
                    </div>
                  </div>
                  <div>
                    <div className="text-4xl font-extrabold tracking-tight text-slate-950 tabular-nums sm:text-5xl">
                      {classes.reduce((acc, cls) => acc + (Number.isFinite(Number(cls.studentCount)) ? Number(cls.studentCount) : 0), 0)}
                    </div>
                    <div className="mt-2 font-semibold text-slate-700">Students enrolled</div>
                  </div>
                  <div className="mt-5 border-t border-slate-200 pt-4">
                    <p className="text-sm text-slate-600">Across all classes in the school</p>
                  </div>
                </div>
              </div>

              {/* Total Teachers Card */}
              <div
                className="group relative overflow-hidden rounded-2xl border border-slate-200 p-5 shadow-[0_10px_28px_rgba(15,23,42,0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_18px_38px_rgba(15,23,42,0.11)] sm:p-7"
                style={{ background: "linear-gradient(145deg, #ffffff 0%, #f8fdfb 100%)" }}
              >
                <div aria-hidden="true" className="absolute -right-10 -top-12 h-36 w-36 rounded-full bg-emerald-50" />
                <div className="relative z-10">
                  <div className="mb-5 flex items-center justify-between">
                    <div
                      className="flex h-12 w-12 items-center justify-center rounded-xl shadow-md shadow-emerald-900/10 sm:h-14 sm:w-14"
                      style={{ background: "linear-gradient(145deg, #059669 0%, #047857 100%)" }}
                    >
                      <Icon name="UserCheck" size={28} className="text-white" />
                    </div>
                    <div className="rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1 text-xs font-bold uppercase tracking-wide text-emerald-800">
                      Active
                    </div>
                  </div>
                  <div>
                    <div className="text-4xl font-extrabold tracking-tight text-slate-950 tabular-nums sm:text-5xl">
                      {teachers.length}
                    </div>
                    <div className="mt-2 font-semibold text-slate-700">Teachers on staff</div>
                  </div>
                  <div className="mt-5 border-t border-slate-200 pt-4">
                    <p className="text-sm text-slate-600">Quality educators and mentors</p>
                  </div>
                </div>
              </div>
            </div>
            {/* Premium Admin Notices Section */}
            <div
              className="relative overflow-hidden rounded-2xl border border-slate-200 shadow-[0_12px_32px_rgba(15,23,42,0.06)]"
              style={{ background: "linear-gradient(145deg, #ffffff 0%, #fbfcff 100%)" }}
            >
              <div aria-hidden="true" className="absolute -right-20 -top-20 h-56 w-56 rounded-full bg-indigo-50" />
              <div className="relative z-10 p-5 sm:p-7 lg:p-8">
                <h2 className="mb-5 flex items-center gap-3 font-heading text-xl font-extrabold text-slate-950 sm:mb-6 sm:text-2xl">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-indigo-100 bg-indigo-50">
                    <Icon name="AlertTriangle" size={24} className="text-indigo-600" />
                  </div>
                  Important Admin Notices
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
                  <div className="flex min-w-0 gap-3 rounded-xl border border-blue-100 bg-blue-50/70 p-4 transition hover:shadow-md">
                    <Icon name="Database" size={20} className="mt-0.5 flex-shrink-0 text-blue-700" />
                    <div>
                      <p className="font-bold text-blue-950">Database backups</p>
                      <p className="mt-1 text-sm leading-relaxed text-blue-900">Regularly back up the database to prevent data loss.</p>
                    </div>
                  </div>
                  <div className="flex min-w-0 gap-3 rounded-xl border border-emerald-100 bg-emerald-50/70 p-4 transition hover:shadow-md">
                    <Icon name="CheckCircle" size={20} className="mt-0.5 flex-shrink-0 text-emerald-700" />
                    <div>
                      <p className="font-bold text-emerald-950">Result verification</p>
                      <p className="mt-1 text-sm leading-relaxed text-emerald-900">Review and approve pending result verifications promptly.</p>
                    </div>
                  </div>
                  <div className="flex min-w-0 gap-3 rounded-xl border border-violet-100 bg-violet-50/70 p-4 transition hover:shadow-md">
                    <Icon name="Eye" size={20} className="mt-0.5 flex-shrink-0 text-violet-700" />
                    <div>
                      <p className="font-bold text-violet-950">User activity monitoring</p>
                      <p className="mt-1 text-sm leading-relaxed text-violet-900">Monitor user activity for unusual behavior and security threats.</p>
                    </div>
                  </div>
                  <div className="flex min-w-0 gap-3 rounded-xl border border-amber-100 bg-amber-50/70 p-4 transition hover:shadow-md">
                    <Icon name="Edit" size={20} className="mt-0.5 flex-shrink-0 text-amber-700" />
                    <div>
                      <p className="font-bold text-amber-950">Record management</p>
                      <p className="mt-1 text-sm leading-relaxed text-amber-900">Update staff and student records as needed to maintain accuracy.</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Students Section: Show classes, then students in class */}
        {showSection === "students" && !selectedClass && (
          <>
            <Button
              variant="outline"
              className="mb-4"
              onClick={() => setShowSection(null)}
            >
              &larr; Back to Dashboard
            </Button>
            <div className="mb-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex-1">
                <div className="mb-2 text-lg font-semibold text-primary">
                  Total Students in School:{" "}
                  {classes.reduce((acc, cls) => acc + (Number.isFinite(Number(cls.studentCount)) ? Number(cls.studentCount) : 0), 0)}
                </div>
                <h2 className="font-heading text-xl">All Classes</h2>
              </div>
              <Button
                onClick={() => navigate("/admin/add-students")}
                className="bg-gradient-to-r from-primary to-accent hover:shadow-lg w-full sm:w-auto"
              >
                <Icon name="Plus" size={18} className="mr-2" />
                Add Student
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {classes.map((cls) => (
                <div
                  key={cls.className}
                  className="bg-card border border-border rounded-lg p-4 cursor-pointer hover:shadow-lg"
                  onClick={() => handleClassSelect(cls.className)}
                >
                  <div className="font-bold text-lg">{cls.className}</div>
                  <div className="text-muted-foreground text-sm">
                    Teacher: {cls.teacherName || "N/A"}
                  </div>
                  <div className="text-muted-foreground text-sm">
                    Students: {cls.studentCount || 0}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Students in selected class */}
        {showSection === "students" && selectedClass && (
          <>
            <Button
              variant="outline"
              className="mb-4"
              onClick={() => setSelectedClass(null)}
            >
              &larr; Back to Classes
            </Button>
            <h2 className="font-heading text-xl mb-4">
              Students in {selectedClass}
            </h2>
            <div className="space-y-2">
              {filterUsers(students).map((student) => (
                <div
                  key={student._id}
                  className="flex items-center justify-between bg-muted/10 rounded-lg px-3 py-2 cursor-pointer hover:bg-primary/10 transition"
                  title="View Profile"
                >
                  <span className="font-semibold flex items-center gap-2">
                    {editingStudentId === student._id ? (
                      <>
                        <input
                          ref={inputRef}
                          type="text"
                          value={editingStudentName}
                          onChange={handleStudentNameChange}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleStudentNameSave(student);
                            if (e.key === "Escape") {
                              setEditingStudentId(null);
                              setEditingStudentName("");
                            }
                          }}
                          className="border border-primary rounded px-2 py-1 text-sm"
                          style={{ minWidth: 120 }}
                          disabled={savingStudentId === student._id}
                        />
                        <button
                          className="ml-2 text-green-600 font-bold"
                          title="Save"
                          onClick={() => handleStudentNameSave(student)}
                          disabled={savingStudentId === student._id}
                        >
                          {savingStudentId === student._id ? "Saving..." : "Save"}
                        </button>
                        <button
                          className="ml-1 text-red-500 font-bold"
                          title="Cancel"
                          onClick={() => {
                            setEditingStudentId(null);
                            setEditingStudentName("");
                          }}
                          disabled={savingStudentId === student._id}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        {student.name}
                        <button
                          className="ml-2 text-xs text-blue-600 underline"
                          title="Edit Name"
                          onClick={() => handleStudentNameEdit(student)}
                        >
                          Edit
                        </button>
                      </>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {student.className}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="ml-2"
                      onClick={() => navigate(`/admin/student/${student._id}`)}
                      title="View Profile"
                    >
                      <Icon name="User" size={16} className="mr-1" />
                      View Profile
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => setDeleteConfirmId(student._id)}
                      disabled={deletingStudentId === student._id}
                      title="Delete Student"
                    >
                      <Icon name="Trash2" size={16} className="mr-1" />
                      {deletingStudentId === student._id ? "..." : "Delete"}
                    </Button>
                  </span>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Teachers Section */}
        {showSection === "teachers" && (
          <>
            <Button
              variant="outline"
              className="mb-4"
              onClick={() => setShowSection(null)}
            >
              &larr; Back to Dashboard
            </Button>
            <TeachersList />
          </>
        )}

        {/* Formators Section */}
        {showSection === "formators" && (
          <>
            <Button
              variant="outline"
              className="mb-4"
              onClick={() => setShowSection(null)}
            >
              &larr; Back to Dashboard
            </Button>
            <FormatorsList />
          </>
        )}

        {/* Non-Academic Staff Section */}
        {showSection === "nonAcademic" && (
          <>
            <Button
              variant="outline"
              className="mb-4"
              onClick={() => setShowSection(null)}
            >
              &larr; Back to Dashboard
            </Button>
            <NonAcademicStaffList />
          </>
        )}

        {/* Verify Results Section */}
        {showSection === "verify" && (
          <>
            <Button
              variant="outline"
              className="mb-4"
              onClick={() => {
                if (location.pathname === "/admin/verify") {
                  navigate("/admin");
                } else {
                  setShowSection(null);
                }
              }}
            >
              &larr; Back to Dashboard
            </Button>
            <VerifyResult
              initialClass={location.state?.selectedClass}
              initialTerm={location.state?.selectedTerm}
              initialAcademicYear={location.state?.selectedAcademicYear}
              currentAcademicYear={currentAcademicYear}
            />
          </>
        )}
      </main>

      {/* Delete Confirmation Dialog */}
      {deleteConfirmId && (
        <DeleteConfirmationDialog
          student={students.find((s) => s._id === deleteConfirmId)}
          onConfirm={() => handleDeleteStudent(deleteConfirmId)}
          onCancel={() => setDeleteConfirmId(null)}
          isDeleting={deletingStudentId === deleteConfirmId}
        />
      )}
    </div>
  );
};

export default AdminDashboard;