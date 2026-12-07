import LoginPage from "./components/LoginPage/LoginPage";

export default function App() {
  return <LoginPage onSuccess={(res) => console.log("ログイン成功", res)} />;
}
