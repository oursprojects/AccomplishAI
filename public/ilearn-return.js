(() => {
  "use strict";
  let fragment = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  const title = document.querySelector("h1");
  const status = document.querySelector("[role=status]");
  const button = document.querySelector("button");
  const back = document.querySelector("a");
  const invalid = "The link expired or didn’t match this browser. Start again in AccomplishAI.";
  class Message extends Error {}
  function fail(error) {
    title.textContent = "iLearn couldn’t connect";
    status.textContent =
      error instanceof Message ? error.message : "Check your connection and start again in AccomplishAI.";
    button.hidden = true;
    button.onclick = null;
  }
  async function send(body) {
    const res = await fetch("/api/ilearn/sso", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "same-origin",
      signal: AbortSignal.timeout(50000),
    });
    const result = await res.json();
    if (!res.ok) throw new Message(result.error || invalid);
    return result;
  }
  function offer(text, proceed) {
    button.textContent = text;
    button.hidden = false;
    button.onclick = () => {
      button.hidden = true;
      button.onclick = null;
      proceed().catch(fail);
    };
  }
  function checkLink(link) {
    const check = JSON.parse(localStorage.getItem("ilearn-link-test") || "null");
    if (!check || check.expires < Date.now() || link !== "web+accomplishilearn:check-" + check.id)
      throw new Message(invalid);
    localStorage.removeItem("ilearn-link-test");
    title.textContent = "This browser can return to AccomplishAI";
    status.textContent =
      "Continue to iLearn@Gonzaga to sign in with Google. When you return, review your school account before saving it.";
    offer("Continue to iLearn", async () => {
      status.textContent = "Checking Google sign-in with iLearn…";
      const { destination } = await send({ action: "start" });
      const url = new URL(destination);
      if (url.origin !== "https://ilearn.downstreamtech.net" || url.pathname !== "/admin/tool/mobile/launch.php")
        throw new Message(invalid);
      location.replace(url.href);
    });
  }
  function decode() {
    let link = decodeURIComponent(fragment);
    fragment = "";
    if (link.startsWith("web+accomplishilearn:check-")) {
      checkLink(link);
      return;
    }
    const match = /^web\+accomplishilearn:\/\/token=([a-zA-Z0-9+/]{1,256}={0,2})\/?$/.exec(link);
    if (!match) throw new Message(invalid);
    // Only the mobile service authorization is used. Discard any separate private browser-login field.
    const [proof, value] = atob(match[1]).split(":::", 2);
    if (!/^[a-f0-9]{32}$/.test(proof) || !/^[a-zA-Z0-9]{32}$/.test(value || "")) throw new Message(invalid);
    return { proof, value };
  }
  async function run() {
    const details = decode();
    if (!details) return;
    title.textContent = "Checking your school account…";
    const { student } = await send({ action: "review", ...details });
    title.textContent = "Connect " + student + "?";
    status.textContent =
      "AccomplishAI will encrypt and save this iLearn connection so you can see courses, assignments and updates across your devices. No reports will be submitted automatically.";
    back.textContent = "Cancel";
    back.onclick = async (event) => {
      event.preventDefault();
      button.hidden = true;
      await send({ action: "cancel" }).catch(() => {});
      location.replace("/ilearn");
    };
    offer("Connect my courses", async () => {
      back.hidden = true;
      status.textContent = "Loading courses and updates…";
      try {
        const result = await send({ action: "approve", value: details.value });
        if (!result.connected) throw new Message(invalid);
        location.replace("/ilearn");
      } finally {
        back.hidden = false;
        back.textContent = "Back to AccomplishAI";
        back.onclick = null;
      }
    });
  }
  run().catch(fail);
})();
