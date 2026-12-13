import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { FcGoogle } from "react-icons/fc";
import { LuLock } from "react-icons/lu";
import supabase from "../SupabaseClient";
import { useAuth } from "../hooks/useAuth";
import { Banner, Spinner } from "../student/ui";
import "../student/theme/index.css";
import { PanelBrand, PanelRings } from "../student/pages/BrandPanel";
import { DENIED_KEY, readDenied } from "../student/pages/signInAccess.js";
import { RETURN_KEY, packReturn, pathOf, safeReturnPath, unpackReturn } from "../student/pages/returnPath.js";
import "../student/pages/login.css";

const STEPS = [
    "Enter the exam code from your teacher",
    "Check your camera, microphone and screen",
    "Read the rules, agree, and begin",
];

function Login() {
    const navigate = useNavigate();
    const location = useLocation();
    const { user, role, loading: authLoading } = useAuth();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    // The server refused the account (not on the roster) or Google sign-in failed.
    const [denied, setDenied] = useState(() => {
        try { return readDenied(sessionStorage.getItem(DENIED_KEY)); } catch { return null; }
    });

    useEffect(() => {
        if (!authLoading && user && role) {
            let saved = null;
            try { saved = unpackReturn(sessionStorage.getItem(RETURN_KEY)); } catch { /* storage off */ }
            const redirectPath = safeReturnPath(pathOf(location.state?.from)) || saved || (role === "admin" ? "/admin" : "/examcode");
            navigate(redirectPath, { replace: true });
            if (saved) setTimeout(() => { try { sessionStorage.removeItem(RETURN_KEY); } catch { /* storage off */ } }, 0);
        }
    }, [user, role, authLoading, location.state, navigate]);

    const handleLogin = async () => {
        setError("");
        setDenied(null);
        try { sessionStorage.removeItem(DENIED_KEY); } catch { /* storage off */ }
        setBusy(true);
        // Google always returns to the home page: remember the exam link they
        // were opening, so they land back on it after signing in.
        try {
            const packed = packReturn(pathOf(location.state?.from));
            if (packed) sessionStorage.setItem(RETURN_KEY, packed);
            else sessionStorage.removeItem(RETURN_KEY);
        } catch { /* storage off: they land on the exam code page */ }
        try {
            const { error: authError } = await supabase.auth.signInWithOAuth({
                provider: "google",
                options: {
                    redirectTo: window.location.origin,
                    queryParams: {
                        access_type: "offline",
                        // select_account: always show the account picker, so "Switch account" works
                        prompt: "select_account consent",
                        scope: "email profile",
                    },
                },
            });
            if (authError) throw authError;
            // On success the browser leaves for Google, so the button stays busy.
        } catch (err) {
            console.error("Login error:", err);
            setError("We couldn't reach Google. Check your connection and try again.");
            setBusy(false);
        }
    };

    const year = new Date().getFullYear();

    return (
        <div className="student st-login">
            <section className="st-panel st-login__art">
                <PanelRings />
                <PanelBrand className="st-in" />

                <div className="st-login__pitch">
                    <h1 className="st-in d1">Sign in to start your exam.</h1>
                    <p className="st-in d2">It takes about three minutes to get from here to your first question.</p>
                    <ol className="st-login__steps">
                        {STEPS.map((text, i) => (
                            <li key={text} className={`st-in d${i + 3}`}>
                                <span className="st-login__num">{i + 1}</span>
                                {text}
                            </li>
                        ))}
                    </ol>
                </div>

                <div className="st-login__copy st-in d6">© {year} Examlytic</div>
            </section>

            <section className="st-login__side">
                <div className="st-login__card st-in d2">
                    <div>
                        <h2>Welcome</h2>
                        <p>Use the Google account your college gave you. Your teacher sees this name on your exam.</p>
                    </div>

                    {denied && (
                        <Banner tone="danger" title={denied.title}>
                            {denied.body}
                        </Banner>
                    )}

                    {error && (
                        <Banner tone="danger" title="Sign-in didn't start.">
                            {error}
                        </Banner>
                    )}

                    {authLoading ? (
                        <div className="st-login__checking" role="status">
                            <Spinner /> Checking your session…
                        </div>
                    ) : (
                        <button type="button" className="st-login__google" onClick={handleLogin} disabled={busy} aria-busy={busy}>
                            {busy ? <Spinner /> : <FcGoogle aria-hidden="true" />}
                            {busy ? "Opening Google…" : "Continue with Google"}
                        </button>
                    )}

                    <div className="st-login__note">
                        <LuLock size={16} aria-hidden="true" />
                        Google handles your password. Examlytic never sees it.
                    </div>
                </div>
            </section>
        </div>
    );
}

export default Login;
