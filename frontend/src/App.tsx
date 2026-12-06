import { useEffect, useState } from "react";

type HealthState = "checking" | "ok" | "error";

function App() {
  const [health, setHealth] = useState<HealthState>("checking");

  useEffect(() => {
    let cancelled = false;

    fetch("/api/health")
      .then((res) => {
        if (!res.ok) {
          throw new Error("Health check failed");
        }
        return res.json() as Promise<{ status?: string }>;
      })
      .then((data) => {
        if (!cancelled) {
          setHealth(data.status === "ok" ? "ok" : "error");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHealth("error");
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="hello-container">
      <section className="hello-card">
        <h1>سلام! یاور آماده است</h1>
        <p className="subtitle">Hello from Yavar</p>
        <p className="health-status" data-status={health}>
          {health === "checking" && "در حال بررسی سرور..."}
          {health === "ok" && "وضعیت سرور: متصل (ok)"}
          {health === "error" && "وضعیت سرور: در دسترس نیست"}
        </p>
      </section>
    </main>
  );
}

export default App;
