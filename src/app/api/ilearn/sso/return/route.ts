// Keep the protocol handoff off the main app shell. No third-party scripts, analytics or service-worker cache.
export function GET() {
  return new Response(
    `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect iLearn · AccomplishAI</title>
<script src="/ilearn-return.js" defer></script>
<style>
body{margin:0 auto;max-width:32rem;padding:10vh 1.25rem;background:#f7f9fd;color:#122d4d;font:1rem/1.55 system-ui,sans-serif}
header{color:#1946b8;font-weight:700;border-bottom:1px solid #c6d4e1;padding-bottom:1rem}
h1{font-size:1.65rem;line-height:1.25;letter-spacing:-.03em;overflow-wrap:anywhere}
button,a{font:inherit;font-weight:600;min-height:48px;cursor:pointer}
button{border:0;border-radius:8px;padding:.65rem 1rem;color:white;background:#1b46b7;margin-right:1rem}
a{display:inline-flex;align-items:center;color:#1946b8}
</style></head>
<body><header>AccomplishAI &nbsp; / &nbsp; iLearn</header><main>
<h1>Checking your return link…</h1>
<p role="status">Keep this tab open. If this takes too long, return to AccomplishAI and try again.</p>
<button hidden></button><a href="/ilearn">Back to AccomplishAI</a>
</main></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex, nofollow",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
