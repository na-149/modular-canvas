import { Link } from "react-router-dom";
import type { SessionUser } from "../../api/auth";
import { usePreferences } from "../../preferences/PreferencesProvider";
import SettingsMenu from "../Settings/SettingsMenu";
import AiChat from "../AiChat/AiChat";
import "./HomePage.css";

interface HomePageProps {
  token: string;
  user: SessionUser;
  onUserUpdated: (user: SessionUser) => void;
  onLogout: () => void;
}

/**
 * ログイン後の画面。文字は上部のバーにだけ出し、下のキャンバス（パレット）は空けておく。
 * バーの右側に AI チャットを開くボタン、右端に設定の歯車マークを置く。
 */
export default function HomePage({ token, user, onUserUpdated, onLogout }: HomePageProps) {
  const { t } = usePreferences();

  return (
    <div className="home">
      <header className="home__bar">
        <div className="home__brand">
          <span className="brand-mark" aria-hidden="true" />
          Modular Canvas
        </div>
        <div className="home__user">
          <AiChat token={token} onLoginRequired={onLogout} />
          {user.role === "admin" && (
            <Link to="/admin" className="home__btn">
              {t("common.adminConsole")}
            </Link>
          )}
          <span className="home__avatar" aria-hidden="true">
            {user.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="home__name">{user.name}</span>
          <button type="button" className="home__btn" onClick={onLogout}>
            {t("common.logout")}
          </button>
          <SettingsMenu token={token} user={user} onUserUpdated={onUserUpdated} />
        </div>
      </header>

      {/* キャンバス。ここには情報を置かない */}
      <main className="home__main" aria-label={t("common.canvas")} />
    </div>
  );
}
