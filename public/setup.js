// First-time login setup. Kept apart from the sign-in page so that page stays a plain sign-in form.
const $ = (sel) => document.querySelector(sel);
let username = "";

async function api(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "request failed");
  return data;
}

function toast(message) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = message;
  document.body.append(t);
  setTimeout(() => t.remove(), 2400);
}

$("#setup-start").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  $("#setup-error").textContent = "";
  try {
    const r = await api("/api/setup/start", {
      username: form.username.value,
      setup_code: form.setup_code.value,
      password: form.password.value,
    });
    username = form.username.value.trim().toLowerCase();
    $("#setup-key").textContent = r.secret.match(/.{1,4}/g).join(" ");
    $("#setup-key").dataset.raw = r.secret;
    $("#setup-link").href = r.uri;
    form.hidden = true;
    $("#setup-confirm").hidden = false;
  } catch (err) {
    $("#setup-error").textContent = err.message;
  }
});

$("#setup-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("#setup-key").dataset.raw);
    toast("Key copied");
  } catch {
    toast("Press and hold the key to copy it");
  }
});

$("#setup-confirm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  $("#setup-error").textContent = "";
  try {
    await api("/api/setup/confirm", { username, code: form.code.value });
    location.assign("/"); // signed in; the app loads
  } catch (err) {
    $("#setup-error").textContent = err.message;
    if (/expired/.test(err.message)) {
      form.hidden = true;
      $("#setup-start").hidden = false;
    }
  }
});
