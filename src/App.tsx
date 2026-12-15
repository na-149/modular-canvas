import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import LoginPage from "./components/LoginPage/LoginPage";
import HomePage from "./components/HomePage/HomePage";
import AdminPage from "./components/AdminPage/AdminPage";
import SignupPage from "./components/SignupPage/SignupPage";
import { clearSession, loadSession, saveSession, Session, updateSessionUser } from "./auth/session";
import type { LoginResponse, SessionUser } from "./api/auth";
import { AccountError, fetchMe } from "./api/account";
import { isLanguage, usePreferences } from "./preferences/PreferencesProvider";
import { isThemePreference } from "./theme/theme";
import { INVITE_KEY, savePendingInvite } from "./components/Friends/FriendInvite";

/**
 * 友達追加の URL（/friend/<コード>）。コードを置いてホームへ行き、ホームで「友達になりますか？」と聞く。
 * ログインしていなければログイン画面を通るが、コードは sessionStorage に残る（新規登録しても同じ）
 */
function FriendInviteRoute() {
  const { code = "" } = useParams();
  if (/^[A-Za-z0-9_-]{22}$/.test(code)) savePendingInvite(code);
  return <Navigate to="/" replace />;
}

const hasPendingInvite = () => {
  try {
    return !!sessionStorage.getItem(INVITE_KEY);
  } catch {
    return false;
  }
};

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
  const { setLanguage, setTheme } = usePreferences();

  /** アカウントに保存されている言語・テーマに画面を合わせる */
  const applyUserPreferences = useCallback(
    (user: SessionUser) => {
      if (isLanguage(user.language)) setLanguage(user.language);
      if (isThemePreference(user.theme)) setTheme(user.theme);
    },
    [setLanguage, setTheme],
  );

  /** 設定画面などでサーバー上の自分の情報が変わったとき */
  const handleUserUpdated = useCallback((user: SessionUser) => {
    const next = updateSessionUser(user);
    if (next) setSession(next);
  }, []);

  const handleLogout = useCallback(() => {
    clearSession();
    setSession(null);
    navigate("/login", { replace: true });
  }, [navigate]);

  // 開いたときに自分の情報を読み直す（別の端末で変えた名前や設定を反映する）
  const token = session?.token;
  useEffect(() => {
    if (!token || !token.includes(".")) return; // モックのトークンは読み直さない
    fetchMe(token).then(
      (user) => {
        handleUserUpdated(user);
        applyUserPreferences(user);
      },
      (err) => {
        // ユーザーが削除された・トークンが無効になったときはログイン画面へ
        if (err instanceof AccountError && err.status === 401) handleLogout();
      },
    );
  }, [token, handleUserUpdated, applyUserPreferences, handleLogout]);

  const handleLogin = (res: LoginResponse, remember: boolean) => {
    saveSession(res, remember);
    setSession(res);
    applyUserPreferences(res.user);
    // 同じタブで遷移。replace なので「戻る」でログイン画面には戻らない。
    // 戻り先がなければ、管理者は管理画面へ
    const from = (location.state as LoginState)?.from;
    const fallback = res.user.role === "admin" && !hasPendingInvite() ? "/admin" : "/";
    navigate(from ? safeReturnPath(from) : fallback, { replace: true });
  };

  // アカウントを作ったら、そのままログインした状態でホームへ（タブを閉じるとログアウト）
  const handleSignup = (res: LoginResponse) => {
    saveSession(res, false);
    setSession(res);
    navigate("/", { replace: true });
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
            <HomePage
              token={session.token}
              user={session.user}
              onUserUpdated={handleUserUpdated}
              onLogout={handleLogout}
            />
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
            <AdminPage
              token={session.token}
              user={session.user}
              onUserUpdated={handleUserUpdated}
              onLogout={handleLogout}
            />
          ) : (
            // 管理者でなければホームへ（API 側でも毎回権限を確かめている）
            <Navigate to="/" replace />
          )
        }
      />
      <Route path="/friend/:code" element={<FriendInviteRoute />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
