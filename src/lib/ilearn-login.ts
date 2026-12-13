// Only call from the student's browser. iLearn receives the password directly.
// Return just the Moodle API token, never the separate private SSO token.
export async function signInToIlearn(username: string, password: string) {
  if (!username.trim() || !password) throw new Error("Enter your iLearn username and password.");
  const body = new URLSearchParams({ username: username.trim(), password, service: "moodle_mobile_app" });
  let result: unknown;
  try {
    const response = await fetch("https://ilearn.downstreamtech.net/login/token.php", {
      method: "POST",
      body,
      credentials: "omit",
      redirect: "error",
      mode: "cors",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(18000),
    });
    if (response.status === 429) {
      result = { errorcode: "toomanyrequests" };
    } else {
      result = await response.json();
      if (!response.ok && !(result && typeof result === "object" && "errorcode" in result)) throw new Error();
    }
  } catch {
    throw new Error("Couldn’t reach iLearn. Check your connection or open the assignment directly.");
  }
  if (!result || typeof result !== "object") throw new Error("Open iLearn to finish signing in.");
  if ("errorcode" in result) {
    switch (result.errorcode) {
      case "invalidlogin":
        throw new Error(
          "iLearn didn’t accept these details. Check your iLearn password. If you only use Google, choose the Google option.",
        );
      case "toomanyrequests":
      case "loginblocked":
        throw new Error("Sign-in is temporarily limited. Wait before trying again.");
      case "passwordisexpired":
        throw new Error("Your password expired. Update it on iLearn before connecting.");
      default:
        throw new Error(
          "iLearn requires another sign-in step or hasn’t enabled app access for this account. Open iLearn to continue.",
        );
    }
  }
  if (!("token" in result) || typeof result.token !== "string" || !/^[a-zA-Z0-9]{32}$/.test(result.token)) {
    throw new Error("iLearn didn’t authorize this sign-in. Open the assignment directly.");
  }
  return result.token;
}
