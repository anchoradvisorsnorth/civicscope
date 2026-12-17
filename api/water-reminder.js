// api/water-reminder.js — "the MOR is due on the 10th."
//
// Keith, 2026-08-25: *"the EGLE - MOR (monthly operating report) is due on the 10th of the month for
// the previous month's results. Can we send an email reminder to Michelle on the 7th of the month -
// reminding her to do the report - provide a link to shoot her into the page where she clicks to
// generate the report."*
//
// WHAT IT ACTUALLY GUARDS. Not a task in someone's calendar — a statutory filing date under
// 1976 PA 399. Centreville's own 2026 record shows the shape of the risk: January's report went to
// EGLE with **no submission date on its Cover tab at all**, and July was filed on 2026-08-07,
// three weeks after the month closed. Nothing in the product has ever said "this is due".
//
// ⛔ IT SENDS FOR A MONTH THAT IS NOT YET ON RECORD, AND SAYS NOTHING FOR ONE THAT IS.
// `water_mor_filings` already knows which months were submitted, so a reminder for a month Michelle
// has already filed is noise — and noise is not a neutral cost here. The filed-vs-held comparison in
// this same product had to be rebuilt because its first version reported every idle well as a
// divergence and buried two real findings inside seventy-nine. A monthly nag that is usually wrong
// gets filtered, and then the one that mattered is filtered too.
//
// ⛔ IT IS SAFE TO CALL TWICE, ON PURPOSE, BECAUSE THE SCHEDULE MUST NOT BE A SINGLE POINT OF
// FAILURE. This project's own backlog carries *"Move daily digest cron to VM — Vercel cron is
// unreliable (missed April 9-10 digests)"*. A missed digest is a lost day of numbers; a missed
// reminder is a missed filing date. So this route is idempotent by construction — `water_mor_reminders`
// holds one row per (supply, reported period, kind) under a unique index partial on outcome='sent' —
// and can therefore be wired to Vercel's cron AND the VM's without ever mailing the OIC twice.
// The partial index matters as much as the index: a run that found nobody to send to, or that failed
// at the provider, does NOT occupy the period, so the next caller retries it.
//
// ⛔ "NOBODY TO SEND IT TO" IS NOT A SUCCESS. Recipients come from `app_users` — the people actually
// enrolled for this supply — and if that list is empty the run records `no_recipient`, tells
// CivicScope, and leaves the period open for a retry. A reminder system whose failure mode is
// silence is a reminder system that has already stopped working and nobody has noticed.

export const config = { maxDuration: 30 };

// 1.1.1-morremind (2026-11-17): a dry run writes nothing (the abandoned-claim recovery is reported,
// not performed); one supply's exception is recorded in its own result and the others still run;
// an unset CRON_SECRET refuses every request instead of accepting "Bearer undefined".
// 1.2.0-morremind (2026-11-17, Well Testing new-town build, part C): a month that already has a
// generated workbook that is not withdrawn gets no reminder, exactly as a filed month gets none —
// the report has been made; nagging about it is noise. Dry run still writes nothing; one supply's
// failure is still its own result.
// 1.3.0-morremind (2026-12-17):
//  - review WF-15: `?force=1` no longer pretends to resend. On a period already sent, or claimed by a
//    run still inside its two hours, it answers plainly that the period was already sent (or is being
//    sent) and that force does not resend — in a real run and a dry run alike, writing nothing.
//  - Keith, 2026-12-17: only a report generated AFTER the month ends stops that month's reminder; an
//    early draft no longer silences it. The rule has one home, the SQL function
//    `water_month_report_ready` (migration 108), asked with a GET exactly as api/water-ops.js asks
//    `water_month_closed`. Anything but true or false is that supply's failure: nothing sent,
//    nothing claimed, a non-200 answer. Never guessed in either direction.
//  Everything else on the normal path is unchanged request for request.
export const VER = '1.3.0-morremind';

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const RESEND_KEY = process.env.RESEND_API_KEY || '';
const FROM = 'CivicScope <info@civicscope.io>';
const OPS_MAILBOX = 'info@civicscope.io';   // where a run with no recipient is reported
const SITE = 'https://civicscope.io';

const MN = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

async function sb(pathAndQuery, init = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${pathAndQuery}`, {
    ...init,
    headers: {
      apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`,
      'Content-Type': 'application/json', ...(init.headers || {}),
    },
  });
  const body = await r.text();
  if (!r.ok) {
    // `.status` so a caller can tell a lost race (409 on the unique index) from a real failure.
    const err = new Error(`supabase ${r.status}: ${body.slice(0, 300)}`);
    err.status = r.status;
    throw err;
  }
  return body ? JSON.parse(body) : null;
}

