// Invoke only from the single authorized production scheduler after cutover.
const secret = process.env.CRON_SECRET;
if (!secret) throw new Error("CRON_SECRET is required");
const response = await fetch("http://127.0.0.1:3000/api/cron/channels", {
  headers: { Authorization: `Bearer ${secret}` },
  signal: AbortSignal.timeout(240_000),
});
if (!response.ok) throw new Error(`Channel sync returned HTTP ${response.status}`);
const result = await response.json();
if (result.ok !== true) throw new Error("One or more channel syncs failed; inspect application logs");
console.log(JSON.stringify({ ok: true, due: result.due }));
