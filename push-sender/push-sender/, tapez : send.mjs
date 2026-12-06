import webpush from "web-push";

const need = ["FIREBASE_DB_URL", "FIREBASE_WEB_API_KEY", "ADMIN_EMAIL", "ADMIN_PASSWORD", "VAPID_PUBLIC", "VAPID_PRIVATE"];
for (const k of need) if (!process.env[k]) { console.error("Variable manquante :", k); process.exit(1); }
const env = process.env;
const base = env.FIREBASE_DB_URL.replace(/\/+$/, "");
webpush.setVapidDetails(env.VAPID_SUBJECT || "mailto:" + env.ADMIN_EMAIL, env.VAPID_PUBLIC, env.VAPID_PRIVATE);

const DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

const auth = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + encodeURIComponent(env.FIREBASE_WEB_API_KEY), {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD, returnSecureToken: true })
}).then(r => r.json());
if (!auth.idToken) { console.error("Connexion admin refusée :", JSON.stringify(auth.error || auth)); process.exit(1); }
const url = (p) => `${base}/${p}.json?auth=${encodeURIComponent(auth.idToken)}`;
const get = async (p) => { const r = await fetch(url(p)); if (!r.ok) throw new Error(p + " HTTP " + r.status); return (await r.json()) || {}; };

const devices = await get("push");
const sent = await get("sent");
const now = Date.now();
const toMark = {};
let nbSent = 0;

for (const [id, d] of Object.entries(devices)) {
  let sub, tasks, prefs;
  try { sub = JSON.parse(d.sub); tasks = JSON.parse(d.tasks); prefs = JSON.parse(d.prefs); } catch { continue; }
  const local = new Date(now + Number(d.tz) * 60000);
  const dayName = DAYS[(local.getUTCDay() + 6) % 7];
  const nowMin = local.getUTCHours() * 60 + local.getUTCMinutes();
  const dateKey = local.toISOString().slice(0, 10);

  for (const t of tasks) {
    if (t.d !== dayName || !/^\d{2}:\d{2}$/.test(t.s)) continue;
    const [h, m] = t.s.split(":").map(Number);
    const diff = h * 60 + m - nowMin;
    let kind = null, title, body;
    if (diff <= 15 && diff > 5 && prefs.a) { kind = 15; title = "🎒 Prépare-toi (15 min)"; body = `${t.t} commence à ${t.s}.`; }
    else if (diff <= 5 && diff > 0 && prefs.b) { kind = 5; title = "⏰ Bientôt l'heure (5 min)"; body = `${t.t} démarre dans 5 min (${t.s}) !`; }
    else if (diff <= 0 && diff > -10 && prefs.c) { kind = 0; title = "🚀 C'est l'heure !"; body = `Début de : ${t.t} (${t.s} - ${t.e})`; }
    if (kind === null) continue;

    const key = `${id}_${dateKey}_${t.i}_${kind}`.replace(/[^A-Za-z0-9_-]/g, "_");
    if (sent[key] || toMark[key]) continue;
    try {
      await webpush.sendNotification(sub, JSON.stringify({ title, body, tag: title + body, url: "./index.html" }), { TTL: 600, urgency: "high" });
      toMark[key] = now; nbSent++;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        await fetch(url("push/" + encodeURIComponent(id)), { method: "DELETE" });
        console.log("Abonnement expiré supprimé :", id);
        break;
      }
      console.error("Échec d'envoi pour", id, err.statusCode || err.message);
    }
  }
}

const patch = { ...toMark };
for (const [k, ts] of Object.entries(sent)) if (now - ts > 3 * 86400000) patch[k] = null;
if (Object.keys(patch).length) {
  await fetch(url("sent"), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
}
console.log(`${Object.keys(devices).length} appareil(s), ${nbSent} notification(s) envoyée(s).`);
