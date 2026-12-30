const f = document.getElementById("bf");
if (f) {
  const apply = () => {
    const q = f.value.trim().toLowerCase();
    document.querySelectorAll("article.board").forEach((a) => {
      a.hidden = Boolean(q && !a.textContent.toLowerCase().includes(q));
    });
    document.querySelectorAll("main section").forEach((s) => {
      if (!s.querySelector("article.board")) return; // leave sections without board cards alone
      s.hidden = Boolean(q && !s.querySelector("article.board:not([hidden])"));
    });
  };
  f.addEventListener("input", apply);
  window.addEventListener("pageshow", apply); // re-apply when restored from the back/forward cache
  apply();
}
