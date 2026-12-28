/**
 * Built-in optional demo website: CampusConnect University Events Portal.
 * Served both over HTTP (/demo/campusconnect) and directly inside Playwright route
 * interception for demo://campusconnect so external SSRF rules stay 100% strict.
 */

export function renderCampusConnectPage(pagePath: string): { status: number; contentType: string; body: string } {
  const pathClean = pagePath.split('?')[0].replace(/\/+$/, '') || '/';

  if (pathClean === '/events/ai-innovation-summit') {
    return {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: wrapLayout(
        'AI Innovation Summit 2026 — CampusConnect',
        `
        <nav class="crumbs" aria-label="Breadcrumb">
          <a href="demo://campusconnect">Home</a> / <a href="demo://campusconnect/events">Events</a> / AI Innovation Summit
        </nav>
        <section class="hero-card">
          <p class="eyebrow">Annual Engineering Symposium</p>
          <h1>AI Innovation Summit 2026</h1>
          <p class="lead">Join faculty researchers, graduate fellows, and undergraduate engineers for a full-day symposium covering autonomous LLM agents, human-centered evaluation, and trustworthy deployment.</p>
          <dl class="facts">
            <div><dt>Date</dt><dd>Saturday, November 14, 2026 · 09:30 – 17:00</dd></div>
            <div><dt>Venue</dt><dd>Turing Auditorium, Hall B (North Campus)</dd></div>
            <div><dt>Fee</dt><dd>Free for enrolled students (RSVP required)</dd></div>
            <div><dt>Seats Remaining</dt><dd>42 of 180 seats</dd></div>
          </dl>
          <div class="actions">
            <a class="btn-primary" href="demo://campusconnect/register?event=ai-innovation-summit">Proceed to Student Registration</a>
            <a class="btn-ghost" href="demo://campusconnect/events">Back to Events</a>
          </div>
        </section>
        <section class="panel">
          <h2>Keynote Schedule</h2>
          <table class="schedule">
            <thead><tr><th>Time</th><th>Session</th><th>Speaker</th></tr></thead>
            <tbody>
              <tr><td>09:30</td><td>Opening Remarks: Human Factors in AI Labs</td><td>Dr. Elena Kovacs</td></tr>
              <tr><td>10:30</td><td>Autonomous Persona Simulation Benchmarks</td><td>Prof. Arvind Nair</td></tr>
              <tr><td>13:30</td><td>Interactive Usability Evaluation Workshop</td><td>HCI Graduate Group</td></tr>
              <tr><td>16:00</td><td>Student Poster Showcase & Closing Reception</td><td>Hall B Atrium</td></tr>
            </tbody>
          </table>
        </section>
        <section class="panel">
          <h2>Participant Guidelines</h2>
          <p>Attendees should bring a valid student ID badge for auditorium check-in. Dummy test entries are accepted on the demonstration portal.</p>
        </section>
        `,
      ),
    };
  }

  if (pathClean === '/events') {
    return {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: wrapLayout(
        'Upcoming Events — CampusConnect',
        `
        <nav class="crumbs" aria-label="Breadcrumb">
          <a href="demo://campusconnect">Home</a> / Events
        </nav>
        <h1>Upcoming Campus Events</h1>
        <p class="lead">Browse academic symposia, workshops, and student showcases across faculties.</p>
        <div class="grid">
          <article class="event-card">
            <p class="meta">Symposium · November 14, 2026</p>
            <h2>AI Innovation Summit 2026</h2>
            <p>Full-day research summit exploring LLM agents, usability heuristics, and student poster presentations in Turing Auditorium.</p>
            <a class="btn-primary" href="demo://campusconnect/events/ai-innovation-summit">View Event Details</a>
          </article>
          <article class="event-card">
            <p class="meta">Colloquium · November 21, 2026</p>
            <h2>Sustainable Robotics Forum</h2>
            <p>Faculty roundtable on low-power actuators and recyclable laboratory robotics enclosures.</p>
            <a class="btn-ghost" href="demo://campusconnect/events/robotics-forum">View Summary</a>
          </article>
          <article class="event-card">
            <p class="meta">Workshop · December 02, 2026</p>
            <h2>Academic Data Visualization Lab</h2>
            <p>Practical afternoon clinic on legible chart palettes, error bars, and accessible tables.</p>
            <a class="btn-ghost" href="demo://campusconnect/events/dataviz-lab">View Summary</a>
          </article>
        </div>
        `,
      ),
    };
  }

  if (pathClean === '/events/robotics-forum' || pathClean === '/events/dataviz-lab') {
    const isRobotics = pathClean.includes('robotics');
    return {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: wrapLayout(
        isRobotics ? 'Sustainable Robotics Forum — CampusConnect' : 'Data Visualization Lab — CampusConnect',
        `
        <nav class="crumbs"><a href="demo://campusconnect">Home</a> / <a href="demo://campusconnect/events">Events</a> / Details</nav>
        <section class="hero-card">
          <h1>${isRobotics ? 'Sustainable Robotics Forum' : 'Academic Data Visualization Lab'}</h1>
          <p class="lead">${isRobotics ? 'Faculty roundtable covering low-power laboratory robotics.' : 'Hands-on clinic on reproducible scientific charts.'}</p>
          <p>Looking for the AI Innovation Summit? Return to the events directory to view summit details and open student registration.</p>
          <a class="btn-primary" href="demo://campusconnect/events">Return to Events Directory</a>
        </section>
        `,
      ),
    };
  }

  if (pathClean === '/register') {
    return {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: wrapLayout(
        'Student Registration — CampusConnect',
        `
        <nav class="crumbs" aria-label="Breadcrumb">
          <a href="demo://campusconnect">Home</a> / <a href="demo://campusconnect/events">Events</a> / Register
        </nav>
        <section class="panel form-panel">
          <h1>Event Registration</h1>
          <p class="lead">Complete the student RSVP form below using dummy test information for demonstration purposes.</p>
          <div id="form-error" class="alert-error" role="alert" style="display:none;"></div>
          <form id="registration-form" novalidate>
            <div class="field">
              <label for="eventSelect">Event Selection</label>
              <select id="eventSelect" name="event">
                <option value="AI Innovation Summit 2026">AI Innovation Summit 2026</option>
                <option value="Sustainable Robotics Forum">Sustainable Robotics Forum</option>
                <option value="Academic Data Visualization Lab">Academic Data Visualization Lab</option>
              </select>
            </div>
            <div class="field">
              <label for="fullName">Full Name</label>
              <input id="fullName" name="fullName" type="text" placeholder="Enter student full name" autocomplete="off" />
            </div>
            <div class="field">
              <label for="studentEmail">Institutional Email</label>
              <input id="studentEmail" name="studentEmail" type="email" placeholder="name@example.edu" autocomplete="off" />
            </div>
            <div class="field">
              <label for="studentId">SID Code</label>
              <input id="studentId" name="studentId" type="text" placeholder="e.g. STU-2026-001" autocomplete="off" />
              <small class="hint">Minor UX note: abbreviated label intentionally mirrors common campus jargon.</small>
            </div>
            <div class="field">
              <label for="department">Department / Track</label>
              <select id="department" name="department">
                <option value="">Choose track...</option>
                <option value="Computer Science">Computer Science</option>
                <option value="Human-Computer Interaction">Human-Computer Interaction</option>
                <option value="Electrical Engineering">Electrical Engineering</option>
                <option value="Data Science">Data Science</option>
              </select>
            </div>
            <div class="field">
              <label for="attendance">Session Preference</label>
              <select id="attendance" name="attendance">
                <option value="In-person (Turing Auditorium)">In-person (Turing Auditorium)</option>
                <option value="Livestream Only">Livestream Only</option>
              </select>
            </div>
            <div class="actions">
              <button type="submit" class="btn-primary" id="submit-rsvp">Confirm RSVP</button>
              <a class="btn-ghost" href="demo://campusconnect/events/ai-innovation-summit">Cancel</a>
            </div>
          </form>
        </section>
        <section id="confirmation-box" class="hero-card" style="display:none;" aria-live="polite">
          <p class="eyebrow">Registration Confirmed</p>
          <h1>You are registered for the AI Innovation Summit 2026</h1>
          <p id="confirmation-details" class="lead"></p>
          <p class="meta" id="confirmation-ref"></p>
          <div class="actions">
            <a class="btn-ghost" href="demo://campusconnect">Return to CampusConnect Home</a>
          </div>
        </section>
        <script>
          const form = document.getElementById('registration-form');
          const errBox = document.getElementById('form-error');
          const confBox = document.getElementById('confirmation-box');
          form.addEventListener('submit', function(e) {
            e.preventDefault();
            errBox.style.display = 'none';
            const name = document.getElementById('fullName').value.trim();
            const email = document.getElementById('studentEmail').value.trim();
            const dept = document.getElementById('department').value.trim();
            const eventName = document.getElementById('eventSelect').value;
            const sid = document.getElementById('studentId').value.trim() || 'DEMO-000';
            if (!name || !email || !email.includes('@')) {
              errBox.textContent = 'Please provide both a full name and a valid dummy email address containing @.';
              errBox.style.display = 'block';
              return;
            }
            if (!dept) {
              errBox.textContent = 'Please select a Department / Track before confirming your RSVP.';
              errBox.style.display = 'block';
              return;
            }
            form.parentElement.style.display = 'none';
            confBox.style.display = 'block';
            document.getElementById('confirmation-details').textContent =
              'Confirmation recorded for ' + name + ' (' + email + ') in ' + dept + ' for ' + eventName + '.';
            document.getElementById('confirmation-ref').textContent =
              'Reference ID: CC-' + Math.floor(100000 + Math.random() * 900000) + ' · SID: ' + sid + ' · Status: Confirmed (Demo Mode)';
            document.title = 'Registration Confirmed — CampusConnect';
          });
        </script>
        `,
      ),
    };
  }

  // Default Home page
  return {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: wrapLayout(
      'CampusConnect — University Events & Student Portal',
      `
      <section class="hero-card">
        <p class="eyebrow">University Student Portal · Demo Sandbox</p>
        <h1>Discover Academic Events & Research Symposia</h1>
        <p class="lead">CampusConnect brings together faculty lectures, engineering summits, and student workshops across North Campus.</p>
        <div class="actions">
          <a class="btn-primary" href="demo://campusconnect/events">Explore Events Directory</a>
          <a class="btn-ghost" href="demo://campusconnect/register">Quick RSVP Form</a>
        </div>
      </section>
      <section class="grid">
        <article class="event-card">
          <p class="meta">Featured · Nov 14</p>
          <h2>AI Innovation Summit 2026</h2>
          <p>Autonomous agents, heuristic evaluation workshops, and undergraduate research demos in Turing Auditorium.</p>
          <a class="link-inline" href="demo://campusconnect/events/ai-innovation-summit">Summit Details &rarr;</a>
        </article>
        <article class="event-card">
          <p class="meta">Campus Bulletin</p>
          <h2>Student Check-in Desk</h2>
          <p>Registration opens 30 minutes prior to every keynote. No payment is required for enrolled student badges.</p>
          <a class="link-inline" href="demo://campusconnect/events">View All Events &rarr;</a>
        </article>
        <article class="event-card">
          <p class="meta">Notice</p>
          <h2>Q3 Archival Portal</h2>
          <p>Past workshop transcripts and slide decks are maintained separately under the library directory.</p>
          <span class="subtle">Archive access offline</span>
        </article>
      </section>
      `,
    ),
  };
}

