"use strict";
document.getElementById("pwForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("pwBtn");
    const msg = document.getElementById("pwMsg");
    btn.disabled = true;
    msg.textContent = "";
    try {
        const r = await fetch("/api/login", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({password: document.getElementById("pw").value}),
        });
        if (r.ok) {
            const next = new URLSearchParams(location.search).get("next") || "/";
            location.replace(next.startsWith("/") && !next.startsWith("//") ? next : "/");
            return;
        }
        msg.textContent = (await r.json().catch(() => ({}))).error || "Anmeldung fehlgeschlagen.";
    } catch {
        msg.textContent = "Server nicht erreichbar.";
    }
    btn.disabled = false;
    document.getElementById("pw").select();
});
