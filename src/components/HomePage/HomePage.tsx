import { useCallback, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { SessionUser } from "../../api/auth";
import { usePreferences } from "../../preferences/PreferencesProvider";
import SettingsMenu, { SettingsTab } from "../Settings/SettingsMenu";
import AccountMenu from "../AccountMenu/AccountMenu";
import AiChat from "../AiChat/AiChat";
import Canvas from "../Canvas/Canvas";
import { useCanvas } from "../Canvas/useCanvas";
import Trash from "../Canvas/Trash";
import SheetBar from "../Canvas/SheetBar";
import { useSheets } from "../Canvas/useSheets";
import FavoritesMenu from "../Favorites/FavoritesMenu";
import HistoryMenu from "../History/HistoryMenu";
import { FavoritesProvider, useFavoritesState } from "../Favorites/favorites";
import AdminWidgetsMenu from "../AdminWidgets/AdminWidgetsMenu";
import FriendsMenu from "../Friends/FriendsMenu";
import FriendInvite from "../Friends/FriendInvite";
import { useFriends } from "../Friends/useFriends";
import { SessionTokenProvider } from "../../auth/SessionTokenContext";
import { CanvasSourcesProvider } from "../Canvas/canvasSources";
import "./HomePage.css";

interface HomePageProps {
  token: string;
  user: SessionUser;
  onUserUpdated: (user: SessionUser) => void;
  onLogout: () => void;
}

/**
 * ログイン後の画面。文字は上部のバーにだけ出し、下のキャンバス（パレット）は空けておく。
 * バーの右側に AI チャット・履歴（AI で作ったウィジェット）・友達・お気に入りを開くボタン、右端に設定の歯車マークを置く。
 * 管理者には「管理ウィジェット」ボタンも出す。
 * AI チャット・履歴・友達・お気に入り・管理ウィジェットのパネルは同じ場所に開くので、どれか 1 つだけを開く。
 * バーの真ん中にはゴミ箱を置く。キャンバスのウィジェットをドラッグしているあいだは強調して、ここに捨てられることを知らせる。
 */
type Panel = "chat" | "history" | "favorites" | "admin" | "friends";

export default function HomePage({ token, user, onUserUpdated, onLogout }: HomePageProps) {
  const { t } = usePreferences();
  const newSheetName = useCallback((n: number) => t("sheet.defaultName", { n }), [t]);
  const sheets = useSheets(token, onLogout, newSheetName);
  /** アカウントのメニューの「アカウント設定」から、設定パネルをアカウントのタブで開く */
  const [settingsRequest, setSettingsRequest] = useState<{ tab: SettingsTab; at: number } | null>(null);
  const canvas = useCanvas(token, sheets.activeId, onLogout);
  /** ウィジェットをドラッグしていて、上にあるシートのタブ */
  const [sheetHover, setSheetHover] = useState<string | null>(null);
  const favorites = useFavoritesState(token, onLogout);
  const friends = useFriends(token, user.id, onLogout);
  const [panel, setPanelState] = useState<Panel | null>(null);
  // 友達のパネルを閉じたら開いていたチャットも閉じる（閉じている間に届いたものを未読に数えるため）
  const setPanel = (next: Panel | null) => {
    if (next !== "friends") friends.openChat(null);
    setPanelState(next);
  };
  const panelSetter = (name: Panel) => (open: boolean) => setPanel(open ? name : null);
  const trashRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState({ dragging: false, overTrash: false });
  const [gulp, setGulp] = useState(0);
  /** AI チャットのウィジェットをキャンバスへドラッグしている様子（null: していない / true: キャンバスの上） */
  const [dropHover, setDropHover] = useState<boolean | null>(null);
  /** キャンバスの編集モード（ウィジェットの位置・大きさ・設定を変える）。ふだんは中身を使うだけ */
  const [editing, setEditing] = useState(false);
  const canvasDrop = useMemo(() => ({ isOver: canvas.isCanvasPoint, onHover: setDropHover }), [canvas.isCanvasPoint]);

  return (
    <SessionTokenProvider token={token}>
      <FavoritesProvider value={favorites}>
        <CanvasSourcesProvider widgets={canvas.widgets}>
          <div className="home">
            <header className="home__bar">
              <div className="home__brand">
                <span className="brand-mark" aria-hidden="true" />
                Modular Canvas
              </div>
              <Trash trashRef={trashRef} dragging={drag.dragging} over={drag.overTrash} gulp={gulp} />
              <div className="home__user">
                <AiChat
                  token={token}
                  onLoginRequired={onLogout}
                  onPlaceWidget={canvas.place}
                  canvasDrop={canvasDrop}
                  open={panel === "chat"}
                  onOpenChange={panelSetter("chat")}
                  sheetId={sheets.activeId}
                />
                <HistoryMenu
                  token={token}
                  open={panel === "history"}
                  onOpenChange={panelSetter("history")}
                  onLoginRequired={onLogout}
                  onPlaceWidget={canvas.place}
                  canvasDrop={canvasDrop}
                />
                <FriendsMenu token={token} myId={user.id} friends={friends} open={panel === "friends"} onOpenChange={panelSetter("friends")} />
                <FavoritesMenu
                  open={panel === "favorites"}
                  onOpenChange={panelSetter("favorites")}
                  onPlaceWidget={canvas.place}
                  canvasDrop={canvasDrop}
                />
                {user.role === "admin" && (
                  <AdminWidgetsMenu
                    open={panel === "admin"}
                    onOpenChange={panelSetter("admin")}
                    onPlaceWidget={canvas.place}
                    canvasDrop={canvasDrop}
                  />
                )}
                {user.role === "admin" && (
                  <Link to="/admin" className="home__btn">
                    <ConsoleIcon />
                    {t("common.adminConsole")}
                  </Link>
                )}
                <AccountMenu
                  user={user}
                  onOpenSettings={() => setSettingsRequest({ tab: "account", at: Date.now() })}
                  onLogout={onLogout}
                />
                <SettingsMenu token={token} user={user} onUserUpdated={onUserUpdated} openRequest={settingsRequest} />
              </div>
            </header>

            {/* 友達追加の URL から来たときの確認。追加したらその人とのチャットを開く */}
            <FriendInvite
              token={token}
              onAdded={(userId) => {
                friends.reload();
                setPanelState("friends");
                friends.openChat(userId);
              }}
            />

            {/* キャンバス。置くのは AI チャットから「キャンバスに置く」を押したウィジェットだけ */}
            <Canvas
              canvasRef={canvas.canvasRef}
              widgets={canvas.widgets}
              pan={canvas.view}
              onPanChange={canvas.setView}
              onMoveToSheet={canvas.moveToSheet}
              onSheetHover={setSheetHover}
              error={canvas.error ?? sheets.error ?? favorites.error}
              onBringToFront={canvas.bringToFront}
              onMove={canvas.move}
              onResize={canvas.resize}
              onStateChange={canvas.changeState}
              onWidgetChange={canvas.changeWidget}
              onRemove={canvas.remove}
              onCombine={(sourceId, targetId) => canvas.combine(sourceId, targetId, t("widget.groupTitle"))}
              onSplit={canvas.split}
              trashRef={trashRef}
              onDragStateChange={setDrag}
              onTrashDrop={() => setGulp((n) => n + 1)}
              dropHover={dropHover}
              editing={editing}
              onEditingChange={setEditing}
            />

            {/* 画面の下のシートのタブ（Excel のシートのように切り替える） */}
            <SheetBar
              sheets={sheets.sheets}
              activeId={sheets.activeId}
              dropTargetId={sheetHover}
              activeCount={canvas.widgets.length}
              onSelect={sheets.select}
              onAdd={sheets.add}
              onRename={sheets.rename}
              onRemove={sheets.remove}
              onHome={() => canvas.setView({ x: 0, y: 0 })}
              editing={editing}
              onEditingChange={setEditing}
            />

            {canvas.removed && (
              <div className="canvas__toast" role="status">
                <span className="canvas__toast-text">{t("canvas.removed", { title: canvas.removed.widget.title })}</span>
                <button type="button" className="canvas__toast-btn" onClick={canvas.undoRemove}>
                  {t("canvas.undo")}
                </button>
                <button type="button" className="widget__icon-btn" onClick={canvas.dismissUndo} aria-label={t("common.close")}>
                  ×
                </button>
              </div>
            )}
          </div>
        </CanvasSourcesProvider>
      </FavoritesProvider>
    </SessionTokenProvider>
  );
}

/** 管理画面（ほかのボタンと同じく、名前の前にアイコンを置く） */
function ConsoleIcon() {
  return (
    <svg className="ai-chat__icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="14" rx="2" />
      <path d="M8 21h8" />
      <path d="M7 9l3 2-3 2" />
    </svg>
  );
}
