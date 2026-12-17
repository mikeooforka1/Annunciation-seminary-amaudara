import React, { Suspense, useState, useEffect } from "react";
import { BrowserRouter, Routes as RouterRoutes, Route, useLocation, useNavigate } from "react-router-dom";
import ScrollToTop from "components/ScrollToTop";
import ErrorBoundary from "components/ErrorBoundary";
import NetworkStatusBanner from "components/NetworkStatusBanner";
import PlatformUpdateMonitor from "components/PlatformUpdateMonitor";
import Spinner from "components/spinner";
import Loader from "components/loader"; // <-- Import Loader
import NotFound from "pages/NotFound";
import LandingPage from './pages/landing-page';
import AboutPage from './pages/about-page';
import Announcements from './pages/announcements';
import ExamCreationManagement from './pages/exam-creation-management';
import ComputerBasedTestingPlatform from './pages/computer-based-testing-cbt-platform';
import LoginAuthentication from './pages/login-authentication';
import StudentDashboard from './pages/student-dashboard';
import ResultsAnalyticsPortal from './pages/results-analytics-portal';
import ProfilePage from './pages/profile';
import AccountSettingsPage from './pages/account-settings';
import TeacherPortal from './pages/teacher-portal';
import ContactPage from './pages/contact';
import ResultPortal from './pages/exam-creation-management/components/ResultPortal';
import PostAnnouncement from './pages/teacher-portal/components/post-announcement';
import AdminDashboard from './pages/admin'; // Add this import
import StudentProfilePage from './pages/admin/components/student-profile'; // Import your student profile page
import Assignments from './pages/student-dashboard/components/assignments.jsx'; // Add this import
import Spreadsheet from './pages/admin/components/spreadsheet.jsx'; // <-- Add this import
import CBTResultPortal from './pages/exam-creation-management/components/CBT-result-portal.jsx';// <-- Add this import
import CBTResult from './pages/results-analytics-portal/components/cbt-result.jsx';
import PrintAllResults from './pages/teacher-portal/PrintAllResults.jsx'; // Add this import
import AddStudentsForm from './pages/admin/components/add-students.jsx';

const AppWrapper = ({ children }) => {
  const navigate = useNavigate();

  React.useEffect(() => {
    // Only activate inactivity logout if user is authenticated and on dashboard
    const user = JSON.parse(localStorage.getItem("user") || "{}");
    const isAuthenticated = user && user.isAuthenticated;
    const isDashboard =
      window.location.pathname.startsWith("/teacher-portal") ||
      window.location.pathname.startsWith("/student-dashboard") ||
      window.location.pathname.startsWith("/admin-dashboard") ||
      window.location.pathname.startsWith("/parent-dashboard");

    // If not authenticated or not on dashboard, do not set timer or listeners
    if (!isAuthenticated || !isDashboard) return;

    let timer = null;

    // Use a stable reference for the resetTimer function
    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        localStorage.removeItem("user");
        alert("Session expired due to inactivity.");
        window.location.replace("/login-authentication");
      }, 1 * 60 * 60 * 1000); // 1 hour
    };

    // Attach listeners only once per mount
    window.addEventListener("mousemove", resetTimer);
    window.addEventListener("keydown", resetTimer);
    window.addEventListener("click", resetTimer);

    // Start timer on mount
    resetTimer();

    // Clean up listeners and timer on unmount
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("mousemove", resetTimer);
      window.removeEventListener("keydown", resetTimer);
      window.removeEventListener("click", resetTimer);
    };
  }, []); // <-- Remove navigate from deps to avoid remounts

  return (
    <>
      <NetworkStatusBanner />
      <PlatformUpdateMonitor />
      {children}
    </>
  );
};

