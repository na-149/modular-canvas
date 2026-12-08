import { useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import LoginPage from "./components/LoginPage/LoginPage";
import HomePage from "./components/HomePage/HomePage";
import AdminPage from "./components/AdminPage/AdminPage";
import SignupPage from "./components/SignupPage/SignupPage";
import { clearSession, loadSession, saveSession, Session } from "./auth/session";
import type { LoginResponse } from "./api/auth";

/** 未ログインで保護ページを開いたとき、ログイン後に戻る先を state で渡す */
type LoginState = { from?: string } | null;

/** 戻り先はアプリ内のパスだけ許可（"//example.com" のような外部 URL は無視） */
const safeReturnPath = (from: unknown): string =>
  typeof from === "string" && from.startsWith("/") && !from.startsWith("//") && from !== "/login"
    ? from
    : "/";

export default function App() {
  const [session, setSession] = useState<Session | null>(loadSession);
  const navigate = useNavigate();
  const location = useLocation();

  const handleLogin = (res: LoginResponse, remember: boolean) => {
    saveSession(res, remember);
    setSession(res);
    // 同じタブで遷移。replace なので「戻る」でログイン画面には戻らない。
    // 戻り先がなければ、管理者は管理画面へ
    const from = (location.state as LoginState)?.from;
    const fallback = res.user.role === "admin" ? "/admin" : "/";
    navigate(from ? safeReturnPath(from) : fallback, { replace: true });
  };

  // アカウントを作ったら、そのままログインした状態でホームへ（タブを閉じるとログアウト）
  const handleSignup = (res: LoginResponse) => {
    saveSession(res, false);
    setSession(res);
    navigate("/", { replace: true });
  };

  const handleLogout = () => {
    clearSession();
    setSession(null);
    navigate("/login", { replace: true });
  };

  return (
    <Routes>
      <Route
        path="/login"
        element={session ? <Navigate to="/" replace /> : <LoginPage onSuccess={handleLogin} />}
      />
      <Route
        path="/signup"
        element={session ? <Navigate to="/" replace /> : <SignupPage onSuccess={handleSignup} />}
      />
      <Route
        path="/"
        element={
          session ? (
            <HomePage user={session.user} onLogout={handleLogout} />
          ) : (
            <Navigate
              to="/login"
              replace
              state={{ from: location.pathname + location.search } satisfies LoginState}
            />
          )
        }
      />
      <Route
        path="/admin"
        element={
          !session ? (
            <Navigate to="/login" replace state={{ from: "/admin" } satisfies LoginState} />
          ) : session.user.role === "admin" ? (
            <AdminPage token={session.token} user={session.user} onLogout={handleLogout} />
          ) : (
            // 管理者でなければホームへ（API 側でも毎回権限を確かめている）
            <Navigate to="/" replace />
          )
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
