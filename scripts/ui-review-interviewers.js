const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

function interviewerFixture() {
  const source = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/large-fixture.json'), 'utf8'));
  const requisition = { ...source.requisitions[0], req_title: 'Senior Principal Engineer — Infrastructure, Distributed Systems and Reliability', function: 'Engineering and Infrastructure', status: 'Open' };
  const candidates = source.candidates.slice(0, 20).map((candidate, index) => ({ ...candidate, candidate_id: String(1000 + index), ats_candidate_id: String(2000 + index), req_id: requisition.req_id, name: `Synthetic Candidate ${index}`, disposition: 'Active', current_stage: 'ONSITE', hired_at: null }));
  const users = [...source.users, ...Array.from({ length: 4 }, (_, index) => ({ user_id: `audit-interviewer-${index}`, name: `Synthetic Interviewer ${index} — Reliability Engineering`, role: 'Hiring Manager', email: null }))];
  const events = [];
  for (let index = 0; index < 16; index += 1) {
    const completed = index < 12;
    const started = new Date(Date.now() + (completed ? -(index + 2) : 1) * 86400000);
    const ended = new Date(started.getTime() + (completed ? 1 : 2) * 3600000);
    const interviewers = completed ? [`audit-interviewer-${index % 3}`, 'audit-interviewer-3'] : ['audit-interviewer-0'];
    events.push({
      event_id: `audit-interview-${index}`, candidate_id: candidates[index].candidate_id, req_id: requisition.req_id,
      event_type: completed ? 'INTERVIEW_COMPLETED' : 'INTERVIEW_SCHEDULED', from_stage: null, to_stage: 'ONSITE',
      actor_user_id: requisition.recruiter_id, event_at: (completed ? ended : started).toISOString(),
      metadata_json: JSON.stringify({ gh_interview_id: `step-${index}`, interview_name: 'Distributed Systems Panel', interviewer_ids: interviewers, scorecards_due: interviewers.length, started_at: started.toISOString(), ended_at: ended.toISOString(), duration_min: completed ? 60 : 120 }),
    });
    if (index < 6) events.push({
      event_id: `audit-scorecard-${index}`, candidate_id: candidates[index].candidate_id, req_id: requisition.req_id,
      event_type: 'FEEDBACK_SUBMITTED', from_stage: null, to_stage: 'ONSITE', actor_user_id: interviewers[0],
      event_at: new Date(ended.getTime() + 3600000).toISOString(),
      metadata_json: JSON.stringify({ gh_interview_id: `step-${index}`, interviewer_id: interviewers[0], overall_recommendation: 'yes', answer_words: 120 }),
    });
  }
  return { requisitions: [requisition], candidates, events, users };
}

(async () => {
  const reports = [];
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      for (const width of [1440, 390]) {
        const audit = await createAuditPage({ browser: browserType, theme, width, height: 844, fixture: interviewerFixture(), preserveDates: true });
        try {
          await audit.page.getByRole('button', { name: 'Interviewers', exact: true }).click();
          const explain = audit.page.getByRole('button', { name: 'Show your work', exact: true });
          await audit.page.waitForFunction(() => {
            const button = Array.from(document.querySelectorAll('button')).find(element => element.textContent === 'Show your work');
            return button && !button.disabled;
          });
          await audit.page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          for (const view of ['Org', 'Coordinator', 'Recruiter', 'Interviewer']) {
            await audit.page.getByRole('group', { name: 'Interviewer view' }).getByRole('button', { name: view, exact: true }).click();
            if (view === 'Interviewer') { await audit.page.getByRole('combobox', { name: 'Interviewer', exact: true }).click(); await audit.page.getByRole('option').first().click(); }
            const label = `interviewers-${browserType}-${theme}-${width}-${view.toLowerCase()}`;
            const geometry = await capture(audit.page, label);
            const violations = await audit.page.evaluate(async () => (await window.axe.run(document, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
            const report = { browserType, theme, width, view, overflow: geometry.scrollWidth > width, violations, errors: [...audit.errors] };
            reports.push(report);
            console.log(JSON.stringify(report));
            fs.writeFileSync(path.join(OUTPUT_DIR, 'interviewer-populated-review.json'), JSON.stringify(reports, null, 2));
          }
          await explain.click();
          const dialog = audit.page.getByRole('dialog', { name: 'Show your work', exact: true });
          await dialog.waitFor();
          await audit.page.waitForTimeout(300);
          const bounds = await dialog.boundingBox();
          assert(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width + 1 && bounds.y + bounds.height <= 845);
          await capture(audit.page, `interviewers-${browserType}-${theme}-${width}-explanation`);
          await audit.page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'detached' });
          assert.deepEqual(audit.errors, []);
        } finally {
          await audit.browser.close();
        }
      }
    }
  }
  assert.equal(reports.some(report => report.overflow || report.violations.length || report.errors.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
