import { useEffect, useRef, useState } from "react";
import { acceptInvite, FriendUser, previewInvite } from "../../api/friends";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import { Avatar } from "./FriendsMenu";
import { friendsErrorKey } from "./useFriends";
import "./Friends.css";

/** /friend/<コード> を開いたときにコードを置いておく場所（ログインをはさんでも残す） */
export const INVITE_KEY = "mc.friendInvite";

export function savePendingInvite(code: string) {
  try {
    sessionStorage.setItem(INVITE_KEY, code);
  } catch {
    /* 保存できなければ何もしない */
  }
}

/** 置いてあるコードを読む（消すのは effect で。StrictMode で 2 回呼ばれても同じ値になるように） */
function peekPendingInvite(): string | null {
  try {
    return sessionStorage.getItem(INVITE_KEY);
  } catch {
    return null;
  }
}

type State =
  | { kind: "loading" }
  | { kind: "ask"; user: FriendUser }
  | { kind: "info"; user: FriendUser | null; text: MessageKey }
  | { kind: "busy"; user: FriendUser };

/**
 * 友達追加の URL から来たときの確認。「◯◯さんと友達になりますか？」と聞いてから追加する。
 * 追加できたら onAdded でその人とのチャットを開く。
 */
export default function FriendInvite({ token, onAdded }: { token: string; onAdded: (userId: string) => void }) {
  const { t } = usePreferences();
  const [code] = useState(peekPendingInvite);
  const [state, setState] = useState<State | null>(code ? { kind: "loading" } : null);
  const okRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!code) return;
    try {
      sessionStorage.removeItem(INVITE_KEY);
    } catch {
      /* 消せなくても続ける */
    }
    let alive = true;
    previewInvite(token, code).then(
      (r) => {
        if (!alive) return;
        if (r.status === "self") setState({ kind: "info", user: r.user, text: "friends.inviteSelf" });
        else if (r.status === "friends") setState({ kind: "info", user: r.user, text: "friends.inviteAlready" });
        else setState({ kind: "ask", user: r.user });
      },
      (err) => alive && setState({ kind: "info", user: null, text: friendsErrorKey(err) }),
    );
    return () => {
      alive = false;
    };
  }, [token, code]);

  useEffect(() => {
    okRef.current?.focus();
  }, [state?.kind]);

  if (!state || state.kind === "loading") return null;
  const close = () => setState(null);

  const accept = async (user: FriendUser) => {
    setState({ kind: "busy", user });
    try {
      await acceptInvite(token, code!);
      setState(null);
      onAdded(user.id);
    } catch (err) {
      setState({ kind: "info", user, text: friendsErrorKey(err) });
    }
  };

  const user = state.user;
  return (
    <div className="friends-invite" onKeyDown={(e) => e.key === "Escape" && state.kind !== "busy" && close()}>
      <div className="friends-invite__box" role="dialog" aria-modal="true" aria-labelledby="friends-invite-title">
        {user && <Avatar name={user.name} />}
        <h2 id="friends-invite-title">{t("friends.inviteTitle")}</h2>
        {state.kind === "info" ? (
          <>
            <p>{t(state.text, { name: user?.name ?? "" })}</p>
            <div className="friends__actions">
              <button ref={okRef} type="button" className="widget__btn widget__btn--primary" onClick={close}>
                {t("common.close")}
              </button>
            </div>
          </>
        ) : (
          <>
            <p>{t("friends.inviteAsk", { name: user!.name, username: user!.username })}</p>
            <div className="friends__actions">
              <button type="button" className="widget__btn" onClick={close} disabled={state.kind === "busy"}>
                {t("common.cancel")}
              </button>
              <button
                ref={okRef}
                type="button"
                className="widget__btn widget__btn--primary"
                onClick={() => accept(user!)}
                disabled={state.kind === "busy"}
              >
                {t("friends.inviteAccept")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
