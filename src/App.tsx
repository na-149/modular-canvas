import { useState } from "react";
import LoginPage from "./components/LoginPage/LoginPage";
import HomePage from "./components/HomePage/HomePage";
import { clearSession, loadSession, saveSession, Session } from "./auth/session";

export default function App() {
  const [session, setSession] = useState<Session | null>(loadSession);

  if (!session) {
    return (
      <LoginPage
        onSuccess={(res, remember) => {
          saveSession(res, remember);
          setSession(res);
        }}
      />
    );
  }

  return (
    <HomePage
      user={session.user}
      onLogout={() => {
        clearSession();
        setSession(null);
      }}
    />
  );
}