/* The reported period is derived in EASTERN time, not UTC. The cron fires at 12:00 UTC, which is
   08:00 ET — but on the 1st of a month a UTC-derived "previous month" would be right only by luck,
   and the digest in this same project spent five months proving that a report's LABEL is the part
   that goes wrong while its arithmetic stays perfect. So: what month is it, where the plant is. */
function etParts(d = new Date()) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Detroit', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d).reduce((a, p) => (a[p.type] = p.value, a), {});
  return { y: Number(f.year), m: Number(f.month), d: Number(f.day) };
}

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function sendMail({ to, subject, html, text, idempotencyKey }) {
  /* The provider's idempotency key is the PERIOD, not the claim (R2-12): a run that died after the
     provider accepted the message but before `sent` was recorded is reaped and re-claimed two hours
     later, and without this the re-send is a duplicate reminder. With it, Resend answers the same
     message id within its retention window instead of sending again. */
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json',
               ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify({ from: FROM, to, subject, html, text, reply_to: OPS_MAILBOX }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`resend ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j.id || null;
}

function body({ supply, y, m, link, wellDays, dist, bacti }) {
  const period = `${MN[m]} ${y}`;
  /* The counts are in the email on purpose. The single most useful thing this message can say is
     not "it is due" — she knows that — but what the month currently holds, because a month with no
     bacti on file is a report that cannot be signed cleanly, and July 2026 reached EGLE with no
     bacti dates and no residuals at all. Better she learns that on the 7th than on the 10th. */
  const gaps = [];
  if (!wellDays) gaps.push('there are <strong>no well readings on file at all</strong> for this month');
  if (!bacti) gaps.push('there are <strong>no bacti samples on file</strong> — the Bacti &amp; Cl Res tab will go to EGLE empty');
  if (!dist) gaps.push('there are <strong>no distribution samples on file</strong>');

  const html = `<div style="font:16px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;max-width:560px">
  <p style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#64748b;margin:0 0 10px">CivicScope · ${esc(supply.name)}</p>
  <h1 style="font-size:22px;margin:0 0 14px">The ${esc(period)} report is due on the 10th</h1>
  <p style="margin:0 0 16px">Your Monthly Operation Report for <strong>${esc(period)}</strong> goes to EGLE by
     <strong>${MN[m === 12 ? 1 : m + 1]} 10</strong>. Well Testing can fill EGLE's own workbook from the
     readings already recorded — open the month, check what is there, and generate it.</p>
  <p style="margin:0 0 22px">
    <a href="${esc(link)}" style="display:inline-block;background:#0f2942;color:#fff;text-decoration:none;
       border-radius:8px;padding:13px 22px;font-weight:600">Open ${esc(period)} and generate the report →</a>
  </p>
  <p style="margin:0 0 8px;color:#334155"><strong>What ${esc(period)} holds right now:</strong></p>
  <ul style="margin:0 0 18px;padding-left:20px;color:#334155">
    <li>${wellDays} well-day${wellDays === 1 ? '' : 's'} recorded</li>
    <li>${dist} distribution sample${dist === 1 ? '' : 's'}</li>
    <li>${bacti} bacti sample${bacti === 1 ? '' : 's'}</li>
  </ul>
  ${gaps.length ? `<p style="margin:0 0 18px;background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;
     padding:12px 14px;color:#b45309">Worth checking before you sign: ${gaps.join('; ')}.</p>` : ''}
  <p style="margin:0 0 6px;color:#64748b;font-size:14px">The workbook is filled from exactly those records — every
     figure derived once, when the reading was stored, so the report and the screen cannot disagree.
     Add your Cover comments and sign it before sending.</p>
  <p style="margin:18px 0 0;color:#94a3b8;font-size:13px">You are getting this because you are on the access list for
     ${esc(supply.name)}. Reply to this email if it should go to someone else.</p>
</div>`;

  const text = `The ${period} report is due on the 10th.\n\n`
    + `Open ${period} and generate the report:\n${link}\n\n`
    + `What ${period} holds right now: ${wellDays} well-days, ${dist} distribution samples, ${bacti} bacti samples.\n`
    + (gaps.length ? `\nWorth checking before you sign: ${gaps.join('; ').replace(/<[^>]+>/g, '')}.\n` : '');

  return { subject: `${supply.name} — the ${period} MOR is due ${MN[m === 12 ? 1 : m + 1]} 10`, html, text };
}

export default async function handler(req, res) {
  if (req.method === 'GET' && req.query && req.query.ver) return res.status(200).json({ ver: VER });

  /* Same auth as api/digest.js: Vercel's own cron sends this header, and so can the VM. There is
     no unauthenticated surface here at all — the route sends mail. */
  /* ⛔ AN UNSET SECRET IS NOT A SECRET (2026-11-17). With CRON_SECRET missing, the comparison used
     to be against the literal string "Bearer undefined", which anybody can send. No secret, no entry. */
  const cronSecret = process.env.CRON_SECRET || '';
  if (!cronSecret || req.headers['authorization'] !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!SB_URL || !SB_KEY) return res.status(500).json({ error: 'storage not configured' });
  if (!RESEND_KEY) return res.status(500).json({ error: 'RESEND_API_KEY not configured' });

  const q = req.query || {};
  const dry = q.dry === '1' || q.dry === 'true';
  /* ⛔ `?force=1` DOES NOT RESEND (2026-12-17, review WF-15). It was documented as re-sending a
     period already marked sent, and it never could: it skipped the "already sent?" read and went
     straight to the 'pending' claim, which the partial unique index (pending + sent, migration 074)
     refuses for a period that already has a sent row — so the answer was "another run claimed this
     period first" and no mail, while a dry run predicted "would send". An honest resend would need
     its own auditable attempt and its own provider idempotency key; that is not built.
     So force now runs exactly the normal checks and, when the period is already sent or freshly
     claimed, says so in plain words and writes nothing (real and dry). Force therefore does nothing
     a normal run does not do — it only labels the answer. It is kept so an existing caller gets
     that plain answer instead of an unknown-parameter surprise. */
  const force = q.force === '1' || q.force === 'true';
  const FORCE_NOTE = 'force does not resend: this period was already sent, and a second reminder needs its own audited attempt, which is not built';

  try {
    const now = etParts();
    // The reported period: the month that just ended, unless one is named explicitly.
    let y = Number(q.year) || (now.m === 1 ? now.y - 1 : now.y);
    let m = Number(q.month) || (now.m === 1 ? 12 : now.m - 1);
    if (!(y > 2000 && m >= 1 && m <= 12)) return res.status(400).json({ error: 'bad year/month' });

    const supplies = await sb('water_supplies?active=eq.true&select=id,wssn,name,oic_name');
    const out = [];

    for (const supply of supplies || []) {
      const step = { wssn: supply.wssn, year: y, month: m };
      let recovery = null;   // an abandoned claim this run recovered (or, dry, would recover)
      /* ⛔ ONE SUPPLY'S FAILURE IS THAT SUPPLY'S RESULT, NOT THE END OF THE RUN (2026-11-17). An
         exception for one supply used to escape the loop and return 500, so every supply after it
         went unreminded. It is now recorded in that supply's result and the loop moves on; the
         response is non-200 when any supply failed. (The body below is left at its original
         indentation so the change stays reviewable.) */
      try {

      // Already filed? Then there is nothing to remind anyone about.
      const filed = await sb(`water_mor_filings?supply_id=eq.${supply.id}&report_year=eq.${y}` +
        `&report_month=eq.${m}&superseded_at=is.null&select=id,submitted_date&limit=1`);
      if (filed && filed[0]) { out.push({ ...step, skipped: 'already filed', submitted: filed[0].submitted_date }); continue; }

      /* Already made the month's report? (2026-11-17; narrowed by Keith 2026-12-17.) Only a live,
         non-withdrawn workbook generated on or after the 1st of the FOLLOWING month, in the plant's
         time zone, counts: an early draft made while the month was still running does not stop the
         reminder. ⛔ THE RULE IS ASKED, NEVER WORKED OUT HERE: `water_month_report_ready`
         (migration 108) is its one home. An error or any answer other than true/false throws into
         this supply's own failure result below: no mail, no claim, and the run answers non-200. */
      const ready = await sb(`rpc/water_month_report_ready?p_supply=${encodeURIComponent(supply.id)}&p_year=${Number(y)}&p_month=${Number(m)}`);
      if (ready !== true && ready !== false) {
        throw new Error('the report-ready check (water_month_report_ready) did not answer true or false; nothing was sent or claimed for this supply');
      }
      if (ready === true) { out.push({ ...step, skipped: 'report already generated after the month ended' }); continue; }

      {
        const already = await sb(`water_mor_reminders?supply_id=eq.${supply.id}&report_year=eq.${y}` +
          `&report_month=eq.${m}&kind=eq.due-soon&outcome=in.(sent,pending)&select=id,sent_at,outcome&limit=1`);
        if (already && already[0] && already[0].outcome === 'sent') {
          out.push({ ...step, skipped: 'already reminded', sent_at: already[0].sent_at, ...(force ? { force: FORCE_NOTE } : {}) }); continue;
        }
        /* A 'pending' claim is a run that died between claiming and sending (Codex finding 18).
           Younger than two hours it may still be in flight — leave it. Older, it is abandoned:
           mark it failed so the unique index frees the period, and claim it again below. */
        if (already && already[0] && already[0].outcome === 'pending') {
          const ageMs = Date.now() - Date.parse(already[0].sent_at);
          if (ageMs < 2 * 3600 * 1000) {
            out.push({ ...step, skipped: 'another run is sending this period',
              ...(force ? { force: 'force does not resend: another run claimed this period less than two hours ago and may still be sending it' } : {}) });
            continue;
          }
          /* ⛔ A DRY RUN CHANGES NOTHING (Codex finding 9, 2026-11-17). This PATCH ran before the
             `dry` guard, so a preview flipped a pending claim to failed and freed its period. Dry
             mode now reports what it would recover and writes nothing. */
          recovery = { claim_id: already[0].id, claimed_at: already[0].sent_at, action: dry ? 'would mark failed' : 'marked failed' };
          if (!dry) {
            await sb(`water_mor_reminders?id=eq.${already[0].id}&outcome=eq.pending`, {
              method: 'PATCH', headers: { Prefer: 'return=minimal' },
              body: JSON.stringify({ outcome: 'failed', detail: 'abandoned: claimed, delivery uncertain (the run died before recording an outcome); reaped by a later run — the provider idempotency key prevents a duplicate within its window' }),
            });
          }
        }
      }

      // What the month actually holds — the useful half of the message.
      const from = `${y}-${String(m).padStart(2, '0')}-01`;
      const to = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
      const [readings, dist, bacti] = await Promise.all([
        sb(`water_readings?supply_id=eq.${supply.id}&reading_date=gte.${from}&reading_date=lt.${to}&superseded_at=is.null&select=id`),
        sb(`water_dist_samples?supply_id=eq.${supply.id}&sample_date=gte.${from}&sample_date=lt.${to}&superseded_at=is.null&select=id`),
        // live rows only — a corrected sample is one sample, not two (Codex, 2026-09-11)
        // live rows only, and only the kinds EGLE's Bacti tab reports — a well sample is not a routine sample (R2-9)
        sb(`water_bacti_samples?supply_id=eq.${supply.id}&collected_date=gte.${from}&collected_date=lt.${to}&superseded_at=is.null&sample_kind=in.(routine,repeat)&select=id`),
      ]);

      /* Recipients are the people ENROLLED for this supply, not a name in a config file. That is
         the point of app_users: adding Sheila to the reminder is the same act as giving her access,
         so the two can never drift into "she can see it but never hears about it". */
      /* ⛔ THE VILLAGE OFFICE, NOT EVERY ENROLLED ACCOUNT. CivicScope's own admin rows carry this
         supply's wssn so that Keith can reach the records — that is access, not a subscription to
         the village's monthly reminders. Filing the MOR is Michelle's job and Sheila's; a reminder
         addressed to people who cannot act on it trains everybody on the thread to ignore it. */
      const people = await sb(`app_users?water_wssn=eq.${encodeURIComponent(supply.wssn)}&active=eq.true` +
        `&role=in.(oic,staff)&select=email,name,role&order=role`);
      const to_ = (people || []).map((p) => p.email).filter(Boolean);

      // straight into the monthly-report workspace for that month (review v1.9.0, 2026-10-08)
      const link = `${SITE}/water/review?wssn=${encodeURIComponent(supply.wssn)}&view=report&m=${y}-${String(m).padStart(2, '0')}`;
      const msg = body({
        supply, y, m, link,
        wellDays: (readings || []).length, dist: (dist || []).length, bacti: (bacti || []).length,
      });

      if (!to_.length) {
        /* Nobody is enrolled for this supply. That is a broken reminder, and the only way it becomes
           visible is if it says so out loud to somebody who can fix it. */
        if (!dry) {
          await sendMail({
            to: [OPS_MAILBOX],
            subject: `⚠ ${supply.name}: the ${MN[m]} ${y} MOR reminder had nobody to send to`,
            html: `<p>The ${esc(MN[m])} ${y} MOR reminder for <strong>${esc(supply.name)}</strong> (WSSN ${esc(supply.wssn)})
                   could not be sent: no active <code>app_users</code> row carries <code>water_wssn = ${esc(supply.wssn)}</code>.</p>
                   <p>Enrol the operator-in-charge and the reminder will go out on the next run — this period is
                   deliberately left open for a retry.</p>`,
            text: `No active app_users row carries water_wssn = ${supply.wssn}, so the ${MN[m]} ${y} MOR reminder was not sent.`,
          });
          await sb('water_mor_reminders', {
            method: 'POST', headers: { Prefer: 'return=minimal' },
            body: JSON.stringify([{
              supply_id: supply.id, report_year: y, report_month: m, kind: 'due-soon',
              recipients: [], outcome: 'no_recipient', subject: msg.subject,
              detail: 'no active app_users row for this wssn',
            }]),
          });
        }
        out.push({ ...step, outcome: 'no_recipient', ...(recovery ? { recovery } : {}) });
        continue;
      }

      if (dry) { out.push({ ...step, outcome: 'would send', to: to_, subject: msg.subject, link, ...(recovery ? { recovery } : {}) }); continue; }

      /* ⛔ CLAIM THE PERIOD BEFORE SENDING, NOT AFTER.
         This read the reminders table, sent the email, then recorded the row. Two schedulers —
         and there are two, the Vercel cron and the VM — can both complete the read before either
         writes, so both send and Michelle gets the reminder twice; the unique index then rejects
         the loser's INSERT, after its email has already left. An index cannot un-send mail.

         The insert IS the lock: `water_mor_reminders_period_idx` is unique and partial on
         outcome='sent', so exactly one runner can create the 'sent' row for a period. A 409 means
         somebody else owns this period — skip, and say so, rather than treating it as an error.

         ⛔ THE CLAIM IS 'pending', NOT 'sent' (Codex finding 18, migration 074). Claiming as
         'sent' before the provider call closed the double-send and opened a permanent silence: a
         process dying in the gap left a 'sent' row with no mail behind it, and every later run
         skipped the period forever. The partial unique index now covers pending AND sent, so the
         insert is still the lock; 'sent' is written only once the provider has accepted the
         message and given back an id. A pending claim older than two hours is reaped as 'failed'
         by the next run (above), which frees the period for a retry. */
      let claim;
      try {
        [claim] = await sb('water_mor_reminders', {
          method: 'POST', headers: { Prefer: 'return=representation' },
          body: JSON.stringify([{
            supply_id: supply.id, report_year: y, report_month: m, kind: 'due-soon',
            recipients: to_, subject: msg.subject, outcome: 'pending',
          }]),
        });
      } catch (e) {
        if (e.status === 409) {
          out.push({ ...step, skipped: 'another run claimed this period first' });
          continue;
        }
        throw e;
      }

      let providerId = null, outcome = 'sent', detail = null;
      try {
        providerId = await sendMail({ to: to_, subject: msg.subject, html: msg.html, text: msg.text,
          idempotencyKey: `mor-due-soon/${supply.wssn}/${y}-${String(m).padStart(2, '0')}` });
        if (!providerId) { outcome = 'failed'; detail = 'the provider accepted the call but returned no message id'; }
      } catch (e) {
        outcome = 'failed';
        detail = String(e.message || e).slice(0, 400);
      }
      if (claim && claim.id) {
        /* Bookkeeping that FAILS is reported, not swallowed: a pending row that never becomes
           'sent' looks like an abandoned run to the next scheduler and is reaped — which is the
           correct outcome for "we do not know whether it went", and it is visible in `results`. */
        try {
          await sb(`water_mor_reminders?id=eq.${claim.id}`, {
            method: 'PATCH', headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ provider_id: providerId, outcome, detail }),
          });
        } catch (e) {
          detail = `${detail ? detail + ' · ' : ''}bookkeeping failed: ${String(e.message || e).slice(0, 160)}`;
          out.push({ ...step, outcome, bookkeeping: 'failed', to: to_, provider_id: providerId, detail });
          continue;
        }
      }
      out.push({ ...step, outcome, to: to_, provider_id: providerId, ...(detail ? { detail } : {}), ...(recovery ? { recovery } : {}) });
      } catch (e) {
        out.push({ ...step, outcome: 'failed', error: String((e && e.message) || e).slice(0, 400), ...(recovery ? { recovery } : {}) });
      }
    }

    /* A failure inside the loop is reported with a non-2xx so a scheduler's own error handling can
       see it — the run still completed every other supply first. */
    const failed = out.some((o) => o.outcome === 'failed' || o.outcome === 'no_recipient' || o.bookkeeping === 'failed');
    return res.status(failed ? 502 : 200).json({ ver: VER, dry, period: `${y}-${String(m).padStart(2, '0')}`, results: out });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
