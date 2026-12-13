import { lazy, Suspense, useEffect } from "react";
import { Routes, Route, Navigate, useLocation, useParams } from "react-router-dom";
import { ToastContainer } from "react-toastify";
import { useAuth } from "./hooks/useAuth";

// Pages
import Login from "./Pages/Login";
import ExamIntro from "./Pages/ExamIntro";
import ExamAttempt from "./Pages/ExamAttempt";
import ExamBlocked from "./Pages/ExamBlocked";
import ExamStatusCheck from "./Components/ExamStatusCheck";
import Examdone from "./Pages/Examdone";
import ExamRedirect from "./Pages/ExamRedirect";
import Examcode from "./Pages/Examcode";
import { ExamActivityProvider } from "./context/ExamActivityProvider";
import Diagnostics from "./Pages/Diagnostics";
import Loader from "./Components/common/Loader";
import AdminV2Routes from "./admin-v2/AdminV2Routes";
import Landing from "./landing/Landing";
import DesktopOnly from "./student/pages/DesktopOnly";
import FirstPhoto from "./student/pages/FirstPhoto";
import FirstPhotoGate from "./student/pages/FirstPhotoGate";
import { RETURN_KEY, unpackReturn } from "./student/pages/returnPath.js";

// Student UI kit gallery (student redesign, Phase 0). Development builds only.
const StudentUiGallery = import.meta.env.DEV ? lazy(() => import("./student/dev/UiGallery")) : null;

/**
 * Route protection wrapper:
 * - Shows loading state during initial session & role discovery
 * - Preserves requested location URL if unauthenticated
 * - Restricts access to role-gated routes
 */
function ProtectedRoute({ children, requiredRole }) {
  const { user, role, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <Loader fullPage message="Signing you in" />;
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (requiredRole && role !== requiredRole) {
    return <Navigate to={role === "admin" ? "/admin" : "/examcode"} replace />;
  }

  return children;
}

/** Old Live Monitor links (/admin/monitor/:examId, /monitor/:examId) -> the Live Monitor page. */
function LiveMonitorRedirect() {
  const { examId } = useParams();
  return <Navigate to={`/admin/live-monitor?exam=${encodeURIComponent(examId)}`} replace />;
}

/** Links from the preview period (/v2/admin/...) -> /admin/... */
function V2AdminRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`${pathname.replace(/^\/v2\/admin/, "/admin")}${search}${hash}`} replace />;
}

/**
 * Signed in, at the home page (where Google sign-in returns) or an unknown
 * address: back to the exam link they were opening before signing in, if any,
 * otherwise their start page.
 */
function SignedInHome({ role }) {
  // Read during render (twice in StrictMode), cleared once it has been used.
  let saved = null;
  try { saved = unpackReturn(sessionStorage.getItem(RETURN_KEY)); } catch { /* storage off */ }
  useEffect(() => {
    try { sessionStorage.removeItem(RETURN_KEY); } catch { /* storage off */ }
  }, []);
  return <Navigate to={saved || (role === "admin" ? "/admin" : "/examcode")} replace />;
}

function App() {
  const { user, role, loading } = useAuth();

  if (loading) {
    return <Loader fullPage message="Loading Examlytic" />;
  }

  return (
    <ExamActivityProvider enabled={role === "admin"}>
    <Routes>
      {/* Public / Authentication Route */}
      {/* Desktop only (ui-mockups/desktop-only.html): the student check-in
          pages show "This exam needs a computer" on phones and tablets. Not
          the done page, the admin or the landing page; never for admins. */}
      <Route path="/login" element={<DesktopOnly><Login /></DesktopOnly>} />

      {/* Public landing page. Preview route while it's being built; `/` switches to it at the end. */}
      <Route path="/landing" element={<Landing />} />

      {StudentUiGallery && (
        <Route
          path="/dev/student-ui"
          element={
            <Suspense fallback={<Loader fullPage message="Loading" />}>
              <StudentUiGallery />
            </Suspense>
          }
        />
      )}

      {/* Common Exam Routes (Accessible by authenticated users) */}
      <Route
        path="/exam/:id"
        element={
          <DesktopOnly>
            <ProtectedRoute>
              <FirstPhotoGate>
                <ExamStatusCheck />
              </FirstPhotoGate>
            </ProtectedRoute>
          </DesktopOnly>
        }
      >
        <Route index element={<ExamIntro />} />
        <Route path="attempt" element={<ExamAttempt />} />
        <Route path="blocked" element={<ExamBlocked />} />
      </Route>

      <Route
        path="/exam/attempt/:id"
        element={
          <DesktopOnly>
            <ProtectedRoute>
              <ExamAttempt />
            </ProtectedRoute>
          </DesktopOnly>
        }
      />

      <Route
        path="/exam-redirect"
        element={
          <DesktopOnly>
            <ProtectedRoute>
              <ExamRedirect />
            </ProtectedRoute>
          </DesktopOnly>
        }
      />
      <Route
        path="/exam-redirect/:id"
        element={
          <DesktopOnly>
            <ProtectedRoute>
              <ExamRedirect />
            </ProtectedRoute>
          </DesktopOnly>
        }
      />

      <Route
        path="/examdone"
        element={
          <ProtectedRoute>
            <Examdone />
          </ProtectedRoute>
        }
      />
      <Route
        path="/exam/:examId/done"
        element={
          <ProtectedRoute>
            <Examdone />
          </ProtectedRoute>
        }
      />

      {/* Admin (the redesigned admin, src/admin-v2) */}
      <Route
        path="/admin/*"
        element={
          <ProtectedRoute requiredRole="admin">
            <AdminV2Routes />
          </ProtectedRoute>
        }
      />
      {/* Old admin links keep working */}
      <Route path="/admin/monitor/:examId" element={<LiveMonitorRedirect />} />
      <Route path="/monitor/:examId" element={<LiveMonitorRedirect />} />
      <Route path="/create-exam" element={<Navigate to="/admin/exams/new" replace />} />
      <Route path="/v2/admin/*" element={<V2AdminRedirect />} />

      {/* Student Protected Routes */}
      <Route
        path="/examcode"
        element={
          <DesktopOnly>
            <ProtectedRoute requiredRole="student">
              <FirstPhotoGate>
                <Examcode />
              </FirstPhotoGate>
            </ProtectedRoute>
          </DesktopOnly>
        }
      />
      <Route
        path="/diagnostics/:examCode"
        element={
          <DesktopOnly>
            <ProtectedRoute requiredRole="student">
              <FirstPhotoGate>
                <Diagnostics />
              </FirstPhotoGate>
            </ProtectedRoute>
          </DesktopOnly>
        }
      />
      {/* "Add your photo": once, for a student with no reference photo (ui-mockups/first-photo.html, design A). */}
      <Route
        path="/welcome/photo"
        element={
          <DesktopOnly>
            <ProtectedRoute requiredRole="student">
              <FirstPhoto />
            </ProtectedRoute>
          </DesktopOnly>
        }
      />
      <Route path="/exam" element={<Navigate to="/examcode" replace />} />

      {/* Root & Catch-all Fallbacks */}
      <Route
        path="/"
        element={
          user ? (
            <SignedInHome role={role} />
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
      <Route
        path="*"
        element={
          user ? (
            <SignedInHome role={role} />
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
    </Routes>
    {/* Pop-up messages for the student pages (toast() in ExamAttempt / ExamStatusCheck). The admin has its own. */}
    <ToastContainer position="top-right" newestOnTop theme="colored" />
    </ExamActivityProvider>
  );
}

export default App;
