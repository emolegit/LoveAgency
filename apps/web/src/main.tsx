import "./base.css";
import { lazy, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { api } from "./api";
import Catalog from "./Catalog";
const Admin = lazy(() => import("./Admin"));
const client = new QueryClient();
async function login() {
  if (
    !window.Telegram?.WebApp &&
    !["127.0.0.1", "localhost"].includes(location.hostname)
  ) {
    await new Promise<void>((ok, fail) => {
      const sdk = document.createElement("script");
      sdk.src = "https://telegram.org/js/telegram-web-app.js";
      sdk.onload = () => ok();
      sdk.onerror = fail;
      document.head.append(sdk);
      setTimeout(fail, 12000);
    });
  }
  const tg = window.Telegram?.WebApp;
  tg?.ready();
  tg?.expand();
  if (tg?.isVersionAtLeast("6.9")) tg.setHeaderColor("#100f10");
  return api<{ username: string; admin: boolean; mainAdmin: boolean }>(
    "/api/session",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: tg?.initData ?? "" }),
    },
  );
}
function App() {
  const [manage, setManage] = useState(false);
  const { data, isError, refetch } = useQuery({
    queryKey: ["session"],
    queryFn: login,
    staleTime: Infinity,
    retry: false,
  });
  const loading = (
    <div className="grid min-h-dvh place-content-center text-3xl font-serif motion-safe:animate-pulse">
      LoveAgency
    </div>
  );
  if (isError)
    return (
      <main className="grid min-h-dvh place-content-center gap-6 p-8 text-center">
        <h1 className="text-4xl font-serif">LoveAgency</h1>
        <p>
          Откройте каталог через Telegram. Если он уже открыт, попробуйте ещё
          раз.
        </p>
        <button
          className="rounded-xl bg-[#a32545] p-4"
          onClick={() => void refetch()}
        >
          Повторить
        </button>
      </main>
    );
  if (!data) return loading;
  if (data.admin && manage)
    return (
      <Suspense fallback={loading}>
        <Admin
          mainAdmin={data.mainAdmin}
          username={data.username}
          onClose={() => setManage(false)}
        />
      </Suspense>
    );
  return (
    <Catalog
      username={data.username}
      openAdmin={data.admin ? () => setManage(true) : undefined}
    />
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
);