function wrapLayout(title: string, mainHtml: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #faf6f0; color: #2b1e16; line-height: 1.55; }
    header { background: #2b1e16; color: #f6efe6; padding: 16px 32px; display: flex; justify-content: space-between; align-items: center; }
    .brand { font-weight: 700; font-size: 18px; color: #f6efe6; text-decoration: none; letter-spacing: 0.01em; }
    header nav a { color: #e6d8c7; text-decoration: none; margin-left: 20px; font-size: 14px; }
    header nav a:hover { color: #ffffff; text-decoration: underline; }
    main { max-width: 960px; margin: 32px auto; padding: 0 24px 48px; }
    .crumbs { font-size: 13px; color: #6e5a4d; margin-bottom: 18px; }
    .crumbs a { color: #6e5a4d; text-decoration: none; }
    .crumbs a:hover { text-decoration: underline; }
    .hero-card, .panel, .event-card { background: #ffffff; border: 1px solid #e4d8ca; border-radius: 12px; padding: 24px 28px; margin-bottom: 20px; }
    .eyebrow { font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: #8c6a43; margin: 0 0 8px; }
    h1 { font-size: 28px; margin: 0 0 12px; color: #241811; }
    h2 { font-size: 19px; margin: 0 0 10px; color: #2b1e16; }
    .lead { font-size: 16px; color: #4e3c30; margin: 0 0 20px; }
    .meta { font-size: 12px; color: #7a6456; margin: 0 0 6px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 18px; }
    .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin: 16px 0 24px; padding: 16px; background: #f8f2ea; border-radius: 8px; }
    .facts dt { font-size: 11px; color: #7a6456; text-transform: uppercase; letter-spacing: 0.04em; }
    .facts dd { margin: 4px 0 0; font-size: 14px; font-weight: 600; color: #2b1e16; }
    .actions { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin-top: 16px; }
    .btn-primary { display: inline-block; background: #3b281e; color: #faf6f0; padding: 10px 18px; border-radius: 8px; text-decoration: none; font-size: 14px; font-weight: 600; border: none; cursor: pointer; }
    .btn-primary:hover { background: #52392b; }
    .btn-ghost { display: inline-block; background: transparent; color: #3b281e; padding: 10px 16px; border-radius: 8px; border: 1px solid #d4c4b2; text-decoration: none; font-size: 14px; font-weight: 500; cursor: pointer; }
    .link-inline { color: #6f4e37; font-weight: 600; font-size: 14px; text-decoration: none; }
    .subtle { font-size: 12px; color: #8c7a6b; }
    .schedule { width: 100%; border-collapse: collapse; font-size: 14px; }
    .schedule th, .schedule td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #ece2d6; }
    .schedule th { color: #6e5a4d; font-size: 12px; font-weight: 600; }
    .form-panel { max-width: 600px; }
    .field { margin-bottom: 16px; }
    .field label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; color: #2b1e16; }
    .field input, .field select { width: 100%; padding: 10px 12px; border: 1px solid #cbb9a5; border-radius: 8px; font-size: 14px; color: #2b1e16; background: #fffdfb; }
    .hint { display: block; font-size: 11px; color: #8c7a6b; margin-top: 4px; }
    .alert-error { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; padding: 12px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
    footer { text-align: center; font-size: 12px; color: #7a6456; padding: 20px; border-top: 1px solid #e4d8ca; }
  </style>
</head>
<body>
  <header>
    <a class="brand" href="demo://campusconnect">CampusConnect</a>
    <nav>
      <a href="demo://campusconnect">Home</a>
      <a href="demo://campusconnect/events">Events</a>
      <a href="demo://campusconnect/register">RSVP</a>
      <a href="demo://campusconnect/events/ai-innovation-summit">AI Summit</a>
    </nav>
  </header>
  <main>${mainHtml}</main>
  <footer>CampusConnect Demonstration Sandbox · Synthetic User Lab</footer>
</body>
</html>`;
}
