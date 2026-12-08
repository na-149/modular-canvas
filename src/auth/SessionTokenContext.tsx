import { createContext, ReactNode, useContext } from "react";

/**
 * ログイン中のトークンを、画面の奥の部品（キャンバスのウィジェットなど）へ渡す。
 * HomePage が SessionTokenProvider で包む。
 */
const SessionTokenContext = createContext<string | null>(null);

export function SessionTokenProvider({ token, children }: { token: string; children: ReactNode }) {
  return <SessionTokenContext.Provider value={token}>{children}</SessionTokenContext.Provider>;
}

export function useSessionToken(): string {
  const token = useContext(SessionTokenContext);
  if (token === null) throw new Error("SessionTokenProvider の中で使ってください");
  return token;
}
