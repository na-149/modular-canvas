import { Link } from "react-router-dom";
import type { LoginResponse } from "../../api/auth";
import "./HomePage.css";

interface HomePageProps {
  user: LoginResponse["user"];
  onLogout: () => void;
}

/** ログイン後の仮画面。キャンバス本体ができたら差し替える。 */
export default function HomePage({ user, onLogout }: HomePageProps) {
  return (
    <div className="home">
      <header className="home__bar">
        <div className="home__brand">
          <span className="brand-mark" aria-hidden="true" />
          Modular Canvas
        </div>
        <div className="home__user">
          <span className="home__avatar" aria-hidden="true">
            {user.name.slice(0, 1).toUpperCase()}
          </span>
          {user.role === "admin" && (
            <Link to="/admin" className="home__logout">
              管理画面
            </Link>
          )}
          <span className="home__name">{user.name}</span>
          <button type="button" className="home__logout" onClick={onLogout}>
            ログアウト
          </button>
        </div>
      </header>

      <main className="home__main">
        <h1 className="home__title">ようこそ、{user.name} さん</h1>
        <p className="home__text">{user.email} でサインインしています。</p>
        <p className="home__text home__text--muted">キャンバスは準備中です。</p>
      </main>
    </div>
  );
}
