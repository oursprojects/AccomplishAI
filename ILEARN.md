# iLearn at Gonzaga

## Google sign-in through Moodle mobile

Open **iLearn → Set up Google sign-in** in a secure browser. Allow AccomplishAI to open its own links, then select **Test return link**. Only accept a handler belonging to your AccomplishAI origin. The five-minute test has no account data. If the test works, choose **Continue to iLearn**, sign in on the school and Google pages, then check the school account name before choosing **Connect my courses**. Return to the resulting iLearn tab for courses and updates.

This uses Moodle's mobile sign-in, subject to school and account permissions. It requires no Browserbase project or calendar URL. The app checks the school's public mobile settings before sign-in. Enabling mobile services does not guarantee that the school permits every app or course operation. If the school opens a different app, refuses access or the browser fails to return, stop. Never copy a return URL or share a sign-in code.

Many phone browsers cannot register the custom return link. In that case, connect once in a compatible desktop browser such as Chrome or Edge, then open the same deployed AccomplishAI account on your phone and reload iLearn. Your computer can be off after connection. The deployment needs a stable server encryption secret as described below. Use **Disconnect iLearn** to remove the encrypted saved authorization. Repeat setup if the school expires it.

## Open iLearn directly on a phone

Expand **Open pages on iLearn**. Choose **My courses**, **Dashboard and deadlines** or **Notifications** in the iLearn tab. The links open the school site in your browser. Use Google's sign-in option there if prompted. If iLearn returns to the home page after sign-in, choose the link again. This uses the school's session and requires no additional account, cloud browser time or calendar link. These shortcuts do not import data into AccomplishAI. Only use the optional connections below if you need an imported view.

## Temporary browser for the project owner