// Loader logic for entrance/exit transitions
const PageTransitionWrapper = ({ children }) => {
  const location = useLocation();
  const [showLoader, setShowLoader] = useState(false);
  const [showSpinner, setShowSpinner] = useState(true); // Spinner always shows first
  const prevPath = React.useRef(location.pathname);

  useEffect(() => {
    // Show loader only on landing page
    if (
      location.pathname === "/" ||
      location.pathname === "/landing-page"
    ) {
      setShowLoader(true);
      setShowSpinner(false);
      const timer = setTimeout(() => setShowLoader(false), 1800); // Loader duration
      prevPath.current = location.pathname;
      return () => clearTimeout(timer);
    } else {
      // Show spinner for all other routes
      setShowSpinner(true);
      setShowLoader(false);
      const timer = setTimeout(() => setShowSpinner(false), 600); // Spinner duration
      prevPath.current = location.pathname;
      return () => clearTimeout(timer);
    }
  }, [location.pathname]);

  if (showLoader) return <Loader />;
  if (showSpinner)
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 50,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "rgba(255,255,255,0.8)",
          minHeight: "100vh",
          width: "100vw",
        }}
      >
        <Spinner message="Loading page..." />
      </div>
    );
  return children;
};

// Add this component for public route protection
const PublicRoute = ({ element: Element }) => {
  // Directly render the element, no modal or warning
  return <Element />;
};

const ProtectedRouteGuard = ({ children }) => {
  // Get user and authentication status
  const user = JSON.parse(localStorage.getItem("user") || "{}");
  const isAuthenticated = user && user.isAuthenticated;
  const location = useLocation();
  const protectedPaths = [
    "/admin", "/student-dashboard", "/teacher-portal", "/parent-dashboard"
  ];
  const isProtected = protectedPaths.some((p) => location.pathname.startsWith(p));

  // No modal logic, just render children
  return <>{children}</>;
};

const Routes = () => {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <ScrollToTop />
        <AppWrapper>
          <ProtectedRouteGuard>
            <PageTransitionWrapper>
              <Suspense fallback={<Spinner message="Loading page..." />}>
                <RouterRoutes>
                  {/* Public pages wrapped with PublicRoute */}
                  <Route path="/" element={<PublicRoute element={LandingPage} />} />
                  <Route path="/landing-page" element={<PublicRoute element={LandingPage} />} />
                  <Route path="/about-page" element={<PublicRoute element={AboutPage} />} />
                  <Route path="/announcements" element={<PublicRoute element={Announcements} />} />
                  <Route path="/contact" element={<PublicRoute element={ContactPage} />} />
                  <Route path="/login-authentication" element={<PublicRoute element={LoginAuthentication} />} />
                  {/* Protected/dashboard pages */}
                  <Route path="/exam-creation-management" element={<ExamCreationManagement />} />
                  <Route path="/exam-creation-management/result-portal" element={<ResultPortal />} />
                  <Route path="/computer-based-testing-cbt-platform" element={<ComputerBasedTestingPlatform />} />
                  <Route path="/student-dashboard" element={<StudentDashboard />} />
                  <Route path="/assignments" element={<Assignments />} /> {/* Add this line */}
                  <Route path="/results-analytics-portal" element={<ResultsAnalyticsPortal />} />
                  <Route path="/profile" element={<ProfilePage />} />
                  <Route path="/account-settings" element={<AccountSettingsPage />} />
                  <Route path="/teacher-portal" element={<TeacherPortal />} />
                  <Route path="/print-all-results" element={<PrintAllResults />} />
                  <Route path="/post-announcement" element={<PostAnnouncement />} />
                  <Route path="/cbt-result-portal" element={<CBTResultPortal />} />
                  <Route path="/results-analytics-portal/cbt-result" element={<CBTResult />} />
                  <Route path="/admin" element={<AdminDashboard key="admin-dashboard" />} />
                  <Route path="/admin/verify" element={<AdminDashboard key="admin-verify" />} />
                  <Route path="/admin/student/:studentId" element={<StudentProfilePage />} />
                  <Route path="/admin/spreadsheet" element={<Spreadsheet />} />
                  <Route path="/admin/add-students" element={<AddStudentsForm />} />
                  <Route
  path="/result-portal"
  element={
    <ProtectedRouteGuard>
      <PageTransitionWrapper>
        <ResultPortal />
      </PageTransitionWrapper>
    </ProtectedRouteGuard>
  }
                  />
                  <Route path="*" element={<NotFound />} />
                </RouterRoutes>
              </Suspense>
            </PageTransitionWrapper>
          </ProtectedRouteGuard>
        </AppWrapper>
      </ErrorBoundary>
    </BrowserRouter>
  );
};

export default Routes;