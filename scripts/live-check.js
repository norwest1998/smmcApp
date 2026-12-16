async function checkLiveResults() {
      try {
        const r = await (await fetch(location.origin + "/live", { cache: "no-store" })).json();   // public, no sign-in
        const btn = document.getElementById("btn-live-results");
        if (!btn) return;
        const ev = r && r.events && r.events[0];
        if (ev) {
          btn.style.display = "inline-flex";
          btn.href = r.events.length === 1 ? `liveResults.html?event=${encodeURIComponent(ev.id)}` : "liveResults.html";
          btn.title = r.events.length === 1 ? `Live: ${ev.title}` : `${r.events.length} events live`;
        } else {
          btn.style.display = "none";
        }
      } catch (e) {
        console.warn("Live results check failed:", e);
      }
    }

    