This is a read-only, single-use import. No Moodle API key or calendar export is needed. After deployment, the browser runs in the cloud. [Browserbase Live View](https://docs.browserbase.com/platform/browser/observability/session-live-view) does not officially support phone keyboards. A physical keyboard may be needed. [Google can decline a software-controlled browser](https://support.google.com/accounts/answer/7675428?hl=en). It requires a separate cloud browser account. Only use a Browserbase Free project that you own and administer yourself. A cloud browser provider and anyone with control of that project are in a position to observe a sign-in. Do not use a shared project, share a Live View link or enter a Google password in an AccomplishAI form.

1. In [Browserbase settings](https://www.browserbase.com/settings), use a dedicated Free project with billing disabled. Verify the [allowance](https://www.browserbase.com/pricing) and keep the project exclusive to this app. The usage endpoint reports minutes, not the billing plan.
2. In AccomplishAI, open **iLearn → Import with Browserbase → One-time browser setup**. Enter your Browserbase API key and, if you have multiple projects, the Project ID. Confirm that billing is off and select **Connect free project**. This checks usage without starting a browser. The key is encrypted in the owner's private Clerk metadata. Set a stable server-side `ILEARN_SESSION_SECRET` or `PERSONAL_GROQ_ENCRYPTION_KEY` of at least 32 characters. Use **Disconnect browser → Remove saved key** to remove the connection and revoke the key in Browserbase settings if needed.

   For server-managed setup instead, set `BROWSERBASE_API_KEY`, `BROWSERBASE_PROJECT_ID` and `ILEARN_BROWSER_FREE_PROJECT=true` in the private server environment and restart or redeploy. These settings take precedence. Neither setup needs a database migration.
3. In AccomplishAI, open **iLearn → Start temporary browser → Open Browserbase Live View**. Sign in manually on iLearn through Google in the remote browser. Open **My courses** and return to the original tab. If Google or the school declines this browser, cancel the session.
4. Check **Courses**, **Agenda**, and **Updates**. The import includes enrolled courses returned by iLearn, up to 100 timeline items and the 50 most recent available notices. Some schools restrict these feeds. The browser closes after the import. **Import again** uses another session. **Clear imported data** restores the previous view. Reloading clears the snapshot.

The verified app owner can start sessions. The server requests a 180-second timeout with recording, logging, paid proxies, CAPTCHA solving and keep-alive disabled. It refuses to start when reported project usage plus three minutes exceeds 55 minutes or a project session is already active. Usage can lag. The safeguard cannot prevent charges on a project with paid billing enabled. Use a dedicated Free account with no paid upgrades. AccomplishAI does not store your Google password or iLearn session cookies. No uploads, unattended checks or notifications use the temporary browser.

## Choose a saved connection

Open **iLearn** in the AccomplishAI navigation on your phone.

- **Calendar link** opens the school calendar. Sign in there, choose **Export calendar**, **All events**, a rolling range, and **Get URL address**. If the school offers that feature, paste the private export address into AccomplishAI once. It grants read access to dated events in the chosen range. Keep the link private. Courses without events, grades, and submission status are unavailable in this mode. Use My Reports to download a named PDF and finish on the school site.
- **iLearn login** requires a separate iLearn username and password and permission to use the school mobile service. Your browser sends the password directly to the school. Never use a Google password. The hub remembers the returned token until disconnected or invalidated. A sign-in made only in My Reports lasts up to eight hours and does not enable background checks.
- AccomplishAI Google sign-in identifies the app user. It cannot authorize a different site or transfer its cookies.

## Course activity

Start in **Courses**. Search for a course and select it to open **Agenda**, including past and upcoming dates. Calendar connections show groups from the export. **Updates** combines school notices and any activity modification dates the source shares. It also compares incoming activities with those already open in this tab and highlights added or rescheduled work. The hub checks every five minutes while visible and when you return after a minute. The comparison starts fresh after you reload.

Select a course to find its assignments and links to school materials. **Check unchecked** reads up to ten assignment statuses at a time. Use the status filter to see missing, draft, submitted and closed work. Grades and feedback depend on what the school publishes. School notices use the latest 25 iLearn notifications. Files and forums open on iLearn.

**Notify this phone** requests Web Push permission and sends a confirmation. On iPhone, open the installed Home Screen app first. One phone can receive alerts per account. The first sync establishes a baseline. Subsequent checks compare up to 100 nearby events and look for new notices and 24-hour and 2-hour reminders. Calendar-only reminders do not know about completed submissions. Changes outside the feed or between checks may be missed. Turning alerts off stops checks for that phone. **Disconnect iLearn** removes the saved link or token and cancels pending jobs. In-progress submissions can finish. The school controls revocation of the underlying token.

## Approve a report

Only individual PDF reports for OJT course 407 are supported. The student, week, dates, and assignment must match. In **My Reports → Details → Send to iLearn**, review the selected destination and filename. Submit now or choose **Schedule for later** on a saved iLearn account. Approve each report separately. The time picker uses your device time. The hub shows Manila time.

Schedule 15 minutes to 7 days ahead and at least an hour before the deadline. Leave extra time. Scheduling stores an encrypted copy of that PDF until the job is claimed or cancelled. Editing the report invalidates approval. A job older than an hour, a changed deadline, or a different connection cannot send. Team assignments and declarations require manual action. **Scheduled** is pending. Only **Submitted** confirms delivery. Check draft, expired, changed, or uncertain jobs on iLearn. Dismiss a finished job before scheduling that report again.

## Hosting

1. Keep a stable server-only random secret of at least 32 characters in Vercel as `ILEARN_SESSION_SECRET`. The existing `PERSONAL_GROQ_ENCRYPTION_KEY` is the fallback. Independent keys for encrypted Clerk private metadata, Web Push, and the submission session are derived from this secret. Rotation requires reconnecting accounts and re-enabling push. Never export private metadata in Clerk session claims. Do not record private calendar URLs, request bodies or tokens in logs.
2. For scheduled submissions, apply [migration 0024](supabase/migrations/0024_ilearn_queue.sql) in the Supabase project after the existing migrations and set the server-only `SUPABASE_SERVICE_ROLE_KEY` in Vercel. The queue is inaccessible to browser roles. Scheduling is hidden if the table or key is missing. Neither is needed for the calendar.
3. Deploy to `https://accomplishai.vercel.app` and enable the [Check iLearn workflow](.github/workflows/ilearn.yml) on the public repository's main branch. It uses a GitHub OIDC token scoped to this repository, branch, workflow and production endpoint. The worker does not send student data to GitHub. Forks and private repositories skip this workflow. If the domain, repository, or branch changes, update both the workflow and the sync route together.
4. Before relying on the scheduler, enable alerts, run **Check iLearn** on main at least ten minutes after opting in, refresh the hub and confirm the last check advances. An immediate test notification alone verifies only the push subscription. Verify submission status independently ahead of a deadline.

The workflow requests checks every 15 minutes. [GitHub standard runners in public repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions) are free. [GitHub can delay or drop scheduled jobs and disable them after 60 days of inactivity](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). Keep the app within Clerk, Supabase and Vercel allowances. There is no paid browser service. Notifications and job timing are best effort.
