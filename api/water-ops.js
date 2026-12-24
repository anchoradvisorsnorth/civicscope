// api/water-ops.js — daily operator records for a community water supply.
//
// WHAT THIS IS
// The operator walks a round: at each well he reads a meter, reads the chlorine and phosphate tank
// levels, and pulls a plant-tap sample. Today that goes on a paper Well and Pump Record and gets
// retyped into EGLE's Monthly Operation Report at month end. This is the endpoint behind the
// tablet that replaces the clipboard.
//
// THE ONE RULE THIS FILE EXISTS TO ENFORCE: THE OPERATOR ENTERS READINGS, NEVER CALCULATIONS.
// Reading Centreville's July 2026 paperwork by hand is what settled that. Every handwritten dose
// in the CL ppm / PH ppm columns was 3-5% off the EGLE workbook's own formula — on essentially
// every row of all three wells, for the whole month. Nobody was careless; the operator reads a
// dose chart and the state's spreadsheet divides. But it means the plant's daily log and the
// report the village files have never agreed, and there was no way to notice. Derive the number
// once, here, and the two are the same number by construction.
//
// `derive()` is a pure function and is exported for exactly that reason: the July backfill and
// `scripts/verify-water-derivation.mjs` run the same code the tablet runs, against the paper, so
// "the engine reproduces the sheet" is a test and not a claim. (Same pattern as `__matcher` in
// api/ryc-invoices.js — the piece with real logic and no I/O is the piece worth testing
// exhaustively.)
//
// THE ARITHMETIC (EGLE Class D template, verbatim)
//   million_gallons = gallons_pumped / 1e6
//   million_lbs     = million_gallons * 8.34
//   solution_lbs    = (previous refill_to ?? previous tank_level) - tank_level
//   avail_lbs       = solution_lbs * feed.avail_fraction
//   dose_mg_l       = avail_lbs / million_lbs
//   ortho_mg_l      = dose_mg_l * feed.ortho_factor
//
// WHAT THE PAPER COULD NOT SAY, AND THE TABLET MUST
//   * A REFILL. Well 3's chlorine went 25 -> 303 on 7/15, Well 4's 12 -> 315 on 7/20. On paper the
//     operator circles the new number. Subtract naively and the next day reads -278 lbs, so a
//     rising tank is refused unless the previous visit recorded what it was filled TO.
//   * A WELL THAT DID NOT RUN. Well 1's meter was unchanged 7/6 -> 7/7. Zero is a real reading;
//     no row at all means nobody visited. Those are different facts and stay different facts.
//   * FREE > TOTAL. Well 1's tap on 7/9 reads free 0.77 / total 0.69, which is impossible. Caught
//     here at the sink, while the sample is still in the operator's hand.
//
// SECURITY POSTURE, STATED HONESTLY. This repo is PUBLIC, so no credential appears here: the
// value behind WATER_OPS_CODE lives in Vercel env and per-operator PINs live in Supabase and are
// returned by no action.
//
// ⛔ BUT THERE IS NO PLANT ACCESS CODE (Keith, 2026-08-21, asked directly whether Michelle holds
// one: *"there is no plant access code"*). WATER_OPS_CODE is an environment variable, not
// something any person at the village has ever been given. That makes it a credential only a
// script can present, which is fine for administration and useless as a gate on the people who
// operate the plant. Everything an operator does — entering a round, recording that a report was
// filed — is therefore OPEN, and says so, rather than sitting behind a lock with no key.
// This is the same judgement already made about the field PIN, which was enforced for exactly one
// of four operators while implying every entry was authenticated. A gate that stops nobody but
// the legitimate user is worse than no gate, because it reads as security.
// Google sign-in is what actually closes this, for the crew's tablet and the OIC page at once.
//
// ⛔ REPORTS NEED A SIGN-IN (owner's decision, 2026-12-24: "Dont mess with the well stuff - reports
// should need a sign-in"; 1.17.0). The four report reads — `month`, `filings`, `filing_workbook`
// and `generation_workbook` — are NO LONGER OPEN. Each needs either a signed-in CivicScope person
// enrolled for THIS water system (or a CivicScope admin), or the ops code a server or script
// presents. A caller with neither gets 401 and no data; a signed-in person of another town gets 403.
// The crew tablet's actions — `profile`, `preview`, `check_pin`, `submit_reading`, `submit_bacti`,
// `submit_dist` — are untouched and stay exactly as open as they were.

export const config = { maxDuration: 30 };

import crypto from 'node:crypto';

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const OPS_CODE = process.env.WATER_OPS_CODE || '';

// Private bucket holding the exact .xls workbooks that were submitted to EGLE. Never public: it is
// reached only through short-lived signed URLs minted per request, same posture as
// `ryc-invoice-scans`.
const MOR_BUCKET = 'water-mor-filings';

export const VER = '1.17.0-waterops';
/* 1.17.0 (2026-12-24, owner's decision "reports should need a sign-in"): `month`, `filings`,
   `filing_workbook` and `generation_workbook` leave the open read set. They answer only a signed-in
   person enrolled for the supply (`app_users.water_wssn` is this WSSN, or `role = 'admin'` for
   CivicScope — the same town test api/water-town.js applies, without its town-admin mark, which is
   about changing settings, not reading), found through lib/office-user.js as api/water-town.js does;
   or the ops code. Signed out → 401 `{error, needsSignIn:true}`; signed in for another town → 403
   `{error, notEnrolled:true}`; neither carries data. New action `report_access` asks the same
   question and returns nothing else — api/build-mor.py uses it to gate `generate` and `extract`
   for a browser. `record_filing`'s server-to-server `extract` call now sends the ops code and the
   caller's session cookie. The six crew-tablet actions run the same code as 1.16.1. */
/* 1.16.1 (2026-12-17, the full Well Testing review of that date, fixes batch 1): a new bacti sample
   whose lab is null or blank gets the supply's lab, as an omitted one always did (WF-12; a
   correction's explicit clear still clears). submit_dist / submit_bacti refuse 422 an operator_id
   that is malformed or not on THIS supply's roster (WF-11; an inactive operator is still accepted, a
   lookup failure is a server error so the tablet keeps the record, PIN-on towns check in the same
   order as before). A well-day correction that sends no operator_id and the SAME initials keeps the
   stored operator_id (WF-10a). A sample site name shared by two plan sites is narrowed by the
   sample's kind (WF-13; a single hit behaves as before). The script filing path checks the Cover's
   WSSN, month and year like an upload, after the unchanged check and before anything is stored
   (WF-05). A comparison against a GENERATED workbook also compares the plant tap free, total and
   PO4 residuals, and says which fields it compared (WF-03, part).
   Same release (owner's decision 2026-12-17, migration 108): only a report generated AFTER the month
   ends counts toward the reminder and the closing date. The rule lives in SQL
   (`water_month_report_ready`, called by `water_month_closed` and `water_withdraw_generation`);
   `month.closed` gains `report_ready` (true | false | null = could not be read), asked from it and
   never worked out here, and the withdraw refusal says "the only workbook made after the month
   ended". Against the pre-108 database the new read answers 404 and `report_ready` is null. */
/* 1.16.0 (2026-11-17, Well Testing new-town build, parts B and C): a month now CLOSES by itself —
   the one rule is the SQL function `water_month_closed` (migration 101), asked through
   `monthClosedState()`; every "is this month filed, so demand a sign-in" decision here asks it, and
   fails closed. `month` gains `closed {...}`, `filings` gains `closed_months`, and
   `withdraw_generation` refuses the last workbook of a month closed by generation. PIN at the well
   is a per-supply setting (`water_supplies.require_pin`, default off): `pinCheck()` guards the three
   submits, new `check_pin` (open) and `set_operator_pin` (owner) actions, PINs stored hashed via
   lib/pin.js, and no response ever carries a PIN, a hash or the failure counter. */
/* 1.15.0 (2026-11-17, the two Well Testing reviews of that date): request dates and ids are
   validated at the boundary before any query (isIsoDate / isUuid — preview's reading_date,
   profile's date, submit_reading's operator_id were interpolated raw); a write dated after the
   plant's own today is refused 422; recomputing a later visit carries its stored observations
   instead of nulling ones the well no longer records; `month` (and its diff) keeps a well or feed
   retired mid-month, flagged active:false; the feed list is scoped to this supply; a filing
   recorded from a generated workbook must pass the same Cover identity checks as an upload. */

/* ── BOUNDARY VALIDATION (2026-11-17, review A1). Every value from the request that reaches a
   PostgREST query string or a storage path passes one of these, is encodeURIComponent-ed as free
   text, or is a value already read back from the database. A malformed one is refused with a 4xx
   BEFORE any query is issued — never interpolated, never a 500. */
const isIsoDate = (v) => {
  const s = String(v == null ? '' : v);
  const x = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!x) return false;
  const d = new Date(Date.UTC(Number(x[1]), Number(x[2]) - 1, Number(x[3])));
  return d.getUTCFullYear() === Number(x[1]) && d.getUTCMonth() === Number(x[2]) - 1 && d.getUTCDate() === Number(x[3]);
};
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v == null ? '' : v));
/* The operations code, compared in constant time. Not a string, or empty, never matches. */
function sameCode(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !given || !expected) return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
/* A report period: integer year and month. `Number()` alone let 2026.5 or 1e21 through into a
   query string as a value PostgREST then failed on with a 500. */
const periodOf = (body) => {
  const y = Number(body.year), m = Number(body.month);
  return Number.isInteger(y) && Number.isInteger(m) && y > 2000 && y < 2200 && m >= 1 && m <= 12 ? { y, m } : null;
};

/* The plant's own today (review A2). A reading dated tomorrow is not a reading; worse, as the
   newest row it becomes every later visit's baseline. The plant's clock decides, not the server's
   UTC and not the caller's: same rule the tablet uses to date the round. */
const DEFAULT_TZ = 'America/Detroit';
const plantToday = (tz) => {
  const fmt = (zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  try { return fmt(tz || DEFAULT_TZ); } catch { return fmt(DEFAULT_TZ); }
};
const futureErr = (supply, date, field) => (date > plantToday(supply && supply.timezone)
  ? { field, msg: 'That date is in the future for this plant.' } : null);

/* ── Sample inputs (Codex 2026-10-08 review, findings 2, 3, 5, 7). Office entry of samples made
   these paths reachable by a person at a keyboard, and they trusted what arrived: a residual typed
   as letters became a blank, free above total went to the State, a negative was stored, a date
   outside the month being worked on landed in another month, and a stale "Add" form could replace
   a row someone else had just entered. Each check below refuses rather than repairs. */
const SAMPLE_NUM = (v, field) => {
  if (v === undefined) return { v: undefined };
  if (v === null || v === '') return { v: null };
  /* 2026-11-17 (review follow-up): the same plain-decimal rule derive() applies to a well reading.
     `Number()` alone read "0x10" as 16, "1e3" as 1000 and a lone space as 0 — text nobody meant as
     that number. A string must be digits with at most one point (optional leading minus, refused
     as negative below); whitespace-only is blank; anything else is refused, never repaired. */
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string') {
    const t = v.trim();
    if (t === '') return { v: null };
    n = /^-?(?:\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
  } else n = NaN;
  if (!Number.isFinite(n)) return { err: { field, msg: `${field} must be a number (got "${String(v).slice(0, 20)}").` } };
  if (n < 0) return { err: { field, msg: `${field} cannot be negative (got ${n}).` } };
  return { v: n };
};
/* The page names the month it was working in; a date outside it is a typing error, not an
   instruction to write into another month (finding 2). Scripts that send no period are unchanged. */
const periodErr = (body, date) => {
  const want = String(body.expected_period || '').trim();
  if (!want) return null;
  if (!/^\d{4}-\d{2}$/.test(want)) return { field: 'expected_period', msg: 'expected_period must be YYYY-MM.' };
  return date.slice(0, 7) === want ? null
    : { field: 'date', msg: `That date (${date}) is not in ${want}, the month you are working on. Nothing was saved.` };
};
/* Empty means absent: '' and undefined are stored as null; 0 and false are values (R2-4 — the
   round-1 `x || null` turned a deliberate null into a default, and would have turned 0 into null). */
const nz = (v) => (v === undefined || v === '' ? null : v);
/* A plan site is a plan site however it arrives (Codex round 2, R2-2): by id, or by its name in any
   case or spacing. An id that is not this supply's is refused rather than quietly downgraded to free
   text; a name matching two plan sites is ambiguous and must be picked; a name the plan does not
   hold is an unplanned site and is taken as entered. Inactive sites still resolve by id, so a sample
   queued on a tablet before a site was retired is not orphaned. */
// "Well 1" and "Well #1" are the same site (Keith, 2026-10-08 — Michelle typed the first, the plan holds the second)
const normSite = (t) => String(t == null ? '' : t).replace(/#/g, ' ').trim().replace(/\s+/g, ' ').toLowerCase();
/* `want` (2026-12-17, WF-13) is the plan kind this sample belongs to — 'distribution', 'bacti_routine'
   or 'bacti_other'. It is used ONLY when a typed name matches more than one plan site: setup allows
   "Hall" as both a distribution and a routine bacti site, and a correction from the office (or a
   queued tablet record) that names "Hall" was refused as ambiguous. A name with ONE hit is resolved
   exactly as before, whatever its kind, so the kind checks that follow still refuse a cross-kind
   site (write-path test 18). */
async function resolveSite(p, body, want = null) {
  if (body.site_id) {
    let s = (p.sites || []).find((x) => x.id === body.site_id) || null;
    if (!s) {
      const r = await sb(`water_sites?id=eq.${encodeURIComponent(body.site_id)}&supply_id=eq.${p.supply.id}&select=*`);
      s = (r && r[0]) || null;
    }
    if (!s) return { err: { field: 'site_id', msg: "That site is not on this supply's sampling plan." } };
    return { site: s };
  }
  const n = normSite(body.site_name);
  if (!n) return { err: { field: 'site_name', msg: 'A sample needs the site it was taken at.' } };
  const hits = (p.sites || []).filter((x) => normSite(x.name) === n);
  if (hits.length > 1 && want) {
    const mine = hits.filter((x) => x.kind === want);
    if (mine.length === 1) return { site: mine[0] };
  }
  if (hits.length > 1) return { err: { field: 'site_name', msg: `"${body.site_name}" matches more than one site on the sampling plan — pick it from the list.` } };
  return { site: hits[0] || null };
}
/* A form opened to ADD a row says so; if the row exists by the time it saves, someone else entered
   it first and this save must not silently replace theirs (finding 5). */
const EXISTS_NOW = { error: 'exists_now', saved: false,
  msg: 'Someone else entered this after you opened the form. Nothing was saved — reload, look at what they entered, and correct it if it is wrong.' };

// A date written into a sentence a PERSON reads is month/day/year (Keith, 2026-10-07). Fields in the
// JSON stay ISO — only the `msg` text goes through this.
const usDate = (iso) => { const x = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return x ? `${Number(x[2])}/${Number(x[3])}/${x[1]}` : String(iso || ''); };

/* Where the Python generator lives, for the one server-to-server call this file makes to it: reading
   an uploaded workbook's cells at filing time (Codex finding 8). Same variable the Python side uses
   to find THIS route, so the two ends agree on an origin by construction. */
const MOR_ORIGIN = (process.env.MOR_DATA_ORIGIN || 'https://app.civicscope.io').replace(/\/$/, '');

/* An uploaded workbook, decoded strictly. `Buffer.from(s, 'base64')` accepts anything and returns
   whatever it can make of it; a compliance record deserves a real check (Codex, 2026-09-11):
   base64 alphabet only, sane size, and the OLE2 magic every .xls starts with. */
const WORKBOOK_MAX_BYTES = 3 * 1024 * 1024;
function decodeWorkbook(b64) {
  const s = String(b64 || '').replace(/\s+/g, '');
  if (!s) return { err: 'workbook_b64 required — the filing IS the file' };
  if (!/^[A-Za-z0-9+/]+=*$/.test(s) || s.length % 4 !== 0) return { err: 'workbook_b64 is not valid base64' };
  const bytes = Buffer.from(s, 'base64');
  if (!bytes.length) return { err: 'workbook_b64 decoded to nothing' };
  if (bytes.length > WORKBOOK_MAX_BYTES) return { err: `that file is ${bytes.length.toLocaleString()} bytes; an EGLE MOR is a few hundred KB` };
  if (!(bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)) {
    return { err: 'that file is not an Excel 97-2003 (.xls) workbook' };
  }
  return { bytes };
}

import { derive, normalOf, outOfFamily, DOSE_OUT_OF_FAMILY, LBS_PER_MILLION_GALLONS } from '../civicscope-water/derive.js';
/* Re-exported so a gate importing "what the server uses" gets the server's own copy, not a second
   import of derive.js that could drift from it. */
export { derive, normalOf, outOfFamily, DOSE_OUT_OF_FAMILY };

/* Google sign-in, shared with api/auth-google.js through the ONE copy of the session rule. Reading
   the cookie here rather than re-implementing it is the same discipline derive.js enforces on the
   arithmetic: two copies of "is this browser signed in" drift, and the one that drifts is the one
   nobody is watching. */
import { sessionOf } from '../lib/session.js';
/* Who may READ reports (2026-12-24): the same "which enrolled office person is behind this request"
   api/water-town.js uses. It reads a malformed cookie as signed out instead of throwing. */
import { officeUserOf } from '../lib/office-user.js';
// PIN hashing and checking — the one copy (2026-11-17, part B)
import { hashPin, verifyPin, isPinFormat } from '../lib/pin.js';

// ---------------------------------------------------------------------------------------------
// Supabase
// ---------------------------------------------------------------------------------------------
async function sb(pathAndQuery, init = {}) {
  /* 2026-09-14: Supabase's API gateway answered this project's requests from Vercel's region with 502/504
     intermittently; Michelle's review page showed "Could not load — error 504" on a plain month read while
     the same read from a PC answered in 0.2 s. READS (GET/HEAD) are retried three times with a short backoff.
     WRITES ARE NEVER RETRIED HERE: a gateway timeout can arrive after the row has landed, and a blind retry
     of a visit's record would be a duplicate — the write path's own rule ("a failed write is never reported
     as saved") stays the guarantee, and the operator re-submits. A 4xx is an answer and is not retried. */
  const method = String((init && init.method) || 'GET').toUpperCase();
  const attempts = (method === 'GET' || method === 'HEAD') ? [0, 300, 900, 1800] : [0];
  let r = null, body = '', lastErr = null;
  for (const wait of attempts) {
    if (wait) await new Promise((ok) => setTimeout(ok, wait));
    try {
      r = await fetch(`${SB_URL}/rest/v1/${pathAndQuery}`, {
        ...init,
        headers: {
          apikey: SB_KEY,
          Authorization: `Bearer ${SB_KEY}`,
          'Content-Type': 'application/json',
          ...(init.headers || {}),
        },
      });
    } catch (e) { lastErr = e; r = null; continue; }
    body = await r.text();
    if (r.ok || r.status < 500) break;
    lastErr = new Error(`supabase ${r.status}: ${body.slice(0, 300)}`);
  }
  if (!r) throw lastErr || new Error('supabase unreachable');
  if (!r.ok) throw new Error(`supabase ${r.status}: ${body.slice(0, 300)}`);
  return body ? JSON.parse(body) : null;
}

async function loadProfile(wssn) {
  const supplies = await sb(`water_supplies?wssn=eq.${encodeURIComponent(wssn)}&select=*`);
  const supply = supplies && supplies[0];
  if (!supply) return null;
  const eps = await sb(`water_entry_points?supply_id=eq.${supply.id}&active=eq.true&select=*&order=sort_order`);
  // scoped to THIS supply's wells (2026-11-17): unfiltered, it loaded every supply's feeds
  const feeds = eps.length
    ? await sb(`water_feeds?entry_point_id=in.(${eps.map((e) => e.id).join(',')})&active=eq.true&select=*&order=sort_order`)
    : [];
  const sites = await sb(`water_sites?supply_id=eq.${supply.id}&active=eq.true&select=*&order=sort_order`);
  const ops = await sb(`water_operators?supply_id=eq.${supply.id}&active=eq.true&select=id,name,initials,is_oic&order=name`);
  const epIds = new Set(eps.map((e) => e.id));
  for (const ep of eps) ep.feeds = feeds.filter((f) => f.entry_point_id === ep.id);
  return { supply, entryPoints: eps, sites, operators: ops, _epIds: epIds };
}

/* ⛔ A MONTH'S DEFINITIONS ARE WHAT ITS READINGS REFER TO, NOT TODAY'S ACTIVE LIST (Codex
   2026-11-17, finding 4). loadProfile is active-only, and must stay so for new entries — nobody
   should be able to start a round on a retired well. But a well or feed switched off mid-month
   still has that month's readings, and `month` returned the readings while the definitions they
   point at had vanished. So the month gets the active profile PLUS every entry point and feed its
   readings reference, each extra carrying `active:false`, appended after the active ones with the
   same fields. Callers (the review page, build-mor, diffFiling) rely on that exact shape. */
async function monthDefinitions(p, readings, feedReadings) {
  const eps = p.entryPoints.map((e) => ({ ...e, feeds: [...(e.feeds || [])] }));
  const haveEp = new Set(eps.map((e) => e.id));
  const extraEp = new Set();
  const missingEp = [...new Set((readings || []).map((r) => r.entry_point_id))].filter((id) => id && !haveEp.has(id));
  if (missingEp.length) {
    // ids here come from this supply's own reading rows, never from the request
    const rows = await sb(`water_entry_points?id=in.(${missingEp.join(',')})&supply_id=eq.${p.supply.id}&select=*&order=sort_order`);
    const want = new Set(missingEp);
    for (const e of rows || []) {
      if (!want.has(e.id) || haveEp.has(e.id)) continue;
      eps.push({ ...e, active: false, feeds: [] });
      haveEp.add(e.id); extraEp.add(e.id);
    }
  }
  const haveFeed = new Set(eps.flatMap((e) => e.feeds.map((f) => f.id)));
  const missingFeed = [...new Set((feedReadings || []).map((f) => f.feed_id))].filter((id) => id && !haveFeed.has(id));
  if (missingFeed.length) {
    const rows = await sb(`water_feeds?id=in.(${missingFeed.join(',')})&select=*&order=sort_order`);
    const want = new Set(missingFeed);
    for (const f of rows || []) {
      if (!want.has(f.id) || haveFeed.has(f.id)) continue;
      const ep = eps.find((e) => e.id === f.entry_point_id);
      if (!ep) continue;                       // not one of this supply's wells: not this month's definition
      /* On an active well, a feed missing from the active profile is a retired feed. On a retired
         well, each feed keeps its own stored flag — the WELL is what carries active:false there. */
      ep.feeds.push({ ...f, active: extraEp.has(ep.id) ? f.active !== false : false });
      haveFeed.add(f.id);
    }
  }
  return eps;
}

// the last live reading for an entry point strictly before `date` — the baseline every derived
// number hangs off. Ordered by date DESC so a backfill inserted out of order still resolves.
/* ⛔ THE CHEMICAL BASELINE IS THE LAST KNOWN LEVEL, NOT THE LAST VISIT'S CELL (Codex finding 4).
   An idle day may legitimately leave the tank level blank. The visit after it used to read its
   baseline from that blank, get null, and store a pumping day with no chemical usage — silently,
   with ok:true. Measured live: Well 3 on 2026-04-13 (32,000 gal, chlorine usage null, the day
   before it idle with no level). So the baseline now walks BACK past visits that recorded no level
   for a feed, to the most recent one that did — or that recorded a refill, which is a level. The
   meter baseline stays the immediately previous visit's: gallons are an interval between visits,
   chemical usage is an interval between KNOWN levels. `baseline_from` says which visit each feed's
   level came from, so a note can say so. */
/* 60 visits: a well idle for a whole month with the tank left blank every day (April 2026 ran Well 3
   alone) still resolves. Beyond that the feed is reported UNKNOWN, never omitted — an omitted feed
   read as "no previous visit" to derive() and skipped the refusal it exists for (R2-2). */
const BASELINE_LOOKBACK = 60;
async function previousReading(ep, date) {
  const rows = await sb(
    `water_readings?entry_point_id=eq.${ep.id}&reading_date=lt.${date}&superseded_at=is.null` +
      `&select=id,reading_date,meter_reading&order=reading_date.desc&limit=${BASELINE_LOOKBACK}`
  );
  const prev = rows && rows[0];
  if (!prev) return null;
  const ids = rows.map((r) => r.id).join(',');
  const fr = await sb(`water_feed_readings?reading_id=in.(${ids})&select=reading_id,feed_id,tank_level,refill_to`);
  const byReading = {};
  for (const f of fr || []) (byReading[f.reading_id] ||= []).push(f);
  const feeds = {};
  const sources = new Set([prev.id]);          // every row a baseline was read from (R2-1 depends_on)
  for (const feed of ep.feeds || []) {
    feeds[feed.id] = { tank_level: null, refill_to: null, unknown: true, baseline_from: null };
    for (const r of rows) {                     // newest first
      const f = (byReading[r.id] || []).find((x) => x.feed_id === feed.id);
      if (!f || (f.refill_to == null && f.tank_level == null)) continue;
      feeds[feed.id] = { tank_level: f.tank_level, refill_to: f.refill_to,
                         baseline_from: r.id === prev.id ? null : r.reading_date };
      sources.add(r.id);
      break;
    }
  }
  return { id: prev.id, reading_date: prev.reading_date, meter_reading: prev.meter_reading, feeds,
           sources: [...sources] };
}

/* THIS PLANT'S OWN NORMALS — the only thing that can answer "is this like every other day".
   Computed ONCE, server-side, and handed to every derive() call including the tablet's, because
   the well house and the office must not answer that question with two different numbers.

   Three deliberate choices, each of which was wrong the obvious way round:
   - MEDIAN, NOT MEAN. The outlier this exists to catch is precisely what drags a mean toward
     itself and raises the threshold meant to trip on it.
   - DAYS THE WELL DID NOT RUN ARE EXCLUDED. A recorded 0 is a real fact, but a well idle half the
     month would halve its own "normal" and turn ordinary days into warnings. Not hypothetical
     here: April 2026 ran only Well 3 while the tower was down for repair.
   - TOO LITTLE HISTORY RETURNS NULL, NEVER A GUESS. A threshold computed from three days is
     noise, and a false warning at a well house is how an operator learns to ignore warnings. */
const NORMALS_WINDOW_DAYS = 120;
async function plantNormals(ep, beforeDate) {
  const since = new Date(`${beforeDate}T00:00:00Z`);
  since.setUTCDate(since.getUTCDate() - NORMALS_WINDOW_DAYS);
  const from = since.toISOString().slice(0, 10);
  try {
    const rows = await sb(
      `water_readings?entry_point_id=eq.${ep.id}&reading_date=lt.${beforeDate}&reading_date=gte.${from}` +
        `&superseded_at=is.null&select=id,gallons_pumped&order=reading_date.desc&limit=200`
    );
    const live = rows || [];
    const typicalGallons = normalOf(live.map((r) => r.gallons_pumped));
    const typicalDose = {};
    if (live.length) {
      const ids = live.map((r) => r.id).join(',');
      const fr = await sb(`water_feed_readings?reading_id=in.(${ids})&select=feed_id,dose_mg_l`);
      const byFeed = {};
      for (const f of fr || []) (byFeed[f.feed_id] ||= []).push(f.dose_mg_l);
      for (const [fid, series] of Object.entries(byFeed)) {
        const m = normalOf(series);
        if (m !== null) typicalDose[fid] = m;
      }
    }
    return { typicalGallons, typicalDose };
  } catch {
    // A normals lookup that fails must never block a reading. No normals = those flags do not
    // fire, which is the behaviour every reading before 2026-09-02 already had.
    return { typicalGallons: null, typicalDose: {} };
  }
}

// every derive() in this file builds its context here, so a check can never be live on one route
// and dead on another — which is exactly how typicalGallons stayed unreachable for a month.
const contextFor = (supply, normals) => ({
  minFreeCl: supply.min_free_cl,
  typicalGallons: normals ? normals.typicalGallons : null,
  typicalDose: normals ? normals.typicalDose : {},
});

/* ⛔ THE DAY AFTER A CORRECTION IS ALSO WRONG, AND NOTHING USED TO RE-DERIVE IT.
   Every derived number hangs off the previous live reading: gallons are this meter minus the
   last one, chemical usage is this tank level against the last baseline. So editing or inserting
   a HISTORICAL day silently invalidates the day that follows it, which keeps the interval it
   computed against the row that is no longer there.

   Worked example, and it is not an edge case: day 1 meter 100, day 2 150, day 3 200 — days 2 and
   3 each store 50. Correct day 2 to 120 and day 2 becomes 20, but day 3 still says 50 instead of
   80. The month totals 70 against a true 100, and `build-mor.py` copies those stored values
   straight into the filing.

   This is Michelle's ORDINARY workflow, not a corner: Keith, 2026-08-26 — *"if a reading is
   missing, she will add it before running the report"*, and lab results for bacteria come back a
   day later and get entered then. Inserting into the middle of a month is the normal case.

   So a write re-derives every later visit it changed, from the same shared derive(), in place,
   keeping each row's own id — a recomputation of stored arithmetic, not a correction, so it
   supersedes nothing and needs no reason.

   ⛔ NOT "ONE DAY FORWARD" ANY MORE (R2-1, Critical, 2026-09-11). Since the baseline walk-back a
   visit's chemical interval measures from the last KNOWN level, which can be several visits back
   when the tank was left blank on idle days. So correcting day 1 with day 2 idle-and-blank changes
   day 3 — and recomputing only day 2 left day 3 stale. The plan now walks forward through every
   later visit until each feed has met a known level again (the meter dependency is always closed
   by the very next visit). The transactional function is told the exact chain it must find.
*/
async function planSuccessorChain(supply, ep, afterDate, newRow, newFeeds, prevBefore) {
  const CHAIN_MAX = 40;
  // one more than the cap, so "the data ends here" and "there is more we did not read" are distinguishable
  const fetched = await sb(
    `water_readings?entry_point_id=eq.${ep.id}&reading_date=gt.${afterDate}&superseded_at=is.null`
      + `&select=*&order=reading_date.asc&limit=${CHAIN_MAX + 1}`
  );
  if (!fetched || !fetched.length) return { ok: true, plans: [] };
  const truncated = fetched.length > CHAIN_MAX;
  const chain = fetched.slice(0, CHAIN_MAX);
  const fr = await sb(`water_feed_readings?reading_id=in.(${chain.map((r) => r.id).join(',')})&select=*`);
  const feedsOf = {};
  for (const f of fr || []) (feedsOf[f.reading_id] ||= []).push(f);

  /* The baseline the first successor measures from is the row about to be written — for each
     feed, the new row's own level if it recorded one, else whatever the walk-back found BEFORE
     the new date (the superseded row, if any, is already excluded by date). `pending` is the set
     of feeds whose baseline still originates at or before the new row; the chain is done once
     every feed has been re-anchored by a later visit. */
  const known = (f) => f && (f.refill_to != null || f.tank_level != null);
  const virt = { meter_reading: newRow.meter_reading, feeds: {} };
  const pending = new Set();
  for (const feed of ep.feeds || []) {
    const nf = (newFeeds || []).find((x) => x.feed_id === feed.id);
    const older = (prevBefore && prevBefore.feeds && prevBefore.feeds[feed.id]) || null;
    virt.feeds[feed.id] = known(nf)
      ? { tank_level: nf.tank_level, refill_to: nf.refill_to }
      : (older ? { tank_level: older.tank_level, refill_to: older.refill_to, unknown: older.unknown } : { tank_level: null, refill_to: null, unknown: true });
    /* Only a TANK-TRACKED feed has a baseline to re-anchor. A direct-usage feed (`tank_tracked:
       false`) records its pounds per visit and depends on nothing earlier — it must never keep the
       chain open, nor be asked for a tank level it does not have (R3-4). */
    if (feed.tank_tracked !== false) pending.add(feed.id);
  }

  const plans = [];
  for (const full of chain) {
    const plan = await planOne(supply, ep, afterDate, full, feedsOf[full.id] || [], virt);
    if (plan.ok === false) return { ok: false, blocked: plan };
    plans.push(plan);
    // advance the virtual baseline: the meter always; each feed only where this visit knew a level
    virt.meter_reading = full.meter_reading;
    for (const f of feedsOf[full.id] || []) {
      if (known(f)) { virt.feeds[f.feed_id] = { tank_level: f.tank_level, refill_to: f.refill_to }; pending.delete(f.feed_id); }
    }
    if (!pending.size) break;
  }
  /* Pending feeds at the END of the data are fine — there is nothing later to recompute, and the
     write version (076) rejects any tail appended while this was planned. Pending feeds at the
     CAP are not: visits beyond it were not read and would be left stale. */
  if (pending.size && truncated) {
    return { ok: false, blocked: { date: chain[chain.length - 1].reading_date, ok: false,
      errors: [{ msg: `more than ${CHAIN_MAX} later visits depend on this one's tank levels and could not all be recomputed in one write` }] } };
  }
  return { ok: true, plans };
}

/* One later visit, recomputed against a virtual predecessor. */
async function planOne(supply, ep, afterDate, full, feedRows, virtPrev) {
  const next = { id: full.id, reading_date: full.reading_date };

  /* ⛔ THIS FUNCTION HAD NEVER RE-DERIVED A SINGLE DAY (found 2026-09-02). Written to stop a
     corrected day leaving a stale interval behind it, it carried three defects that between them
     made it either inert or destructive — in the one path that exists to protect a record behind a
     report signed under 1976 PA 399.

     1. `feeds` was built as an ARRAY. derive() indexes it by feed id (`input.feeds[f.id]`), which
        on an array is undefined — so every feed looked like a missing tank level, derive() raised
        "tank level is required", `out.ok` was false and it returned before writing anything. On an
        ordinary day it therefore did nothing at all, silently.
     2. The residuals were read as `free_cl` / `total_cl` / `ortho`. Those columns do not exist —
        water_readings stores `tap_free` / `tap_total` / `tap_ortho` — and pressure and temp were
        not carried at all. So on the one day defect 1 did NOT block (a zero-flow successor, where
        the tank level is legitimately absent) the PATCH wrote `{...out.reading}` with every one of
        those fields null and ERASED the operator's plant-tap sample, pressure and temperature.
     3. The feed PATCH wrote `dose_mgl: fd.dose_mgl` — wrong on both sides. derive() returns
        `dose_mg_l` so the value was undefined, and `dose_mgl` is not a column, so the write would
        have been rejected anyway. A successor's solution_lbs could move while its dose stayed as
        computed against a baseline that no longer exists — and build-mor.py copies stored values
        straight into the filing.

     ⛔ IT NO LONGER WRITES ANYTHING (migration 064, 2026-09-02). It PLANS the successor and hands
     the result to `water_submit_reading()`, which commits this day and the recomputed one in a
     single transaction. That is what closes Codex finding 1: there is no longer a boundary between
     the two writes for a process to die in.

     ⚠ The baseline it derives against is the row that is ABOUT TO BE INSERTED, not one read back
     from the database — which is the whole reason this can be planned before the write. `prev` is
     assembled from the caller's own derived values; a well's next day depends on this one only
     through its meter reading and its tank levels, all of which are already known here. */
  const input = {
    meter_reading: full.meter_reading,
    tap_free: full.tap_free, tap_total: full.tap_total,
    tap_ortho: full.tap_ortho, tap_fluoride: full.tap_fluoride,
    pressure_psi: full.pressure_psi, temp_f: full.temp_f,
    feeds: Object.fromEntries(
      // `solution_lbs` rides along for a direct-usage feed, which derive() reads instead of a tank drop (R3-4)
      (feedRows || []).map((x) => [x.feed_id, { tank_level: x.tank_level, refill_to: x.refill_to, solution_lbs: x.solution_lbs }])
    ),
  };
  const prev = { meter_reading: virtPrev.meter_reading, feeds: { ...virtPrev.feeds } };
  const normals = await plantNormals(ep, next.reading_date);
  const out = derive({ entryPoint: ep, feeds: ep.feeds, prev, input,
    context: contextFor(supply, normals) });

  /* A successor that will not re-derive is REPORTED, never silently left stale. It means the edit
     made the following day impossible (a meter that now runs backwards, say), and the person
     making the edit is the only one who can resolve it. Reported BEFORE anything is written, so
     the caller can refuse the whole submit rather than commit half of it. */
  if (!out.ok) return { id: next.id, date: next.reading_date, ok: false, errors: out.errors };

  /* ⛔ RE-DERIVING MUST NOT ERASE WHAT THE OPERATOR WAS SHOWN (Codex finding 6, 2026-09-02).
     This replaced `flags` outright, so a later backfill that moved the trailing median could
     silently delete a `dose_high` from a day nobody had reopened — destroying the only evidence
     used to decide whether a value is fit to file. The current flags still have to be current (a
     `no_flow` genuinely stops being true when the baseline moves), so the row keeps the freshly
     computed set AND an audit entry carrying what it replaced. */
  const priorFlags = Array.isArray(full.flags) ? full.flags : [];
  const changed = JSON.stringify(priorFlags.map((f) => f.code).sort())
               !== JSON.stringify(out.flags.map((f) => f.code).sort());
  const flags = [...out.flags];
  if (changed) {
    flags.push({
      level: 'info', code: 'rederived',
      msg: `Recomputed after ${afterDate} was entered or corrected — the baseline this day measures from changed.`,
      at: new Date().toISOString(), after: afterDate, superseded_flags: priorFlags,
    });
  }

  /* ⛔ A RECOMPUTE CHANGES ARITHMETIC, NEVER OBSERVATIONS (Codex 2026-11-17, finding 2). derive()
     returns null for an observation the entry point no longer records (a flag switched off after
     this visit was taken), and water_submit_reading() writes every one of these columns from the
     payload — so a stored temperature or orthophosphate residual was being erased by a correction
     to an EARLIER day. What the operator read is carried from the stored row unchanged; only the
     derived quantities (gallons, MG/M lbs, flags, feed usage/dose) are recomputed. Same discipline
     as the corrected row itself (R5-2 in submit_reading). Feed rows need no carry: the function
     updates only the successor feed rows named here, by feed id, so a retired feed's stored row
     is never touched. */
  const reading = { ...out.reading };
  for (const k of ['meter_reading', 'tap_free', 'tap_total', 'tap_ortho', 'tap_fluoride', 'pressure_psi', 'temp_f']) {
    if (full[k] !== undefined) reading[k] = full[k];
  }

  return {
    id: next.id, date: next.reading_date, ok: true,
    reading, feeds: out.feeds, flags,
  };
}

/* WHO IS ASKING. Returns the enrolled, ACTIVE app_users row behind the session cookie, or null.
   Re-read on every call rather than trusted from the cookie's own claims, because deactivating
   somebody has to take effect when it is done — not when their 30-day session happens to lapse.
   A null here is never an error: most calls into this file come from a crew tablet that has no
   session and is never going to have one. */
async function signedInUser(req) {
  const s = sessionOf(req);
  if (!s || !s.uid) return null;
  try {
    // the uid comes from a signed cookie, but it is still read from the request: encoded, never raw
    const rows = await sb(`app_users?id=eq.${encodeURIComponent(s.uid)}&active=eq.true&select=*&limit=1`);
    const u = (rows && rows[0]) || null;
    /* The session must still belong to the Google account the enrolment is bound to (R2-8). A row
       re-bound to a new subject leaves the previous holder's unexpired cookie naming the same uid;
       auth-google refuses it, and so must this route, or an office write slips through. */
    if (u && u.google_sub && s.sub && u.google_sub !== s.sub) return null;
    return u;
  } catch { return null; }
}

/* ⛔ IS THIS MONTH CLOSED — ASKED, NEVER WORKED OUT HERE (2026-11-17, part C). "Mark as filed" is
   gone: a month closes when a live filing is recorded for it, OR it has a generated workbook that
   is not withdrawn and the plant's own date is past the 10th of the following month. That rule has
   ONE home, the SQL function `water_month_closed` (migration 101), which the two write functions
   also call under their lock. This file asks it with a GET (PostgREST serves a `stable` function on
   GET, and `sb()` retries GETs) and never re-implements the date rule.
   ⛔ IT FAILS CLOSED. Anything other than a boolean answer is 'unknown', and every caller treats
   'unknown' as closed — the same posture the old filings gate had. Returns 'open' | 'closed' | 'unknown'.
   `supplyId` is always a value read back from the database, never the request's text. */
async function monthClosedState(supplyId, y, m) {
  try {
    const v = await sb(`rpc/water_month_closed?p_supply=${encodeURIComponent(supplyId)}&p_year=${Number(y)}&p_month=${Number(m)}`);
    if (v === true) return 'closed';
    if (v === false) return 'open';
    return 'unknown';
  } catch { return 'unknown'; }
}
const monthClosed = async (supplyId, y, m) => (await monthClosedState(supplyId, y, m)) !== 'open';

/* ⛔ WHO MAY READ A TOWN'S REPORTS (2026-12-24). `user` is the active enrolment lib/office-user.js
   returned, or null. A CivicScope admin reads every town; anybody else must be enrolled for THIS
   water system. The town test is api/water-town.js `authorityOf()`'s (a string `water_wssn` equal to
   the town asked about), without the `town_admin` mark: that mark decides who may CHANGE a town's
   settings, and the office staff who read the month (the operator in charge and her assistant)
   are not all town admins. Exported for scripts/verify-water-report-signin.mjs. */
export function reportScopedTo(user, wssn) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return typeof user.water_wssn === 'string' && user.water_wssn !== '' && user.water_wssn === wssn;
}

/* ── PIN AT THE WELL, AS A PER-SUPPLY SETTING (2026-11-17, part B) ─────────────────────────────
   `water_supplies.require_pin` is OFF by default and OFF for the live supply. Off means EXACTLY the
   behaviour before this build: no operator, no PIN, or an operator with no PIN is accepted, and the
   one rule `submit_reading` always had stays — a PIN that IS supplied for an operator who has one
   must be right. On means every crew write names an ACTIVE operator of THIS supply and carries the
   PIN; five misses in a row lock that operator out for fifteen minutes. The ops code and a signed-in
   office user for the supply are exempt: backfills and office corrections do not type a PIN.
   ⛔ The operator row is read by NAMED columns and never leaves this function except as `{ id,
   initials }` use inside the write; no response carries a PIN, a hash or the counter. */
const PIN_OP_COLS = 'id,supply_id,name,initials,active,pin,pin_hash,pin_failed_count,pin_locked_until,pin_version';
const pinNo = (msg) => ({ status: 403, body: { error: 'pin', needsPin: true, saved: false, msg } });
const pinLocked = (until) => ({ status: 403, body: {
  error: 'pin_locked', needsPin: true, saved: false, locked_until: until,
  msg: 'Too many wrong PINs for this operator. Nothing was saved. Try again in 15 minutes, or ask the office to reset the PIN.',
} });
const storedPin = (op) => (op && (op.pin_hash || op.pin)) || null;

/* The strict check, for a supply with the setting ON. Returns `{ operator }` or `{ stop }`. Used by
   the three submits and by `check_pin`, so the two can never disagree.
   ⛔ ONE ATTEMPT, ONE DATABASE DECISION (review finding NT-1, migration 103). The PIN is checked here
   (scrypt — the database cannot), but whether the attempt is ACCEPTED is decided only by
   `rpc/water_pin_attempt`, which takes the operator's row lock, counts the attempt and answers in
   one step. Simultaneous guesses queue on that lock and every one is counted; a right PIN that
   arrives after the lockout is refused as locked; a PIN reset between our read and the attempt
   answers `stale`, and we read again and check against the NEW PIN (at most twice more). Any answer
   other than `ok` — `gone`, an error status, a network failure — is a refusal: a PIN is never
   accepted when its attempt could not be recorded. */
const PIN_ATTEMPT_TRIES = 3;                 // the first read, plus at most two re-reads after `stale`
const pinCannotCheck = () => pinNo('Could not check the PIN. Nothing was saved. Try again.');
async function pinVerifyStrict(p, body) {
  const opId = body.operator_id == null ? '' : String(body.operator_id);
  if (!isUuid(opId)) return { stop: pinNo('Pick your name and enter your PIN. Nothing was saved.') };
  const given = body.pin == null ? '' : String(body.pin);
  for (let attempt = 0; attempt < PIN_ATTEMPT_TRIES; attempt++) {
    const rows = await sb(`water_operators?id=eq.${opId}&supply_id=eq.${p.supply.id}&select=${PIN_OP_COLS}&limit=1`);
    const op = rows && rows[0];
    if (!op || op.active === false || op.supply_id !== p.supply.id) {
      return { stop: pinNo('That operator is not active on this water supply. Pick your name again. Nothing was saved.') };
    }
    /* A lockout already on the row is answered without a database round trip; nothing is counted
       or reset by it. (The function would answer `locked` too.) */
    if (op.pin_locked_until && Date.parse(op.pin_locked_until) > Date.now()) {
      return { stop: pinLocked(new Date(Date.parse(op.pin_locked_until)).toISOString()) };
    }
    if (!given) return { stop: pinNo('Enter your PIN. Nothing was saved.') };
    if (!storedPin(op)) return { stop: pinNo('No PIN is set for you yet. Ask the office to set one. Nothing was saved.') };
    const pinOk = verifyPin(given, storedPin(op));
    let a = null;
    try {
      a = await sb('rpc/water_pin_attempt', {
        method: 'POST',
        body: JSON.stringify({ p_operator: op.id, p_ok: pinOk, p_seen_version: Number(op.pin_version) || 0 }),
      });
    } catch { return { stop: pinCannotCheck() }; }
    const result = a && typeof a === 'object' ? a.result : null;
    if (result === 'ok') return pinOk ? { operator: op } : { stop: pinCannotCheck() };
    if (result === 'refused') return { stop: pinNo('Wrong PIN. Nothing was saved.') };
    if (result === 'locked') {
      const t = Date.parse(a.locked_until);
      if (!Number.isFinite(t)) return { stop: pinCannotCheck() };
      return { stop: pinLocked(new Date(t).toISOString()) };
    }
    if (result === 'stale') continue;        // the PIN changed under us: read it again and re-check
    return { stop: pinCannotCheck() };        // `gone`, or anything unrecognised
  }
  return { stop: pinCannotCheck() };          // stale three times running
}

/* The one gate the three submits call, BEFORE any write and before any derive work. Returns
   `{ operator }` (the named operator when `submit_reading` looked one up, else null) or `{ stop }`. */
async function pinCheck({ req, p, body, action, codeOk, wssn, actor }) {
  const hasOp = Boolean(body.operator_id);   // the same truthiness test submit_reading always used
  let operator = null;
  // submit_reading has always looked its operator up (404 when not this supply's) — unchanged
  const lookup = async () => {
    if (action !== 'submit_reading' || !hasOp) return null;
    const ops = await sb(`water_operators?id=eq.${body.operator_id}&supply_id=eq.${p.supply.id}&select=${PIN_OP_COLS}`);
    const op = ops && ops[0];
    if (!op) return { stop: { status: 404, body: { error: 'unknown operator' } } };
    operator = op;
    return null;
  };
  // today's one PIN rule on submit_reading: a PIN supplied for an operator who has one must be right
  const legacy = () => (action === 'submit_reading' && operator && storedPin(operator)
    && body.pin != null && body.pin !== '' && !verifyPin(String(body.pin), storedPin(operator))
    ? { stop: { status: 403, body: { error: 'Wrong PIN.' } } } : null);
  /* ⛔ A SAMPLE'S OPERATOR MUST BE ON THIS SUPPLY'S ROSTER (2026-12-17, review WF-11). Only
     submit_reading ever looked its operator up, so a distribution or bacti sample for this supply
     could carry another supply's operator id, and the foreign key checks only that the row exists.
     Now, WHEN an id is supplied, it must be a well-formed id of an operator of THIS supply. The
     refusal is a 422 — a validation answer the tablet files under "could not be sent", never a 404 or
     a 500, which it would retry for ever. Deliberately NOT refused: no id at all (the field is
     optional; a correction that omits it keeps the stored one); an INACTIVE operator of this supply (a
     queued sample may come from someone retired since it was taken). The submitted initials are never
     replaced. A lookup that FAILS (the database unreachable) throws: the route answers 500 and the
     tablet keeps the record to send again — a failed check is not evidence the operator is foreign. */
  const roster = async () => {
    if ((action !== 'submit_dist' && action !== 'submit_bacti') || !hasOp) return null;
    const refuse = { stop: { status: 422, body: { error: 'validation', saved: false, errors: [{ field: 'operator_id',
      msg: 'That operator is not on this water supply\'s list. Pick your name again. Nothing was saved.' }] } } };
    if (!isUuid(body.operator_id)) return refuse;
    // the id is a canonical UUID (checked above) and the supply id was read back from the database
    const ops = await sb(`water_operators?id=eq.${body.operator_id}&supply_id=eq.${p.supply.id}&select=id,supply_id&limit=1`);
    const op = ops && ops[0];
    return op && op.supply_id === p.supply.id ? null : refuse;
  };

  if (p.supply.require_pin !== true) {
    const s = await lookup(); if (s) return s;
    const r = await roster(); if (r) return r;
    return legacy() || { operator };
  }
  let who = actor;
  if (!codeOk && !who) who = await signedInUser(req);
  if (codeOk || (who && (who.role === 'admin' || who.water_wssn === wssn))) {
    const s = await lookup(); if (s) return s;
    const r = await roster(); if (r) return r;
    return legacy() || { operator };
  }
  /* PIN on, not exempt: unchanged. pinVerifyStrict already requires an ACTIVE operator of this supply
     and refuses anything else with its own PIN answer (403), before and instead of the roster check. */
  const strict = await pinVerifyStrict(p, body);
  if (strict.stop) return strict;
  return { operator: action === 'submit_reading' ? strict.operator : null };
}

// ---------------------------------------------------------------------------------------------
// Supabase Storage — the submitted workbooks themselves
// ---------------------------------------------------------------------------------------------
const sbStorage = (p, init = {}) =>
  fetch(`${SB_URL}/storage/v1/${p}`, {
    ...init,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, ...(init.headers || {}) },
  });

/* The bucket is created on first use rather than by hand. A manual console step is a step that
   does not exist for the next supply and is invisible when it is missing — the failure would
   surface as a filing that recorded fine and pointed at nothing. Creating it is idempotent (409
   when it already exists) and costs one request on the first upload ever. */
async function putWorkbook(path, bytes) {
  const send = async () => {
    const r = await sbStorage(`object/${MOR_BUCKET}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/vnd.ms-excel', 'cache-control': 'max-age=31536000' },
      body: bytes,
    });
    return { status: r.status, ok: r.ok, body: await r.text() };
  };
  let r = await send();
  /* ⚠ A MISSING BUCKET DOES NOT COME BACK AS AN HTTP 404. Supabase Storage answers the upload with
     HTTP **400** and puts the real condition in the body (`"code":"NoSuchBucket"`, `"statusCode":
     "404"` as a STRING). Keying the create-on-missing off `r.status === 404` therefore never fired
     — the first real run failed all seven workbooks with "Bucket not found" while the code that
     existed to prevent exactly that sat unreachable. Match on the condition the service reports,
     not on the transport code you expected it to use. */
  if (!r.ok && /NoSuchBucket|Bucket not found/i.test(r.body || '')) {
    await sbStorage('bucket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: MOR_BUCKET, name: MOR_BUCKET, public: false }),
    });
    r = await send();
  }
  // The path carries the content hash, so an identical object at the same path IS the same bytes.
  if (r.status === 409 || /Duplicate|already exists/i.test(r.body || '')) return { ok: true, existed: true };
  if (!r.ok) return { ok: false, status: r.status, msg: (r.body || '').slice(0, 200) };
  return { ok: true };
}

async function signWorkbook(path, seconds = 900) {
  const r = await sbStorage(`object/sign/${MOR_BUCKET}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: seconds }),
  });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  return j && j.signedURL ? `${SB_URL}/storage/v1${j.signedURL}` : null;
}

/* The bytes themselves, server-side. Used when a filing is recorded FROM a generation: the OIC
   sent the file the product built, so the product already holds the bytes and asking her to
   upload them back would be asking her to prove something the product did. */
async function getWorkbook(path) {
  const r = await sbStorage(`object/${MOR_BUCKET}/${path}`);
  if (!r.ok) return null;
  return Buffer.from(await r.arrayBuffer());
}

/* A generation row as the review page wants it — everything but the `filed` blob. */
const generationCard = (g) => ({
  id: g.id, year: g.report_year, month: g.report_month,
  generated_at: g.generated_at, generated_by: g.generated_by, origin: g.origin,
  workbook_name: g.workbook_name, workbook_sha256: g.workbook_sha256, workbook_bytes: g.workbook_bytes,
  stats: g.stats || {}, filing_id: g.filing_id,
});

// ---------------------------------------------------------------------------------------------
// WHAT WE SENT vs WHAT WE HOLD
// ---------------------------------------------------------------------------------------------
/* ⛔ THIS IS A DIFF, NOT A DERIVATION — it must never recompute anything.
   `filed` is what the submitted workbook literally says, read out of its cells. `readings` is what
   the plant observed and derive() turned into numbers. Comparing them is the only way to answer
   "does what we sent EGLE still match our records", and it is the question that surfaces the 14
   days where Centreville's paper and its filings already disagree — including two days where a
   well ran and the state was told it produced nothing.

   Recomputing either side here would destroy the finding: a diff of the stored records against
   themselves is always clean. The comparison is therefore deliberately dumb, and it is exported so
   it can be exercised against the seven real 2026 filings rather than trusted.

   TOLERANCES ARE SET BY THE FORM, not by taste. EGLE's Pumpage and EntryPoint cells carry metered
   million gallons at three decimals, so anything under half of the last printed digit is the
   form's own rounding and not a disagreement. Solution pounds are whole or half pounds off a tank
   gauge. Widening either one to make a month go green would be hiding the thing this exists for. */
const MG_TOLERANCE = 0.0005;
const LBS_TOLERANCE = 0.01;
/* ── PLANT TAP RESIDUALS, GENERATED WORKBOOKS ONLY (2026-12-17, review WF-03 part). The generator
   (api/build-mor.py, build()) writes each reading's stored tap_free / tap_total / tap_ortho, as
   stored — no rounding, no unit change, mg/L — into that day's row of its EntryPoint tab (columns
   G, H and M), and writes NOTHING for a null; a recorded 0 is written as 0. The extractor reads the
   same three cells back as `free` / `total` / `ortho`, and a blank cell is simply absent from the
   day's record. So for a workbook THIS PRODUCT generated, an unchanged month compares equal value
   for value, and 0 against blank is a real difference (unlike pumpage, where EGLE's blank-for-idle
   rule applies). The tolerance is half of the third decimal: the values are copied exactly, so this
   only absorbs floating point, never a typed change (residuals are read to two decimals).
   ⛔ OFF for the historical, hand-filed months (`compareTaps` false): those workbooks were typed by
   a person, and a comparison that cries wolf is worse than none. And a stored extract that holds a
   field on NO day of ANY EntryPoint tab is treated as one that never read that field (an older
   extract, or a generation whose read-back failed): the field is reported as not compared, never
   as a difference. */
const TAP_TOLERANCE = 0.0005;
const TAP_FIELDS = [['tap_free', 'free', 'plant tap free chlorine'], ['tap_total', 'total', 'plant tap total chlorine'],
                    ['tap_ortho', 'ortho', 'plant tap orthophosphate']];

export function diffFiling({ filed, entryPoints, readings, dist, bacti, compareTaps = false }) {
  const rows = [];
  const eps = entryPoints || [];
  const filedEps = (filed && filed.entry_points) || {};
  const pumpage = (filed && filed.pumpage) || {};
  const near = (a, b, tol) => Math.abs(Number(a) - Number(b)) <= tol;
  // the tap fields this extract can speak for: present on at least one day of at least one tab
  const tapCols = !compareTaps ? [] : TAP_FIELDS.filter(([, key]) => Object.values(filedEps).some((days) =>
    days && typeof days === 'object' && Object.values(days).some((rec) => rec && typeof rec === 'object' && rec[key] != null)));

  for (const ep of eps) {
    const sheet = ep.mor_sheet ? `EntryPoint${ep.mor_sheet}` : null;
    const days = (sheet && filedEps[sheet]) || {};
    const ours = {};
    for (const r of readings || []) {
      if (r.entry_point_id === ep.id) ours[String(Number(String(r.reading_date).slice(8, 10)))] = r;
    }
    const kindOf = {};
    for (const f of ep.feeds || []) kindOf[f.id] = f.kind;

    /* The workbook's own tab-to-well tie (extract's `entry_point_wells`, matched by pumpage) is
       checked against the configured `mor_sheet`; a conflict is a finding, not something to
       resolve silently by preferring either side (Codex, 2026-09-11). */
    const tied = filed && filed.entry_point_wells && sheet ? filed.entry_point_wells[sheet] : undefined;
    if (tied != null && ep.well_no != null && Number(tied) !== Number(ep.well_no)) {
      rows.push({ day: 0, ep_id: ep.id, ep: ep.label, field: 'mapping', kind: 'differs',
        filed: `EntryPoint${ep.mor_sheet} = Well ${tied}`, ours: `EntryPoint${ep.mor_sheet} = Well ${ep.well_no}`,
        msg: `The filed workbook's ${sheet} tab reproduces Well ${tied}'s pumpage, but this supply files ${ep.label} on that tab. The per-day comparison below may be against the wrong well.` });
    }
    /* Every day either side has anything for — including a day the Pumpage tab carries for this
       well while the EntryPoint tab and the records both lack it (Codex, 2026-09-11). */
    const pumpDays = ep.well_no != null
      ? Object.keys(pumpage).filter((d) => pumpage[d] && pumpage[d][String(ep.well_no)] != null) : [];
    const allDays = new Set([...Object.keys(days), ...Object.keys(ours), ...pumpDays]);
    for (const d of [...allDays].sort((a, b) => Number(a) - Number(b))) {
      const fd = days[d] || {};
      const r = ours[d];
      // The EntryPoint tab is the primary source; a supply that filled only the Pumpage tab for a
      // well still told the state a number, so fall back to it rather than reading "not filed".
      const fMg = fd.mg != null ? Number(fd.mg)
                : (ep.well_no != null && pumpage[d] && pumpage[d][String(ep.well_no)] != null
                    ? Number(pumpage[d][String(ep.well_no)]) : null);
      const oMg = r && r.million_gallons != null ? Number(r.million_gallons) : null;

      /* ⛔ A BLANK CELL AND A ZERO SAY THE SAME THING ON THIS FORM, AND TREATING THEM AS A
         DISAGREEMENT BURIES THE REAL ONES. EGLE's own Pumpage instruction is "do not put 0 in a
         cell if the pumpage was not checked" — so a well that genuinely did not run is a 0 in our
         records and a blank on the MOR, by design on both sides. The first run of this comparison
         reported 55 such "differences" for May and 24 for April — April's Cover explains them in
         the operator's own words: *"The water tower is currently down for repair so we are only
         running well #3."* Two wells sat idle all month, correctly recorded as 0 here and
         correctly left blank there.
         So only a NON-ZERO figure on one side and silence on the other is a finding. That is what
         leaves Feb 23 (Well 4 ran 0.007 MG and the state was told nothing) standing where it
         belongs, instead of as one line in fifty-five. */
      const zeroish = (v) => v != null && Math.abs(v) <= MG_TOLERANCE;
      if (fMg == null && oMg == null) { /* neither side has the day — nothing to say */ }
      else if (oMg == null) {
        if (!zeroish(fMg)) rows.push({ day: Number(d), ep_id: ep.id, ep: ep.label, field: 'million_gallons',
          kind: 'filed_only', filed: fMg, ours: null,
          msg: `${fMg} MG was filed for ${ep.label} on day ${d}, but there is no reading on file for that day.` });
      } else if (fMg == null) {
        if (!zeroish(oMg)) rows.push({ day: Number(d), ep_id: ep.id, ep: ep.label, field: 'million_gallons',
          kind: 'ours_only', filed: null, ours: oMg,
          msg: `${ep.label} is recorded as pumping ${oMg} MG on day ${d}, and the filed report shows nothing for it.` });
      } else if (!near(fMg, oMg, MG_TOLERANCE)) {
        rows.push({ day: Number(d), ep_id: ep.id, ep: ep.label, field: 'million_gallons',
          kind: 'differs', filed: fMg, ours: oMg,
          msg: `${ep.label} day ${d}: the report says ${fMg} MG, the records say ${oMg} MG.` });
      }

      /* Plant tap residuals (generated workbooks only — see TAP_FIELDS). Only a well with an
         EntryPoint tab: the generator writes taps nowhere else (and refuses a month that has taps
         for a well with no tab). Compared on idle days too: the generator writes them whatever ran. */
      if (sheet) {
        for (const [col, key, label] of tapCols) {
          const fv = fd[key] != null ? Number(fd[key]) : null;
          const ov = r && r[col] != null ? Number(r[col]) : null;
          if (fv == null && ov == null) continue;
          if (fv != null && ov != null && near(fv, ov, TAP_TOLERANCE)) continue;
          rows.push({ day: Number(d), ep_id: ep.id, ep: ep.label, field: col,
            kind: fv == null ? 'ours_only' : ov == null ? 'filed_only' : 'differs', filed: fv, ours: ov,
            msg: fv == null ? `${ep.label} day ${d}: the records hold ${label} ${ov} mg/L, and the report shows nothing for it.`
              : ov == null ? `${ep.label} day ${d}: the report says ${label} ${fv} mg/L, and the records hold nothing for it.`
              : `${ep.label} day ${d}: the report says ${label} ${fv} mg/L, the records say ${ov}.` });
        }
      }

      if (!r) continue;
      /* Same reasoning one level down: on a day both sides agree the well produced nothing, a
         pound of chemical on the form against none in the records is bookkeeping on an idle well,
         not a treatment discrepancy — there is no flow for it to dose. Comparing it added 14 rows
         to April, a month in which two of the three wells never ran. */
      if ((fMg == null || zeroish(fMg)) && (oMg == null || zeroish(oMg))) continue;
      for (const [col, kind, label] of [['cl_lbs', 'chlorine', 'chlorine'], ['po4_lbs', 'phosphate', 'phosphate']]) {
        const fl = fd[col] != null ? Number(fd[col]) : null;
        const fr = (r.feeds || []).find((x) => kindOf[x.feed_id] === kind);
        const ol = fr && fr.solution_lbs != null ? Number(fr.solution_lbs) : null;
        if (fl == null && ol == null) continue;
        /* ⛔ ON A DAY THE WELL PUMPED, A CHEMICAL WEIGHT KNOWN ON ONE SIDE AND ABSENT ON THE
           OTHER IS A FINDING (Codex finding 4 / Aug 26 #4 residual). "One side silent is not a
           disagreement" was right for an idle day and is handled above; here the well ran, so a
           missing weight is a missing dose behind a filed number — the exact row Well 3
           2026-04-13 sat on unnoticed. */
        if (fl == null || ol == null) {
          if (!fr) continue;                             // this supply tracks no such feed on this well
          rows.push({ day: Number(d), ep_id: ep.id, ep: ep.label, field: `${kind}_lbs`,
            kind: ol == null ? 'ours_unknown' : 'filed_unknown', filed: fl, ours: ol,
            msg: ol == null
              ? `${ep.label} day ${d}: the report says ${fl} lbs of ${label}, but the records hold no ${label} usage for a day the well pumped — the tank baseline was unknown when it was stored.`
              : `${ep.label} day ${d}: the records hold ${ol} lbs of ${label}, and the report shows nothing for it on a day the well pumped.` });
          continue;
        }
        if (!near(fl, ol, LBS_TOLERANCE)) {
          rows.push({ day: Number(d), ep_id: ep.id, ep: ep.label, field: `${kind}_lbs`,
            kind: 'differs', filed: fl, ours: ol,
            msg: `${ep.label} day ${d}: the report says ${fl} lbs of ${label}, the records say ${ol}.` });
        }
      }
    }
  }

  /* ⛔ SAMPLES WERE COMPARED BY COUNT ALONE, WHICH HIDES THE ONE THING THIS EXISTS TO CATCH.
     Distribution and bacti agreement was `filed.length === ours.length`. No date, no site, no
     residual, no result. So a filed free residual of 0.70 against a held 0.20 reported a clean
     match as long as the number of samples was the same.

     Keith, 2026-08-26: Michelle *"sometimes changes numbers slightly in the actual EGLE
     report"*. That makes this comparison the RECORD OF WHERE SHE DEVIATED -- the single most
     valuable thing it can show -- and a same-count/changed-value edit is exactly the shape of
     her edits. Counting rows was blind to her entire workflow.

     Matched by regulatory identity (date, and site where the form carries one), never by
     position: a sample added or removed shifts every later row, and position matching would
     turn one insertion into a page of false differences. */
  /* ⚠ THE TWO SIDES DO NOT USE THE SAME FIELD NAMES, and assuming they did produced a comparison
     that reported EVERY sample of every filed month as a mismatch. Measured before shipping:
     26 phantom differences on January alone, with empty keys on the filed side.
     A filed row is what was transcribed out of the workbook:
         distribution  { date, free, total, ortho }          -- no site; the form has no column for one
         bacti         { date, location, free, total, result }
     Our rows are the database's own:
         distribution  { sample_date, free, total, ortho, site_name }
         bacti         { collected_date, site_name, free, total, result }
     So identity is extracted per side, never by a shared field name. */
  const num = (v) => (v == null || v === '' ? null : Number(v));
  const txt = (v) => String(v == null ? '' : v).trim().toLowerCase();

  const compareSamples = (label, filedRows, ourRows, filedKey, ourKey, valueFields, textFields) => {
    /* Keyed by regulatory identity, never by position: one added sample shifts every later row,
       and position matching would turn a single insertion into a page of false differences.
       A repeated key keeps its rows in order and compares them pairwise. */
    const group = (list, keyOf) => {
      const m = new Map();
      for (const x of list || []) {
        const k = keyOf(x);
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(x);
      }
      return m;
    };
    const fMap = group(filedRows, filedKey);
    const oMap = group(ourRows, ourKey);
    const dayOf = (k) => Number(String(k).slice(8, 10)) || 0;

    for (const [k, ours] of oMap) {
      const theirs = fMap.get(k) || [];
      for (let i = 0; i < Math.max(ours.length, theirs.length); i++) {
        const o = ours[i];
        const fr = theirs[i];
        if (o && !fr) {
          rows.push({ day: dayOf(k), ep: label, field: label, kind: 'ours_only',
            msg: `${label}: ${k.replace(/\|/g, ' ')} is in the records but not in the filed report.` });
          continue;
        }
        if (!o && fr) {
          rows.push({ day: dayOf(k), ep: label, field: label, kind: 'filed_only',
            msg: `${label}: ${k.replace(/\|/g, ' ')} is in the filed report but not in the records.` });
          continue;
        }
        for (const vf of valueFields) {
          const fv = num(fr[vf]);
          const ov = num(o[vf]);
          if (fv == null && ov == null) continue;
          if (fv == null || ov == null || !near(fv, ov, 0.001)) {
            rows.push({ day: dayOf(k), ep: label, field: `${label}_${vf}`, kind: 'differs',
              filed: fv, ours: ov,
              msg: `${label} ${k.replace(/\|/g, ' ')}: the report says ${fv == null ? 'nothing' : fv} for ${vf}, the records say ${ov == null ? 'nothing' : ov}.` });
          }
        }
        for (const tf of textFields || []) {
          if (txt(fr[tf]) !== txt(o[tf])) {
            rows.push({ day: dayOf(k), ep: label, field: `${label}_${tf}`, kind: 'differs',
              filed: fr[tf], ours: o[tf],
              msg: `${label} ${k.replace(/\|/g, ' ')}: the report says ${fr[tf] || 'nothing'} for ${tf}, the records say ${o[tf] || 'nothing'}.` });
          }
        }
      }
    }
    for (const [k, theirs] of fMap) {
      if (oMap.has(k)) continue;
      for (let i = 0; i < theirs.length; i++) {
        rows.push({ day: dayOf(k), ep: label, field: label, kind: 'filed_only',
          msg: `${label}: ${k.replace(/\|/g, ' ')} is in the filed report but not in the records.` });
      }
    }
  };

  compareSamples('distribution', (filed && filed.distribution) || [], dist || [],
    (x) => txt(x.date), (x) => txt(x.sample_date), ['free', 'total', 'ortho'], []);
  /* Kind is part of a bacti sample's regulatory identity (Codex finding 9): a routine and a repeat
     at the same site on the same day are two rows in two blocks of the form. Filed rows extracted
     before 2026-09-11 carry no kind and read as routine, which is what they were. */
  /* Only the kinds the form reports are compared; a well / raw-water sample (`other`) is held here
     and deliberately not written to the workbook, so it is not "ours only" either (R2-9). */
  /* (2026-10-08) The extractor now reads the form's Other block too, so a filing recorded from today
     carries well samples; one recorded before did not. Until every filing is re-read, both sides
     compare routine/repeat only — otherwise every older month would show its well samples as
     "ours only". Well samples ARE written to the generated workbook (build-mor.py BACTI_OTHER). */
  const reportableBacti = (bacti || []).filter((b) => b.sample_kind !== 'other');
  const filedReportable = ((filed && filed.bacti) || []).filter((b) => (b.kind || 'routine') !== 'other');
  compareSamples('bacti', filedReportable, reportableBacti,
    (x) => `${txt(x.date)}|${txt(x.location)}|${txt(x.kind || 'routine')}`,
    (x) => `${txt(x.collected_date)}|${txt(x.site_name)}|${txt(x.sample_kind || 'routine')}`,
    ['free', 'total'], ['result']);

  rows.sort((a, b) => a.day - b.day || String(a.ep).localeCompare(String(b.ep)));
  const mg = rows.filter((r) => r.field === 'million_gallons');
  const counts = {
    pumpage_differs: mg.filter((r) => r.kind === 'differs').length,
    filed_only: mg.filter((r) => r.kind === 'filed_only').length,
    ours_only: mg.filter((r) => r.kind === 'ours_only').length,
    // chemical rows only — a mapping warning is its own category, never a "chemical weight differs" (R2-13)
    chemical_differs: rows.filter((r) => /_lbs$/.test(String(r.field))).length,
    mapping_conflicts: rows.filter((r) => r.field === 'mapping').length,
    // plant tap residual rows — only ever non-zero for a generated workbook (compareTaps)
    tap_differs: rows.filter((r) => TAP_FIELDS.some(([col]) => col === r.field)).length,
    dist_filed: ((filed && filed.distribution) || []).length,
    dist_ours: (dist || []).length,
    bacti_filed: filedReportable.length,
    bacti_ours: reportableBacti.length,
  };
  return {
    rows,
    counts,
    /* `rows` now carries sample differences too, so the count equality that used to stand in for
       agreement is redundant -- and was never sufficient. Kept in `counts` for the card. */
    matches: rows.length === 0,
    /* What this comparison actually looked at, so the page claims no more (2026-12-17, WF-03).
       `taps`: the tap fields compared ([] = none — off for hand-filed months, or absent from an
       older extract). Fluoride and pH-adjust pounds, Pumpage wells 5-8 and distribution site names
       are not read back by this extract version and are never compared. */
    compared: { taps: tapCols.map(([, key]) => key) },
  };
}

// The filing row as the review page wants it: everything except the `filed` blob, which can run to
// tens of kilobytes and is only ever needed to build the diff — which the server has already done.
const filingCard = (f) => ({
  id: f.id, year: f.report_year, month: f.report_month,
  submitted_date: f.submitted_date, signed_by: f.signed_by, oic_cert: f.oic_cert,
  submitted_to: f.submitted_to, comments: f.comments,
  workbook_name: f.workbook_name, workbook_sha256: f.workbook_sha256, workbook_bytes: f.workbook_bytes,
  source: f.source, notes: f.notes, recorded_at: f.created_at,
  correction_reason: f.correction_reason,
  summary: f.filed_summary || {},
});

const bad = (res, code, msg) => res.status(code).json({ error: msg });

export default async function handler(req, res) {
  if (req.method === 'GET' && req.query && req.query.ver) return res.status(200).json({ ver: VER });
  if (req.method !== 'POST') return bad(res, 405, 'POST only');
  if (!SB_URL || !SB_KEY) return bad(res, 500, 'storage not configured');

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const action = body.action;
  /* ⛔ SUPERSEDED 2026-12-24 — the owner: "reports should need a sign-in". Until then `filings`,
     `filing_workbook` and `generation_workbook` sat here beside `month` on the reasoning that an MOR
     is a public record and every number in it was already served by `month` on the same open path.
     All four now sit in REPORT_READS below, together, so the door and the wall close at once.
     What stays open is what the crew tablet reads: `profile` (the plant, its wells and operators)
     and `preview` (the live arithmetic for one reading). */
  const READ_ONLY = new Set(['profile', 'preview']);
  /* REPORT READS (2026-12-24): a signed-in person enrolled for this water system, a CivicScope admin,
     or the ops code. `report_access` answers only whether the caller passes that test; the Python
     generator asks it before it builds or reads a workbook for a browser. */
  const REPORT_READS = new Set(['month', 'filings', 'filing_workbook', 'generation_workbook', 'report_access']);
  /* ⛔ THE CREW NEVER LOG IN (Keith, 2026-08-19: "this is the wellhouse app - it need to be super
     simple - pick a well - no login").
     Entering a reading is the crew's whole job, done one-handed in a concrete well house, and an
     access-code screen in front of it is a login however it is labelled. So the three submit
     actions are open, exactly like the reads.
     ADMIN IS NOT. Adding or deactivating an operator changes who the record can be attributed to,
     which is not a field task and is not something a bookmarked link should be able to do — those
     still require the code.
     ⚠ Stated plainly, and still true: anyone holding the /water URL can write a NEW reading into a
     record that sits behind a report signed under 1976 PA 399. Google sign-in (2026-08-25) did not
     change that and was never going to — the crew have no email logins by design. What it changed
     is that AMENDING one now requires an identified person; see the office-writes rule below. */
  /* `record_filing` was moved out of the gated set on 2026-08-21, on the reasoning that gating it
     on a code nobody holds made it unreachable by Michelle and by everyone else while the actions
     that write the DATA a future report is built from stayed open. That was right at the time and
     is superseded now, because there is finally a credential a PERSON can hold — see below. */
  const OPERATOR_WRITES = new Set(['submit_reading', 'submit_dist', 'submit_bacti']);

  /* ── GOOGLE SIGN-IN IS WHAT THIS FILE HAS BEEN WAITING FOR (2026-08-25) ──────────────────────
     Keith: *"Michelle wants to log in using the oauth on her account… She has an assistant that
     wants to do the same."* Until today the only credential this route understood was
     `WATER_OPS_CODE`, which — Keith, 2026-08-21 — *"there is no plant access code"*: an environment
     variable a script presents, held by no person at the village. So every action was either open
     or unreachable, and there was no third state.

     There is now. The rules below draw the line where the JOB draws it, not where the technology
     does:

       READS            the tablet's reads (`profile`, `preview`) open. REPORT reads (`month`,
                        `filings`, `filing_workbook`, `generation_workbook`) need a sign-in
                        enrolled for THIS supply, an admin sign-in, or the ops code — since
                        2026-12-24 (the owner: "reports should need a sign-in"). Until then they were
                        open, as a public record.
       CREW WRITES      open, and must stay open. Keith, 2026-08-19: *"this is the wellhouse app -
                        it need to be super simple - pick a well - no login"*, and 2026-08-25 of
                        Mark Major and Jeff Derrikson: *"they wont have email logins."* Entering a
                        round is the crew's whole job, done one-handed in a concrete room.
       OFFICE WRITES    identity required — a signed-in person enrolled for THIS supply, or the ops
                        code for a script. Two actions qualify and they have the same character:
                        recording that a report was filed with the State of Michigan, and CORRECTING
                        a day that is already on the record. Both are assertions about the record
                        rather than observations of the plant, and both are desk work.
       ADMIN            unchanged (ops code), plus a signed-in CivicScope admin. Adding an operator
                        or switching a supply live is never a field task.

     ⛔ THE CORRECTION RULE IS ABOUT THE PAYLOAD, NOT THE ACTION NAME. `submit_reading` is an open
     crew write when it records a new day and an office write when it carries a
     `correction_reason`, because that second case supersedes a row sitting under a report signed
     under 1976 PA 399. Keying this on the action alone would have left the correction path open
     while locking the filing path — which is the same inversion that was fixed on 2026-08-21, in
     the other direction. */
  /* `dismiss_item` (2026-10-07) is desk work of the same kind: waving an item off the OIC's
     attention list is a judgement about the record, made by a person who can be named. */
  // `withdraw_generation` (2026-10-08): taking a generated workbook off the month's list is office work too
  const OFFICE_WRITES = new Set(['record_filing', 'dismiss_item', 'withdraw_generation']);
  /* `check_pin` (2026-11-17, part B) is open like the crew writes it serves: the tablet asks "is this
     PIN right" before it sends a queued round. It answers nothing else, and a miss counts toward the
     same lockout a submit does, so it is not a free guessing oracle. */
  const OPEN_CHECKS = new Set(['check_pin']);
  const wssn = String(body.wssn || '').trim();
  if (!wssn) return bad(res, 400, 'wssn required');

  /* Boundary checks that must run BEFORE the first query (2026-11-17, review A1). `preview` is an
     open read and used to put `reading_date` into two query strings raw; `operator_id` went into
     one on the open submit path. Refused here, ahead of the filed-month gate's own reads. */
  if (action === 'preview' && !isIsoDate(body.reading_date)) return bad(res, 400, 'reading_date required (YYYY-MM-DD)');
  if (action === 'profile' && body.date != null && body.date !== '' && !isIsoDate(body.date)) {
    return bad(res, 400, 'date must be YYYY-MM-DD');
  }
  if (action === 'submit_reading' && body.operator_id && !isUuid(body.operator_id)) return bad(res, 404, 'unknown operator');

  const codeOk = sameCode(body.code, OPS_CODE);
  const isCorrection = Boolean(body.correction_reason);

  /* ⛔ REPORTS NEED A SIGN-IN (2026-12-24). Decided here, before any read of the supply, so a refused
     caller learns nothing — not even whether the town exists. Only the five report actions reach this
     block; the crew tablet's actions never do. */
  let reportVia = null;
  if (REPORT_READS.has(action)) {
    if (codeOk) reportVia = 'code';
    else {
      const viewer = await officeUserOf(req, sb);
      if (!viewer) {
        return res.status(401).json({ error: 'Sign in to see this water system\'s reports', needsSignIn: true });
      }
      if (!reportScopedTo(viewer, wssn)) {
        return res.status(403).json({ error: 'Your sign-in is not enrolled for this water system\'s reports', notEnrolled: true });
      }
      reportVia = viewer.role === 'admin' ? 'admin' : 'enrolled';
    }
  }

  /* ⛔ A MONTH THAT HAS BEEN FILED IS CLOSED, WHETHER OR NOT THE DAY ALREADY EXISTS.
     The office boundary was decided entirely by the presence of `correction_reason`, and a
     reason is only demanded when a row for that same date is already there. So a date with NO
     row was an open crew write even inside a month already submitted to EGLE: an unauthenticated
     POST could add Well 3 on July 14 to a July filed weeks ago, and `submit_bacti` had no
     correction path at all. The workbook that went is unchanged, but the regulatory source
     record moves after the fact and nothing records who moved it.

     This does not narrow the crew's job by a day: the round they enter is today's, in a month
     nobody has filed yet. It closes an anonymous write into a CLOSED period, which is desk work
     by definition -- and Michelle, who does that work, is signed in (Keith, 2026-08-26: she has
     oversight, adds missing readings, and enters lab results a day later). */
  /* ⛔ THE DATE THE GATE CHECKS IS THE DATE THE ACTION WRITES — one field per action, never a
     fallback chain (Codex finding 5). This read `reading_date || sample_date || collected_date`,
     so an anonymous submit_bacti carrying an irrelevant September `reading_date` was gated on
     September and then stored into a filed July. Each action has exactly one date and it is
     required here, before any decision is made on it.
     ⛔ AND THE GATE FAILS CLOSED. A Supabase hiccup while reading the filing state used to fall
     back to "not filed", i.e. anonymous. Unknown is treated as filed: the crew's ordinary write
     is today's round in an unfiled month, and the one time a read fails they see a sign-in
     message instead of a silent write into a closed period. */
  const DATE_FIELD = { submit_reading: 'reading_date', submit_dist: 'sample_date', submit_bacti: 'collected_date' };
  const writeDate = OPERATOR_WRITES.has(action) ? String(body[DATE_FIELD[action]] || '').slice(0, 10) : '';
  let intoFiledMonth = false;
  let filedStateUnknown = false;
  if (OPERATOR_WRITES.has(action)) {
    if (!isIsoDate(writeDate)) return bad(res, 400, `${DATE_FIELD[action]} required (YYYY-MM-DD)`);
    try {
      const sup = await sb(`water_supplies?wssn=eq.${encodeURIComponent(wssn)}&select=id&limit=1`);
      if (!sup || !sup[0]) return bad(res, 404, 'unknown supply');
      /* ⛔ THE MONTH THIS WRITE CHANGES IS NOT ONLY THE MONTH IT IS DATED IN (Codex finding 6).
         A new reading re-derives the live reading AFTER it. Insert December 31 into an unfiled
         December and the January 1 that sits under a FILED January is recomputed — an amendment
         of a closed period by an anonymous caller. So the successor's month is checked too. */
      const months = new Set([writeDate.slice(0, 7)]);
      if (action === 'submit_reading' && isUuid(body.entry_point_id)) {
        const nxt = await sb(`water_readings?entry_point_id=eq.${body.entry_point_id}&reading_date=gt.${writeDate}`
          + '&superseded_at=is.null&select=reading_date&order=reading_date.asc&limit=1');
        if (nxt && nxt[0]) months.add(String(nxt[0].reading_date).slice(0, 7));
      }
      /* 2026-11-17 (part C): "filed" is now "closed", and the shared rule decides it — a live
         filing, or a generated workbook once the plant's date is past the 10th of the next month.
         An answer that is not a boolean is unknown, and unknown is closed. */
      for (const ym of months) {
        const y = Number(ym.slice(0, 4)), mo = Number(ym.slice(5, 7));
        const st = await monthClosedState(sup[0].id, y, mo);
        if (st === 'closed') intoFiledMonth = true;
        else if (st === 'unknown') filedStateUnknown = true;
      }
    } catch { filedStateUnknown = true; }
  }

  const needsOffice = OFFICE_WRITES.has(action)
    || (OPERATOR_WRITES.has(action) && (isCorrection || intoFiledMonth || filedStateUnknown));
  const needsAdmin = !READ_ONLY.has(action) && !OPERATOR_WRITES.has(action) && !OFFICE_WRITES.has(action)
    && !OPEN_CHECKS.has(action) && !REPORT_READS.has(action);

  /* Resolved once, and only when a decision actually depends on it — a crew tablet submitting a
     round must not pay for a Supabase read that can only ever return null for it. */
  let actor = null;
  if (needsOffice || needsAdmin) actor = await signedInUser(req);

  if (needsAdmin) {
    if (!codeOk && !(actor && actor.role === 'admin')) {
      if (!OPS_CODE && !actor) return bad(res, 503, 'WATER_OPS_CODE is not configured and you are not signed in — the admin actions are disabled.');
      return bad(res, 403, 'That action needs a CivicScope admin sign-in or the supply access code.');
    }
  } else if (needsOffice) {
    /* Scoped to the supply, not merely signed in. Somebody enrolled for a different village must
       not be able to record a filing against this one, and an allowlist that grants "signed in"
       rather than "signed in FOR THIS SUPPLY" is not an allowlist. */
    const scoped = Boolean(actor) && (actor.role === 'admin' || actor.water_wssn === wssn);
    if (!codeOk && !scoped) {
      return res.status(403).json({
        error: actor
          ? 'Your sign-in is not enrolled for this water supply.'
          : (filedStateUnknown
              ? 'Could not confirm whether that month is closed, so the write needs you to be signed in. Try again in a moment.'
              : intoFiledMonth
              ? 'That month — or the day this one recomputes — is closed: its report has been generated or filed with EGLE. Changing what sits behind that report needs you to be signed in.'
              : isCorrection
              ? 'Correcting a recorded day needs you to be signed in — it supersedes a record behind a report signed under 1976 PA 399.'
              : action === 'dismiss_item'
              ? 'Dismissing an item needs you to be signed in.'
              : action === 'withdraw_generation'
              ? 'Removing a generated workbook needs you to be signed in.'
              : 'Recording a filing needs you to be signed in.'),
        needsSignIn: !actor,
      });
    }
  }

  try {

    switch (action) {
      /* ---- may this caller read this town's reports? (2026-12-24) ----------------------------
         The gate above has already answered; reaching here means yes. Nothing about the supply is
         read or returned. api/build-mor.py forwards a browser's session cookie here before it
         builds or reads a workbook, so the one rule for "who may see reports" stays in this file. */
      case 'report_access': {
        return res.status(200).json({ ok: true, ver: VER, via: reportVia });
      }

      // ---- who am I talking to, and what does this plant look like ---------------------------
      case 'profile': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const today = String(body.date || '').slice(0, 10);
        let done = [];
        if (today) {
          done = await sb(
            `water_readings?supply_id=eq.${p.supply.id}&reading_date=eq.${today}&superseded_at=is.null&select=entry_point_id,reading_time,operator_initials`
          );
        }
        return res.status(200).json({
          ver: VER,
          supply: {
            wssn: p.supply.wssn, name: p.supply.name, county: p.supply.county,
            classification: p.supply.classification, oic_name: p.supply.oic_name,
            min_free_cl: p.supply.min_free_cl, active: p.supply.active,
            timezone: p.supply.timezone || 'America/Detroit',   // the tablet dates the round by the PLANT's clock
            require_pin: p.supply.require_pin === true,        // part B: the tablet asks for a PIN only when on
          },
          entryPoints: p.entryPoints,
          sites: p.sites,
          operators: p.operators,
          doneToday: done || [],
        });
      }

      // ---- run the arithmetic without storing anything (what the tablet shows live) ----------
      case 'preview': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const ep = p.entryPoints.find((e) => e.id === body.entry_point_id);
        if (!ep) return bad(res, 404, 'unknown entry point');
        const prev = await previousReading(ep, body.reading_date);
        const normals = await plantNormals(ep, body.reading_date);
        const out = derive({
          entryPoint: ep, feeds: ep.feeds, prev, input: body.input || {},
          context: contextFor(p.supply, normals),
        });
        /* `normals` goes back to the tablet so its live derive() runs the same context this route
           did. The page must never compute them itself: the well house and the server would then
           be answering "is this normal" from two different windows of history. */
        return res.status(200).json({ ...out, previous: prev, normals });
      }

      // ---- commit a visit ---------------------------------------------------------------------
      case 'submit_reading': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const ep = p.entryPoints.find((e) => e.id === body.entry_point_id);
        if (!ep) return bad(res, 404, 'unknown entry point');

        /* 2026-11-17 (part B): the operator lookup and the PIN rule now live in `pinCheck()`, shared
           with submit_dist and submit_bacti. With the supply's setting off it does exactly what the
           block below always did (named columns instead of `select=*`, and the PIN compared through
           lib/pin.js against `pin_hash` when present, else the old plain value). */
        const pc = await pinCheck({ req, p, body, action, codeOk, wssn, actor });
        if (pc.stop) return res.status(pc.stop.status).json(pc.stop.body);
        const operator = pc.operator || null;
        {
          /* ⛔ THE FIELD ROUND NO LONGER ASKS FOR A PIN (Keith 2026-08-19: "each inspector should
             just need to add their initials one time before submitting"), so one must not be
             demanded here either. This line would otherwise have broken the product for exactly
             one person — MICHELLE, the Operator-In-Charge, because she is the only operator with a
             PIN on file. Every round she walked would have 403'd while JD's and SD's went through,
             since a null PIN was never enforced.
             Her stored PIN is deliberately NOT deleted: it is the beginning of a real identity for
             the OIC environment, where it belongs. What is asserted at a well house is who says
             they took the reading — the same guarantee the paper's "Done by" column gives — and
             what makes the record trustworthy is her review and signature under 1976 PA 399.
             A PIN is still honoured when one is actually supplied, so a caller that wants to prove
             identity still can. (2026-11-17: and a supply may now turn PINs on — see pinCheck.) */
        }

        const date = String(body.reading_date || '').slice(0, 10);
        if (!isIsoDate(date)) return bad(res, 400, 'reading_date required (YYYY-MM-DD)');
        { const pe = periodErr(body, date); if (pe) return res.status(422).json({ error: 'validation', errors: [pe] }); }
        { const fe = futureErr(p.supply, date, 'reading_date'); if (fe) return res.status(422).json({ error: 'validation', errors: [fe] }); }

        /* ⛔ DERIVE, THEN WRITE UNDER AN ADJACENCY CHECK, AND RE-DERIVE IF THE GRAPH MOVED
           (Codex finding 2, Critical, 2026-09-11). Everything below is computed from the live
           reading before this date and the live reading after it. Two submits for one well that
           both plan before either commits — a slow tablet on a weak signal, or a backfill script
           racing the crew — would both derive against the same predecessor and both insert,
           storing intervals that sum to more than the meter moved. The transaction was atomic and
           the numbers were wrong. So the function is now told WHICH rows this plan was derived
           against (`p_expected_prev` / `p_expected_next`) and, under a per-well lock, refuses with
           `stale_plan` if they are no longer the neighbours. One retry re-reads everything; a
           second stale answer is reported, never forced. */
        let attempt = 0;
        let officeTried = false;
        while (true) {
        attempt++;
        /* ⛔ THE VERSION IS READ FIRST (R3-1, Critical). Every write to this well through the
           function bumps `write_version` under the well's lock; the function refuses a plan whose
           version has moved. So anything committed to this well between this read and the commit —
           a newer baseline slipped in, a tail appended — is stale_plan, whatever rows it touched.
           Naming rows could not prove that; a version can. */
        const [epv] = await sb(`water_entry_points?id=eq.${ep.id}&select=write_version`);
        const version = epv && epv.write_version != null ? Number(epv.write_version) : 0;
        const prev = await previousReading(ep, date);
        const normals = await plantNormals(ep, date);
        const out = derive({
          entryPoint: ep, feeds: ep.feeds, prev, input: body.input || {},
          context: contextFor(p.supply, normals),
        });
        if (!out.ok) return res.status(422).json({ error: 'validation', errors: out.errors, flags: out.flags });

        // a correction supersedes rather than overwrites — this is a record behind a signed report
        const existing = await sb(
          `water_readings?entry_point_id=eq.${ep.id}&reading_date=eq.${date}&superseded_at=is.null&select=id`
        );
        const supersedes = existing && existing[0];
        // checked on every attempt, so a stale_plan re-plan cannot turn an Add into a replacement
        if (supersedes && body.expect_absent) return res.status(409).json(EXISTS_NOW);
        if (supersedes && !body.correction_reason) {
          return res.status(409).json({ error: 'exists', msg: 'This day is already recorded. Send correction_reason to replace it.' });
        }
        /* ⛔ A CORRECTION REPLACES THE REVISION THE PERSON OPENED, OR NOTHING (R5-1). The editor
           names it (`corrects_id`); if the live row for this well and day is no longer that row —
           another tab corrected it first, or it moved during a re-plan — the save is refused with
           a reload message rather than quietly superseding somebody else's correction. Checked on
           every attempt, so a stale_plan re-plan cannot retarget a form to a newer revision. */
        if (body.corrects_id && (!supersedes || supersedes.id !== body.corrects_id)) {
          return res.status(409).json({
            error: 'target_mismatch', saved: false,
            msg: 'This day was corrected by someone else after you opened it. Reload the page, check the current values, and make your change again.',
          });
        }

        /* ⛔ A CORRECTION KEEPS WHAT IT DID NOT CHANGE (R5-2). The replacement used to be built
           only from what the form sent: the visit time, who read it and the original note went
           null; a feed since retired vanished from the corrected day; an observation the entry
           point no longer records (pressure switched off) was cleared on an old row that held one.
           None of that is a person deciding to blank a value. The stored revision is read and its
           unedited facts carried; the correcting actor and reason are recorded separately. */
        let old = null, oldFeeds = [];
        if (supersedes) {
          const rows = await sb(`water_readings?id=eq.${supersedes.id}&select=*`);
          old = (rows && rows[0]) || null;
          if (old) oldFeeds = (await sb(`water_feed_readings?reading_id=eq.${old.id}&select=*`)) || [];
        }
        const carriedFeeds = [];
        if (old) {
          const OBS = [['pressure_psi', 'records_pressure'], ['temp_f', 'records_temp'], ['tap_free', 'tap_free'],
                       ['tap_total', 'tap_total'], ['tap_ortho', 'tap_ortho'], ['tap_fluoride', 'tap_fluoride']];
          for (const [col, flag] of OBS) {
            // an observation this entry point no longer records is not one the form could show —
            // keep what the row held rather than treating "not rendered" as "cleared"
            if (!ep[flag] && old[col] != null && out.reading[col] == null) out.reading[col] = old[col];
          }
          const active = new Set((ep.feeds || []).map((f) => f.id));
          for (const f of oldFeeds) {
            if (active.has(f.feed_id)) continue;
            const { id, reading_id, created_at, ...rest } = f;   // a retired feed's row, carried verbatim
            carriedFeeds.push(rest);
          }
          if (carriedFeeds.length) {
            out.flags.push({ level: 'info', code: 'retired_feed_carried',
              msg: `${carriedFeeds.length} chemical feed row(s) for a feed no longer in this well's profile were carried unchanged from the corrected revision.`,
              at: new Date().toISOString() });
          }
        }

        /* ⛔ A CORRECTION COULD NEVER BE SAVED (found 2026-08-19 while seeding January–June).
           The old row was superseded AFTER the new one was inserted, so for the length of that
           insert BOTH rows had superseded_at null — and the unique index on
           (entry_point_id, reading_date) is partial exactly on `where superseded_at is null`.
           Every correction therefore died on a 23505 unique violation surfaced as a 500. The
           feature was implemented, documented and reachable, and had never once worked; nothing
           detected it because correcting a day is the one path no smoke test walks.
           The old row is now stood down FIRST. If the insert then fails the correction is put back,
           because a superseded day with nothing replacing it would silently delete a record that
           is behind a report signed under 1976 PA 399. */
        /* ⛔ ONE VISIT IS ONE WRITE (migration 064, 2026-09-02).
           This used to be FOUR PostgREST calls with no transaction between them — supersede,
           insert reading, insert feeds, recompute the next day — and every boundary was somewhere
           the record could be left half-made. Codex measured both halves of that (findings 1 and
           2): a failed feed insert left a live reading carrying pumpage and no chemical usage while
           the complete row it superseded stayed stood down; a half-updated successor ended up with
           chlorine on the new baseline and phosphate on the old one, and build-mor.py copies stored
           values straight into the filing. A compensating rollback in JS narrowed that window; it
           could not close it, because a lambda that dies mid-sequence leaves nobody to compensate.

           `water_submit_reading()` does all four in one transaction and asserts an affected-row
           count on every statement. It performs NO arithmetic — everything below is derived here
           first, by the one derive() both ends import, and handed over as values. Putting the dose
           formula in PL/pgSQL to win atomicity would recreate the exact defect this product exists
           to remove, in the last place anyone would look for it. */
        const chainPlan = await planSuccessorChain(p.supply, ep, date, out.reading, out.feeds, prev)
          .catch((e) => ({ ok: false, blocked: { ok: false, threw: String((e && e.message) || e) } }));

        /* A later visit that cannot be recomputed is refused BEFORE anything is written, rather
           than committed and reported afterwards. The edit has made a following day impossible — a
           meter that now runs backwards, say — and writing this day anyway would leave the month
           inconsistent in a way only a person can resolve. */
        if (chainPlan.ok === false) {
          const successor = chainPlan.blocked || {};
          return res.status(409).json({
            error: 'successor_blocked', saved: false,
            msg: `Saving this day would make ${successor.date ? usDate(successor.date) : 'a day after it'} impossible to recompute, so nothing was written. `
               + `That day has to be corrected first.`,
            successor,
          });
        }
        const successors = chainPlan.plans;

        let result;
        try {
          result = await sb('rpc/water_submit_reading', {
            method: 'POST',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({
              p_supersedes: supersedes ? supersedes.id : null,
              p_reading: {
                supply_id: p.supply.id,
                entry_point_id: ep.id,
                reading_date: date,
                // unedited context survives a correction (R5-2): the old row's values where the
                // request carries none
                reading_time: body.reading_time || (old ? old.reading_time : null) || null,
                /* WF-10a (2026-12-17): the office editor resends the initials it showed and no id.
                   Unchanged initials are the same reader, so the stored operator_id is kept;
                   initials that CHANGED name a different reader and still clear it. Recording WHICH
                   office user made the correction needs a migration and is not done here. */
                operator_id: operator ? operator.id
                  : (body.operator_initials
                      ? (old && old.operator_initials != null
                          && String(body.operator_initials).trim() === String(old.operator_initials).trim() ? old.operator_id : null)
                      : (old ? old.operator_id : null)),
                operator_initials: operator ? operator.initials : (body.operator_initials || (old ? old.operator_initials : null) || null),
                ...out.reading,
                notes: body.notes || (old ? old.notes : null) || null,
                flags: out.flags,
                source: body.source === 'backfill' ? 'backfill' : 'tablet',
                corrects: supersedes ? supersedes.id : null,
                correction_reason: body.correction_reason || null,
              },
              // `kind` is derive()'s label for the caller, not a column. The function REFUSES any
              // key that is not a real column rather than dropping it silently, so it must go.
              p_feeds: [...out.feeds.map(({ kind, ...f }) => f), ...carriedFeeds],
              // every later visit this write changes, each already recomputed here
              p_successors: successors.map((s) => ({ id: s.id, date: s.date, reading: s.reading, feeds: s.feeds, flags: s.flags })),
              // the graph this plan was derived against; the function refuses if it has moved
              p_expected_prev: prev ? prev.id : null,
              p_depends_on: prev ? prev.sources : [],
              // office-authorised callers may write into a filed month; the function checks the
              // rest under the supply lock, so a filing cannot land between the gate and the commit
              p_office: Boolean(codeOk || (actor && (actor.role === 'admin' || actor.water_wssn === wssn))),
              p_check_adjacency: true,
              p_expected_version: version,
            }),
          });
        } catch (e) {
          const detail = String((e && e.message) || e);
          if (/stale_plan/.test(detail) && attempt < 3) continue;   // re-read, re-derive, twice
          if (/filed_period/.test(detail)) {
            /* The gate above only resolves a session when the target or immediate successor month
               is filed. A later visit in the chain can sit under a filing the gate never looked at
               — and a signed-in OIC adding a missing day must not be told to sign in (R3-6). Resolve
               the session now and, if it is enrolled for this supply, plan again as office. */
            if (!actor && !officeTried) {
              officeTried = true;
              actor = await signedInUser(req);
              if (actor && (actor.role === 'admin' || actor.water_wssn === wssn)) continue;
            }
            return res.status(403).json({
              error: 'A month this write would change has closed since it was checked (its report has been generated or filed with EGLE). Changing what sits behind that report needs you to be signed in.',
              needsSignIn: !actor, saved: false, detail: detail.slice(0, 200),
            });
          }
          /* The transaction rolled back, so there is nothing to undo and nothing was half-written.
             `saved: false` is what tells the tablet's offline queue this one may be re-sent. */
          return res.status(/stale_plan/.test(detail) ? 409 : 500).json({
            error: /stale_plan/.test(detail) ? 'stale_plan' : 'write_failed', saved: false,
            msg: /stale_plan/.test(detail)
              ? 'Another reading for this well landed while this one was being computed, twice. Nothing was written — try again.'
              : 'Nothing was written — the whole day was rolled back. Try again.',
            detail: detail.slice(0, 300),
          });
        }

        const written = Array.isArray(result) ? result[0] : result;
        return res.status(200).json({
          ok: true, saved: true,
          id: written && written.id, derived: out.reading, feeds: out.feeds, flags: out.flags,
          ...(attempt > 1 ? { replanned: true } : {}),
          ...(supersedes ? { corrected: supersedes.id } : {}),
          ...(successors.length ? { rederived: { id: successors[0].id, date: successors[0].date, ok: true,
                                                 chain: successors.map((s) => s.date) } } : {}),
        });
        }   // while
      }

      // ---- distribution sample -----------------------------------------------------------------
      case 'submit_dist': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        // part B: the supply's PIN setting, before any write (off = no check at all, as before)
        { const pc = await pinCheck({ req, p, body, action, codeOk, wssn, actor }); if (pc.stop) return res.status(pc.stop.status).json(pc.stop.body); }
        const i = body.input || {};
        const nums = {};
        for (const k of ['free', 'total', 'ortho', 'fluoride']) {
          const r = SAMPLE_NUM(i[k], k);
          if (r.err) return res.status(422).json({ error: 'validation', errors: [r.err] });
          nums[k] = r.v;
        }
        const date = String(body.sample_date || '').slice(0, 10);
        if (!isIsoDate(date)) return bad(res, 400, 'sample_date required (YYYY-MM-DD)');
        { const pe = periodErr(body, date); if (pe) return res.status(422).json({ error: 'validation', errors: [pe] }); }
        { const fe = futureErr(p.supply, date, 'sample_date'); if (fe) return res.status(422).json({ error: 'validation', errors: [fe] }); }
        const rs = await resolveSite(p, body, 'distribution');
        if (rs.err) return res.status(422).json({ error: 'validation', errors: [rs.err] });
        const site = rs.site;
        if (site && site.kind && site.kind !== 'distribution') {
          return res.status(422).json({ error: 'validation', errors: [{ field: 'site', msg: `${site.name} is a bacti site on the sampling plan, not a distribution site.` }] });
        }
        const siteName = site ? site.name : String(body.site_name || '').trim();
        const existing = await sb(
          `water_dist_samples?supply_id=eq.${p.supply.id}&site_name=eq.${encodeURIComponent(siteName)}` +
            `&sample_date=eq.${date}&superseded_at=is.null&select=id`
        );
        const supersedes = existing && existing[0];
        if (supersedes && body.expect_absent) return res.status(409).json(EXISTS_NOW);
        if (supersedes && !body.correction_reason) {
          return res.status(409).json({ error: 'exists', msg: 'That site already has a sample on this date.' });
        }
        /* A correction that names the row it replaces must find exactly that row live (R3-2): an
           editor that clicked one sample must not silently supersede a different one. */
        if (body.corrects_id && (!supersedes || supersedes.id !== body.corrects_id)) {
          return res.status(409).json({ error: 'target_mismatch', msg: 'The sample you are correcting is no longer the live sample for that site and date. Reload and try again.' });
        }
        /* ⛔ MERGE FIRST, THEN VALIDATE (Codex round 2, R2-1, High). A correction keeps what the form
           did not send (R1-7) — a field ABSENT from the request is carried from the live row; a field
           sent as null is a deliberate clear. The round-1 fix validated the SUBMITTED subset and merged
           afterwards, so "free 0.80" sent alone passed and then inherited the old total 0.40: an
           impossible pair, stored and filed. Every check below runs on the row that will be written. */
        let oldD = null;
        if (supersedes) { const rr = await sb(`water_dist_samples?id=eq.${supersedes.id}&select=*`); oldD = (rr && rr[0]) || null; }
        const keepD = (k, v) => (v === undefined && oldD ? oldD[k] : v);
        const cand = {
          free: nz(keepD('free', nums.free)), total: nz(keepD('total', nums.total)),
          ortho: nz(keepD('ortho', nums.ortho)), fluoride: nz(keepD('fluoride', nums.fluoride)),
          sample_time: nz(keepD('sample_time', body.sample_time)),
          operator_id: nz(keepD('operator_id', body.operator_id)),
          operator_initials: nz(keepD('operator_initials', body.operator_initials)),
          notes: nz(keepD('notes', body.notes)),
        };
        if (cand.free !== null && cand.total !== null && Number(cand.free) > Number(cand.total)) {
          return res.status(422).json({ error: 'validation', errors: [{ field: 'total', msg: `Free (${cand.free}) cannot exceed total (${cand.total}).` }] });
        }
        const flags = [];
        if (p.supply.min_free_cl != null && cand.free !== null && Number(cand.free) < p.supply.min_free_cl) {
          flags.push({ level: 'warn', code: 'low_free_cl', msg: `Free chlorine ${Number(cand.free).toFixed(2)} mg/L is below ${p.supply.min_free_cl} mg/L.` });
        }
        /* ⛔ SUPERSEDE AND INSERT IN ONE TRANSACTION (Codex finding 7, migration 074). This was a
           PATCH, then an INSERT, then a compensating un-PATCH on error — and a lambda that dies
           between the first two leaves a superseded sample with nothing replacing it, which is a
           deleted sample in a filed month. `water_replace_row` does both or neither. Since 076 the
           function also takes the supply lock and refuses a filed month unless `p_office` (R3-3). */
        let row;
        try {
        row = await sb('rpc/water_replace_row', {
          method: 'POST',
          body: JSON.stringify({
            p_office: Boolean(codeOk || (actor && (actor.role === 'admin' || actor.water_wssn === wssn))),
            p_table: 'water_dist_samples',
            p_old: supersedes ? supersedes.id : null,
            p_row: {
              supply_id: p.supply.id,
              // the plan link survives a correction that did not change the site (R2-4)
              site_id: site ? site.id : (oldD && oldD.site_name === siteName ? oldD.site_id : null),
              site_name: siteName,
              sample_date: date,
              ...cand,
              flags,
              source: body.source === 'backfill' ? 'backfill' : 'tablet',
              correction_reason: body.correction_reason || null,
            },
          }),
        });
        } catch (e) {
          const detail = String((e && e.message) || e);
          if (/filed_period/.test(detail)) {
            return res.status(403).json({ error: 'That month has closed since it was checked (its report has been generated or filed with EGLE). Changing what sits behind that report needs you to be signed in.', needsSignIn: !actor, saved: false });
          }
          throw e;
        }
        return res.status(200).json({ ok: true, id: row && row.id, flags, ...(supersedes ? { corrected: supersedes.id } : {}) });
      }

      // ---- bacteriological sample. The residual is REQUIRED: July 2026's packet reached the
      //      state with no bacti dates and no residuals at all, and nothing stopped it.
      case 'submit_bacti': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        // part B: the supply's PIN setting, before any write (off = no check at all, as before)
        { const pc = await pinCheck({ req, p, body, action, codeOk, wssn, actor }); if (pc.stop) return res.status(pc.stop.status).json(pc.stop.body); }
        const i = body.input || {};
        const bf = SAMPLE_NUM(i.free, 'free'), bt = SAMPLE_NUM(i.total, 'total');
        if (bf.err || bt.err) return res.status(422).json({ error: 'validation', errors: [bf.err || bt.err] });
        const bdate = String(body.collected_date || '').slice(0, 10);
        if (!isIsoDate(bdate)) return bad(res, 400, 'collected_date required (YYYY-MM-DD)');
        { const pe = periodErr(body, bdate); if (pe) return res.status(422).json({ error: 'validation', errors: [pe] }); }
        { const fe = futureErr(p.supply, bdate, 'collected_date'); if (fe) return res.status(422).json({ error: 'validation', errors: [fe] }); }
        /* The kind decides which block of EGLE's Bacti tab a sample lands in — or, for `other`,
           that it lands in neither (Codex finding 3) — and it is part of the sample's IDENTITY: a
           routine and a repeat at the same site on the same day are two rows in two blocks (R2-9).
           The tablet's picker label is "Special / well"; that is `other` here, never a value that
           gets refused. An unknown kind is refused, never defaulted. */
        const kind = ({ special: 'other' })[String(body.sample_kind || 'routine').toLowerCase()]
          || String(body.sample_kind || 'routine').toLowerCase();
        if (!['routine', 'repeat', 'other'].includes(kind)) {
          return res.status(422).json({ error: 'validation', errors: [{ field: 'sample_kind', msg: `sample_kind must be routine, repeat or other (got ${kind}).` }] });
        }
        /* ⛔ A PLAN SITE'S KIND MUST AGREE WITH THE SAMPLE'S KIND (R1-1, High) — and a plan site is a
           plan site however it arrives (R2-2): by id, or by its NAME typed in any case or spacing.
           The generator places a sample by `sample_kind` alone, so "well #3" sent as routine used to
           slip past an id-only check and land in EGLE's routine block. A name the plan does not hold
           is a genuinely unplanned site (a repeat upstream of a positive, say) and is taken as entered. */
        const rs = await resolveSite(p, body, kind === 'other' ? 'bacti_other' : 'bacti_routine');
        if (rs.err) return res.status(422).json({ error: 'validation', errors: [rs.err] });
        const site = rs.site;
        if (site && site.kind) {
          const fits = site.kind === 'bacti_routine' ? (kind === 'routine' || kind === 'repeat')
            : site.kind === 'bacti_other' ? kind === 'other' : false;
          if (!fits) {
            const what = site.kind === 'bacti_other' ? 'a well / raw-water site — record it as Well / raw water'
              : site.kind === 'bacti_routine' ? 'a routine distribution site — record it as Routine or Repeat'
              : 'not a bacti site on the sampling plan';
            return res.status(422).json({ error: 'validation', errors: [{ field: 'sample_kind', msg: `${site.name} is ${what}.` }] });
          }
        }
        const siteName = site ? site.name : String(body.site_name || '').trim();
        /* ⛔ THIS WAS THE ONLY WRITE PATH WITH NO ALREADY-RECORDED GUARD, and it cost five copies
           of every bacti sample in 2026 when the backfill was re-run five times (2026-08-19).
           Same contract as its neighbours: refuse, and say what would replace what. */
        const already = await sb(
          `water_bacti_samples?supply_id=eq.${p.supply.id}&site_name=eq.${encodeURIComponent(siteName)}` +
            `&collected_date=eq.${bdate}&sample_kind=eq.${kind}&superseded_at=is.null&select=id`
        );
        const supersedes = already && already[0];
        if (supersedes && body.expect_absent) return res.status(409).json(EXISTS_NOW);
        /* ⛔ AND IT NEEDED A WAY THROUGH, not only a guard. Keith, 2026-08-26: Michelle sends the
           samples to the lab herself and the RESULTS COME BACK BY EMAIL ABOUT 24 HOURS LATER. A sample
           is routinely recorded before its result exists, so completing the row the next day is the
           normal case, not an amendment of a mistake. */
        if (supersedes && !body.correction_reason) {
          return res.status(409).json({ error: 'exists', msg: 'That site already has a bacti sample on this date. Send correction_reason to replace it.', id: supersedes.id });
        }
        if (body.corrects_id && (!supersedes || supersedes.id !== body.corrects_id)) {
          return res.status(409).json({ error: 'target_mismatch', msg: 'The sample you are correcting is no longer the live sample for that site, date and kind. Reload and try again.' });
        }
        // MERGE FIRST, THEN VALIDATE (R2-1) — see submit_dist
        let oldB = null;
        if (supersedes) { const rr = await sb(`water_bacti_samples?id=eq.${supersedes.id}&select=*`); oldB = (rr && rr[0]) || null; }
        const keepB = (k, v) => (v === undefined && oldB ? oldB[k] : v);
        const cand = {
          free: nz(keepB('free', bf.v)), total: nz(keepB('total', bt.v)),
          collected_time: nz(keepB('collected_time', body.collected_time)),
          operator_id: nz(keepB('operator_id', body.operator_id)),
          /* The supply's lab is a DEFAULT for a new sample that named none — never a value forced over
             a person's deliberate clear on a correction (R2-4). WF-12 (2026-12-17): "named none"
             includes null and blank, not only an omitted field. The tablet sends lab_name: null when
             its Lab box is empty, and that erased the configured lab on every new sample (the state
             form's lab cell then went blank). Server-side, so records already queued benefit. */
          lab_name: oldB ? nz(keepB('lab_name', body.lab_name))
            : (body.lab_name == null || String(body.lab_name).trim() === '' ? (p.supply.lab_name || null) : body.lab_name),
          method: nz(keepB('method', body.method)),
          result: nz(keepB('result', body.result)),
          notes: nz(keepB('notes', body.notes)),
        };
        // A well / raw-water sample carries no distribution residual (Keith, 2026-10-08: "Kind is
        // Well/raw water that dont require those") — the form's Other block leaves them blank.
        if (cand.free === null && kind !== 'other') {
          return res.status(422).json({ error: 'validation', errors: [{ field: 'free', msg: 'A routine or repeat bacti sample needs the free chlorine residual taken with it.' }] });
        }
        if (cand.free !== null && cand.total !== null && Number(cand.free) > Number(cand.total)) {
          return res.status(422).json({ error: 'validation', errors: [{ field: 'total', msg: `Free (${cand.free}) cannot exceed total (${cand.total}).` }] });
        }
        // Supersede + insert in one transaction — see submit_dist (Codex finding 7, migration 074;
        // supply lock + filed-period refusal since 076).
        let row;
        try {
        row = await sb('rpc/water_replace_row', {
          method: 'POST',
          body: JSON.stringify({
            p_office: Boolean(codeOk || (actor && (actor.role === 'admin' || actor.water_wssn === wssn))),
            p_table: 'water_bacti_samples',
            p_old: supersedes ? supersedes.id : null,
            p_row: {
              supply_id: p.supply.id,
              site_id: site ? site.id : (oldB && oldB.site_name === siteName ? oldB.site_id : null),
              site_name: siteName,
              sample_kind: kind,
              collected_date: bdate,
              ...cand,
              correction_reason: body.correction_reason || null,
            },
          }),
        });
        } catch (e) {
          const detail = String((e && e.message) || e);
          if (/filed_period/.test(detail)) {
            return res.status(403).json({ error: 'That month has closed since it was checked (its report has been generated or filed with EGLE). Changing what sits behind that report needs you to be signed in.', needsSignIn: !actor, saved: false });
          }
          throw e;
        }
        return res.status(200).json({ ok: true, id: row && row.id, ...(supersedes ? { corrected: supersedes.id } : {}) });
      }

      // ---- the repository: everything recorded in one month, shaped like the paper sheets -----
      case 'month': {
        let p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const per = periodOf(body);
        if (!per) return bad(res, 400, 'year/month required');
        const { y, m } = per;
        const from = `${y}-${String(m).padStart(2, '0')}-01`;
        const to = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;

        /* ⛔ ONE CONSISTENT READ (Codex 2026-10-08 R1-6 and R2-3, High). The month is assembled from
           several REST reads, and the generator builds the EGLE workbook from exactly this answer. A
           correction committing between two of them could pair a reading's OLD gallons with its NEW
           chemical usage, or one sample table's old rows with the other's new ones. Round 1 bracketed
           the reads with per-well versions plus the newest sample `created_at` — but a timestamp is a
           transaction START time, not a commit order, so a sample change could commit unseen (R2-3).
           Migration 080 gives the supply one counter, `data_version`, bumped INSIDE every transaction
           that writes a reading, a feed row, a sample, a filing or the plant profile. Equal before and
           after = no commit in between. The profile and the filing are now read inside the bracket too.
           Five tries with a short pause, then a refusal — never a mixed answer. */
        const dataVersion = async () => {
          const r = await sb(`water_supplies?id=eq.${p.supply.id}&select=data_version`);
          return r && r[0] ? String(r[0].data_version) : 'missing';
        };
        let readings, feedReadings, dist, bacti, filings, monthEps, consistent = false;
        for (let tryN = 0; tryN < 5 && !consistent; tryN++) {
          if (tryN) await new Promise((ok) => setTimeout(ok, 150 + Math.floor(Math.random() * 250)));
          const before = await dataVersion();
          p = (await loadProfile(wssn)) || p;
          readings = await sb(
            `water_readings?supply_id=eq.${p.supply.id}&reading_date=gte.${from}&reading_date=lt.${to}` +
              `&superseded_at=is.null&select=*&order=reading_date`
          );
          feedReadings = [];
          if (readings.length) {
            const ids = readings.map((r) => r.id).join(',');
            feedReadings = await sb(`water_feed_readings?reading_id=in.(${ids})&select=*`);
          }
          // the definitions those readings point at, retired ones included — inside the bracket
          monthEps = await monthDefinitions(p, readings, feedReadings);
          dist = await sb(
            `water_dist_samples?supply_id=eq.${p.supply.id}&sample_date=gte.${from}&sample_date=lt.${to}` +
              `&superseded_at=is.null&select=*&order=sample_date`
          );
          bacti = await sb(
            `water_bacti_samples?supply_id=eq.${p.supply.id}&collected_date=gte.${from}&collected_date=lt.${to}` +
              `&superseded_at=is.null&select=*&order=collected_date`
          );
          filings = await sb(
            `water_mor_filings?supply_id=eq.${p.supply.id}&report_year=eq.${y}&report_month=eq.${m}` +
              `&superseded_at=is.null&select=*&limit=1`
          );
          consistent = before !== 'missing' && (await dataVersion()) === before;
        }
        if (!consistent) {
          return res.status(503).json({ error: 'busy', msg: 'The records for this month were changing while they were being read. Try again in a moment.' });
        }
        const byReading = {};
        for (const f of feedReadings) (byReading[f.reading_id] ||= []).push(f);
        for (const r of readings) r.feeds = byReading[r.id] || [];

        /* ── the report that actually went to EGLE for this month (read inside the bracket above).
           The `filed` blob is read here and used here; only the card and the diff go over the
           wire, because the page needs the ANSWER ("3 days differ") and not the workbook's cells.
           Computing the diff server-side also keeps it in one place: the page must never grow its
           own copy of this comparison, for the same reason it never recomputes a dose. */
        const filing = filings && filings[0];
        let filedCard = null;
        if (filing) {
          filedCard = filingCard(filing);
          filedCard.diff = diffFiling({
            filed: filing.filed || {}, entryPoints: monthEps, readings, dist, bacti,
          });
        }

        /* Every workbook the product has handed over for this month, newest first (2026-09-11).
           Read soft: a month with no generations is the ordinary state, and the table not existing
           yet on a deployment that beat its migration must not take the OIC's page down. */
        let generations = [];
        try {
          const g = await sb(
            `water_mor_generations?supply_id=eq.${p.supply.id}&report_year=eq.${y}&report_month=eq.${m}&withdrawn_at=is.null` +
              `&select=id,report_year,report_month,generated_at,generated_by,origin,workbook_name,` +
              `workbook_sha256,workbook_bytes,stats,filing_id&order=generated_at.desc&limit=50`
          );
          generations = (g || []).map(generationCard);
        } catch { generations = []; }

        /* Live dismissals of "Needs your attention" items for this month (2026-10-07, migration
           079). Read soft for the same reason as generations: none is the ordinary state. */
        let dismissals = [];
        try {
          dismissals = (await sb(
            `water_attention_dismissals?supply_id=eq.${p.supply.id}&report_year=eq.${y}&report_month=eq.${m}` +
              `&restored_at=is.null&select=item_key,dismissed_at,dismissed_by&order=dismissed_at.desc&limit=500`
          )) || [];
        } catch { dismissals = []; }

        /* ── IS THIS MONTH CLOSED (2026-11-17, part C). The page displays this; it never works it
           out. `closed` is the shared rule's answer (unknown counts as closed, as everywhere), and
           always true when a live filing is on record. `reason` says which half of the rule closed
           it. When it is the generated workbook, `diff` compares what we hold now with what that
           workbook says — the same diffFiling the filed card uses, against the newest live
           generation's stored `filed` blob, which is read here and never sent. */
        /* A rule that could not be READ still counts as closed for every write decision — but the
           page must not then tell the operator-in-charge "Closed — report generated" about a month
           that may have nothing generated. `unknown:true` with `reason:null` says exactly what is
           known: treat it as closed, and say the check could not be made. */
        const ruleState = await monthClosedState(p.supply.id, y, m);
        const ruleUnknown = !filing && ruleState === 'unknown';
        const isClosed = Boolean(filing) || ruleState !== 'open';
        const reason = filing ? 'filed' : (ruleState === 'closed' ? 'generated' : null);
        const newestGen = generations[0] || null;
        let genDiff = null;
        if (reason === 'generated' && newestGen) {
          try {
            const gb = await sb(`water_mor_generations?id=eq.${newestGen.id}&supply_id=eq.${p.supply.id}&select=filed&limit=1`);
            /* compareTaps: this is a workbook the product generated, so its tap cells are the stored
               values verbatim (WF-03). The filed card above keeps it off — a hand-filed month. */
            genDiff = diffFiling({
              filed: (gb && gb[0] && gb[0].filed) || {}, entryPoints: monthEps, readings, dist, bacti, compareTaps: true,
            });
          } catch { genDiff = null; }
        }
        /* Was a report generated AFTER the month ended (migration 108)? Asked from the one SQL rule,
           `water_month_report_ready`, never worked out here. Only a report that counts closes the
           month on the 11th and turns its reminder off; an earlier one is a draft. null = the rule
           could not be read (an older database answers 404) — the page then judges from the dates
           it shows. Closing decisions never depend on this value: they ask `water_month_closed`.
           Generations are newest first by generated_at, so when any workbook counts the newest one
           does, and `generated_at` and `diff` above already name it. */
        let reportReady = null;
        try {
          const rr = await sb(`rpc/water_month_report_ready?p_supply=${encodeURIComponent(p.supply.id)}&p_year=${Number(y)}&p_month=${Number(m)}`);
          reportReady = rr === true ? true : rr === false ? false : null;
        } catch { reportReady = null; }
        const nY = m === 12 ? y + 1 : y, nM = m === 12 ? 1 : m + 1;
        const closed = {
          closed: isClosed,
          reason,
          generated_at: newestGen ? newestGen.generated_at : null,
          closes_on: `${nY}-${String(nM).padStart(2, '0')}-11`,
          report_ready: reportReady,
          diff: genDiff,
          ...(ruleUnknown ? { unknown: true } : {}),
        };

        return res.status(200).json({
          ver: VER, supply: p.supply, entryPoints: monthEps, sites: p.sites,
          year: y, month: m, readings, dist, bacti, filing: filedCard, generations, dismissals, closed,
        });
      }

      // ---- every report this supply has on file ------------------------------------------------
      // ---- dismiss (or restore) one "Needs your attention" item ---------------------------------
      /* Keith, 2026-10-07: the OIC and the office dismiss an item and it drops, greyed, to a
         Dismissed section; it can be restored. Nothing here touches a reading — the item is
         recomputed from the records on every load and this only records that a named person
         looked at it. Append-only: a restore stamps the dismissal, it never deletes it. */
      case 'dismiss_item': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const per = periodOf(body);
        if (!per) return bad(res, 400, 'year/month required');
        const { y, m } = per;
        const key = String(body.item_key || '').trim();
        if (!key || key.length > 300) return bad(res, 400, 'item_key required (1–300 characters)');
        const who = actor ? (actor.name || actor.email) : 'script';
        const keyQ = encodeURIComponent(key);
        if (body.restore) {
          const rows = await sb(
            `water_attention_dismissals?supply_id=eq.${p.supply.id}&item_key=eq.${keyQ}&restored_at=is.null`,
            { method: 'PATCH', headers: { Prefer: 'return=representation' },
              body: JSON.stringify({ restored_at: new Date().toISOString(), restored_by: who }) }
          );
          return res.status(200).json({ ok: true, restored: (rows || []).length });
        }
        // Already dismissed (a double click, or two people at once) is the same answer, not an error.
        const live = await sb(
          `water_attention_dismissals?supply_id=eq.${p.supply.id}&item_key=eq.${keyQ}&restored_at=is.null` +
            `&select=item_key,dismissed_at,dismissed_by&limit=1`
        );
        if (live && live[0]) return res.status(200).json({ ok: true, dismissal: live[0], already: true });
        let row;
        try {
          row = await sb('water_attention_dismissals', {
            method: 'POST', headers: { Prefer: 'return=representation' },
            body: JSON.stringify({
              supply_id: p.supply.id, report_year: y, report_month: m, item_key: key,
              item_text: String(body.item_text || '').slice(0, 1000) || null,
              dismissed_by: who, user_id: actor ? actor.id : null,
            }),
          });
        } catch (e) {
          if (/supabase 409/.test(String(e.message))) {
            const again = await sb(`water_attention_dismissals?supply_id=eq.${p.supply.id}&item_key=eq.${keyQ}` +
              `&restored_at=is.null&select=item_key,dismissed_at,dismissed_by&limit=1`);
            return res.status(200).json({ ok: true, dismissal: again && again[0], already: true });
          }
          throw e;
        }
        const d = row && row[0];
        return res.status(200).json({ ok: true,
          dismissal: d ? { item_key: d.item_key, dismissed_at: d.dismissed_at, dismissed_by: d.dismissed_by } : null });
      }

      case 'filings': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const rows = await sb(
          `water_mor_filings?supply_id=eq.${p.supply.id}&superseded_at=is.null` +
            `&select=*&order=report_year.desc,report_month.desc`
        );
        /* `closed_months` (2026-11-17, part C): every month of the year asked for (`year`, default
           the plant's current year) that is closed, and why. A month with a live filing is 'filed'.
           Only a month with a live generated workbook can otherwise be closed, so only those are put
           to the shared rule — never re-derived here. If the generations cannot be read, every month
           of the year up to now is asked instead, so a read failure cannot hide a closed month. */
        const todayP = plantToday(p.supply.timezone);
        const curY = Number(todayP.slice(0, 4)), curM = Number(todayP.slice(5, 7));
        const yq = Number(body.year);
        const cy = Number.isInteger(yq) && yq > 2000 && yq < 2200 ? yq : curY;
        const filedM = new Set((rows || []).filter((f) => Number(f.report_year) === cy).map((f) => Number(f.report_month)));
        let candidates;
        try {
          const g = await sb(`water_mor_generations?supply_id=eq.${p.supply.id}&report_year=eq.${cy}&withdrawn_at=is.null&select=report_month&limit=500`);
          candidates = [...new Set((g || []).map((x) => Number(x.report_month)))];
        } catch {
          const last = cy < curY ? 12 : (cy === curY ? curM : 0);
          candidates = Array.from({ length: last }, (_, k) => k + 1);
        }
        const closedMonths = [...filedM].map((mm) => ({ year: cy, month: mm, reason: 'filed' }));
        for (const mm of candidates) {
          if (!(mm >= 1 && mm <= 12) || filedM.has(mm)) continue;
          if (await monthClosed(p.supply.id, cy, mm)) closedMonths.push({ year: cy, month: mm, reason: 'generated' });
        }
        closedMonths.sort((a, b) => b.month - a.month);
        return res.status(200).json({ ver: VER, filings: (rows || []).map(filingCard), closed_months: closedMonths });
      }

      // ---- hand back the exact workbook that was submitted --------------------------------------
      case 'filing_workbook': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const per = periodOf(body);
        if (!per) return bad(res, 400, 'year/month required');
        const { y, m } = per;
        const rows = await sb(
          `water_mor_filings?supply_id=eq.${p.supply.id}&report_year=eq.${y}&report_month=eq.${m}` +
            `&superseded_at=is.null&select=id,workbook_name,workbook_path,workbook_sha256&limit=1`
        );
        const f = rows && rows[0];
        if (!f) return bad(res, 404, 'no filing on record for that month');
        if (!f.workbook_path) return bad(res, 404, 'that filing was recorded without its workbook');
        const url = await signWorkbook(f.workbook_path, 900);
        if (!url) return bad(res, 502, 'could not sign the workbook');
        return res.status(200).json({ ok: true, name: f.workbook_name, sha256: f.workbook_sha256, url, expires_in: 900 });
      }

      /* ---- record that a workbook was handed over (2026-09-11) ------------------------------------
         Called by api/build-mor.py after every fill, server-to-server with the ops code — never by
         the page, so a script or a curl that generates a month leaves the same trace the button
         does. The browser's session cookie is forwarded by the Python route, which is why `actor`
         can be resolved here: the row names the signed-in person when there is one and says
         nothing when there is not, rather than trusting a name the caller asserts.
         Admin-gated (the code, or an admin sign-in): this is an assertion about the record,
         written by the product about itself. Nobody at the village holds the code, and nobody at
         the village should be able to write "generated by Michelle" into the log by hand. */
      case 'record_generation': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const per = periodOf(body);
        if (!per) return bad(res, 400, 'year/month required');
        const { y, m } = per;
        const dec = decodeWorkbook(body.workbook_b64);
        if (dec.err) return bad(res, 400, dec.err.replace('the filing IS the file', 'a generation IS the file'));
        const bytes = dec.bytes;
        const sha = crypto.createHash('sha256').update(bytes).digest('hex');
        /* Under its own prefix so a generated draft can never be mistaken for a filed workbook by
           anyone reading the bucket, and content-hashed so regenerating an unchanged month costs
           one 409 rather than a second copy. */
        // the supply's stored WSSN, not the request's string (same value — matched by eq — but DB-sourced)
        const path = `${encodeURIComponent(p.supply.wssn)}/generated/${y}-${String(m).padStart(2, '0')}-${sha.slice(0, 8)}.xls`;
        const up = await putWorkbook(path, bytes);
        if (!up.ok) return bad(res, 502, `could not store the workbook (${up.status}): ${up.msg}`);
        const who = actor ? (actor.name || actor.email) : null;
        const ins = await sb('water_mor_generations', {
          method: 'POST', headers: { Prefer: 'return=representation' },
          body: JSON.stringify([{
            supply_id: p.supply.id, report_year: y, report_month: m,
            generated_by: who, user_id: actor ? actor.id : null,
            origin: body.origin === 'script' ? 'script' : 'review',
            workbook_name: String(body.workbook_name || `${y}-${String(m).padStart(2, '0')}.xls`),
            workbook_bucket: MOR_BUCKET, workbook_path: path, workbook_sha256: sha, workbook_bytes: bytes.length,
            stats: body.stats && typeof body.stats === 'object' ? body.stats : {},
            filed: body.filed && typeof body.filed === 'object' ? body.filed : {},
          }]),
        });
        return res.status(200).json({ ok: true, id: ins[0].id, sha256: sha, generated_by: who, generated_at: ins[0].generated_at });
      }

      // ---- hand back a workbook the product generated ----------------------------------------
      /* ---- withdraw a generated workbook from the month's list (Keith, 2026-10-08: "allow the user to
         delete a workbook if they generate multiple for a month"). Withdrawn, never deleted (migration
         081): the row, bytes and hash stay as the audit trail; the list stops showing it. A generation a
         filing was recorded from cannot be withdrawn — that is the record of what went to the State. */
      case 'withdraw_generation': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const id = String(body.generation_id || '');
        if (!isUuid(id)) return bad(res, 400, 'generation_id required');
        /* ⛔ THE LAST WORKBOOK OF A MONTH CLOSED BY GENERATION STAYS (2026-11-17, part C; since
           migration 108 "last" counts only workbooks made after the month ended, so an early draft
           can always be removed and never keeps the last real report on the list). That
           workbook is what closed the month; withdrawing it would quietly reopen a period whose
           report has gone out. Another live workbook for the month, a live filing, or a month the
           rule says is still open — any of those, and the withdrawal goes ahead.
           ⛔ ONE DATABASE CALL (review finding NT-2, migration 101). The check and the withdrawal are
           `rpc/water_withdraw_generation`, under the same supply lock the write functions take, so
           two tabs withdrawing the month's last two workbooks at once cannot both pass the check.
           A failed call is reported as a failure — nothing is assumed withdrawn. */
        const who = actor ? (actor.name || actor.email) : 'script';
        let w = null;
        try {
          w = await sb('rpc/water_withdraw_generation', {
            method: 'POST',
            body: JSON.stringify({ p_supply: p.supply.id, p_generation: id, p_by: who,
                                   p_reason: String(body.reason || '').slice(0, 300) || null }),
          });
        } catch { return res.status(502).json({ error: 'could not remove the workbook; nothing was changed. Try again.' }); }
        switch (w && typeof w === 'object' ? w.result : null) {
          case 'withdrawn': return res.status(200).json({ ok: true });
          case 'already': return res.status(200).json({ ok: true, already: true });
          case 'not_found': return bad(res, 404, 'no such workbook for this supply');
          case 'filed': return res.status(409).json({ error: 'filed', msg: 'That workbook is the one recorded as filed with EGLE, so it stays on the list.' });
          case 'closed': return res.status(409).json({ error: 'closed', msg: 'That month is closed, and this is the only workbook made after the month ended, so it stays on the list.' });
          default: return res.status(502).json({ error: 'could not remove the workbook; nothing was changed. Try again.' });
        }
      }

      case 'generation_workbook': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const id = String(body.generation_id || '');
        if (!isUuid(id)) return bad(res, 400, 'generation_id required');
        const rows = await sb(
          `water_mor_generations?id=eq.${id}&supply_id=eq.${p.supply.id}` +
            `&select=id,workbook_name,workbook_path,workbook_sha256&limit=1`
        );
        const g = rows && rows[0];
        if (!g) return bad(res, 404, 'no such generation for this supply');
        const url = await signWorkbook(g.workbook_path, 900);
        if (!url) return bad(res, 502, 'could not sign the workbook');
        return res.status(200).json({ ok: true, name: g.workbook_name, sha256: g.workbook_sha256, url, expires_in: 900 });
      }

      /* ---- record that a month was filed --------------------------------------------------------
         Keith, 2026-08-20: *"why are we not showing EGLE report that she filed the old way"*. This
         is the door those seven workbooks come in through.

         AND, SINCE 2026-09-11, THE DOOR THE OIC USES FROM THE PAGE. Two shapes:
           * `workbook_b64` — the file she actually sent, uploaded back. The page has already run
             it through build-mor's `extract`, so `cover` and `filed` arrive read from its cells.
           * `generation_id` and no bytes — she sent the generated file as it was. The product
             holds those bytes and what they say, so nothing is re-uploaded; the date and the
             comments come from the form, because the generated Cover has neither.
         Either way `generation_id` links the generation to the filing it became, so the panel can
         tell one story instead of two.

         Two properties matter more than anything else here:
         1. RE-RUNNING IS FREE AND SAFE. The path in storage carries the content hash, and a request
            whose bytes already match the live filing returns `unchanged` without writing. The bacti
            table learned this the expensive way — it was the one write path with no already-recorded
            guard and a re-run put five copies of every 2026 sample in the compliance record.
         2. AN AMENDED MOR SUPERSEDES, IT DOES NOT OVERWRITE. Different bytes for a month already on
            file are refused unless a `correction_reason` is supplied, and then the old row is stood
            down FIRST (the partial unique index is on `where superseded_at is null`) and put back if
            the insert fails. Both workbooks stay in storage under their own hashes, because "what
            did we send, and when" has to stay answerable for the version that was actually sent. */
      case 'record_filing': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const per = periodOf(body);
        if (!per) return bad(res, 400, 'year/month required');
        const { y, m } = per;

        /* The generation this filing came from, if any. Must be this supply's and this month's —
           a filing for August recorded against July's generation would be a lie in both rows. */
        let gen = null;
        if (body.generation_id) {
          const gid = String(body.generation_id);
          if (!isUuid(gid)) return bad(res, 400, 'generation_id is not an id');
          const rows = await sb(
            `water_mor_generations?id=eq.${gid}&supply_id=eq.${p.supply.id}&select=*&limit=1`
          );
          gen = rows && rows[0];
          if (!gen) return bad(res, 404, 'no such generation for this supply');
          if (gen.report_year !== y || gen.report_month !== m) {
            return bad(res, 400, `that generation is ${gen.report_year}-${String(gen.report_month).padStart(2, '0')}, not ${y}-${String(m).padStart(2, '0')}`);
          }
        }
        if (!body.workbook_b64 && !gen) return bad(res, 400, 'workbook_b64 required — the filing IS the file');

        /* ⛔ AN UPLOADED WORKBOOK IS READ HERE, SERVER-SIDE, AND CHECKED AGAINST THE PERIOD IT IS
           BEING RECORDED FOR (Codex finding 8, High). The page used to run `extract` itself and
           hand back `filed` and `cover` as facts; the route trusted them, checked the generation's
           supply/month, and never looked at the bytes. So a valid August generation id plus July's
           workbook — or another supply's — recorded July's cells as an August product filing. Now
           the bytes go to the extractor from here, and the Cover's WSSN, month and year must match
           the supply and period or the filing is refused. A backfill script authenticating with
           the ops code may still supply `filed` it extracted itself (that is how the seven 2026
           workbooks arrived); a person's upload is always read here. */
        const MONTH_NAMES = ['', 'january', 'february', 'march', 'april', 'may', 'june', 'july',
                             'august', 'september', 'october', 'november', 'december'];
        /* THE COVER MUST NAME THIS SUPPLY AND THIS PERIOD — for an upload AND for a filing recorded
           from a stored generation (Codex 2026-11-17, finding 5). The generation path used to skip
           this entirely, trusting the row's year/month columns over what the workbook itself says.
           One check, both paths. WSSNs compare as numbers-in-text: an Excel cell that lost its
           leading zeros (1310) is still 01310. */
        const wssnKey = (v) => String(v == null ? '' : v).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
        const coverIdentityErr = (cv, what) => {
          cv = cv || {};
          if (cv.wssn && wssnKey(cv.wssn) && wssnKey(cv.wssn) !== wssnKey(wssn)) {
            return { error: 'wrong_supply', msg: `${what} Cover names WSSN ${cv.wssn}, not ${wssn}. It was not recorded.` };
          }
          const mon = String(cv.month_label || '').trim().toLowerCase().slice(0, 3);
          if (mon && !MONTH_NAMES[m].startsWith(mon)) {
            return { error: 'wrong_month', msg: `${what} Cover says ${cv.month_label}, but you are recording ${MONTH_NAMES[m]} ${y}. It was not recorded.` };
          }
          if (cv.year && Number(cv.year) !== y) {
            return { error: 'wrong_year', msg: `${what} Cover says ${cv.year}, but you are recording ${y}. It was not recorded.` };
          }
          /* ALL THREE identifiers, not "none conflicts" (R2-4): a Cover with a blank WSSN and a
             blank month but the right year is not evidence that these bytes are this supply's
             report for this period. */
          if (!wssnKey(cv.wssn) || !mon || !cv.year) {
            return { error: 'unidentified', msg: `${what} Cover does not name all of WSSN, reporting month and year (found WSSN ${cv.wssn || '—'}, month ${cv.month_label || '—'}, year ${cv.year || '—'}), so it cannot be tied to this period. It was not recorded.` };
          }
          return null;
        };
        let bytes, extracted = null;
        if (body.workbook_b64) {
          const dec = decodeWorkbook(body.workbook_b64);
          if (dec.err) return bad(res, 400, dec.err);
          bytes = dec.bytes;
          const scriptSupplied = codeOk && !gen && body.filed && typeof body.filed === 'object' && Object.keys(body.filed).length;
          if (scriptSupplied) {
            /* The script's envelope carries its Cover SEPARATELY (`body.cover`) from the rest of
               the extraction (`body.filed`). Normalise to one shape here, or the historical
               certification line and recipient are dropped and today's profile substituted (R2-3). */
            extracted = { ...body.filed, cover: { ...(body.filed.cover || {}), ...(body.cover || {}) } };
          } else {
            let j;
            try {
              /* Since 2026-12-24 `extract` needs a credential like every report read. This is one
                 server asking another, so it presents the ops code; the caller's session cookie (only
                 that one) rides along as well, so the read still passes when the code is not set. */
              const extractHeaders = { 'Content-Type': 'application/json' };
              const sessionCookie = (String((req.headers && req.headers.cookie) || '').match(/(?:^|;\s*)(cs_session=[^;]+)/) || [])[1];
              if (sessionCookie) extractHeaders.Cookie = sessionCookie;
              const r = await fetch(`${MOR_ORIGIN}/api/build-mor`, {
                method: 'POST', headers: extractHeaders,
                body: JSON.stringify({ action: 'extract', wssn: p.supply.wssn, code: OPS_CODE || undefined,
                                       workbook_b64: bytes.toString('base64'), year: y, month: m }),
                signal: AbortSignal.timeout(25000),
              });
              j = await r.json().catch(() => ({}));
              if (!r.ok) return bad(res, 422, `the uploaded workbook could not be read: ${j.error || `HTTP ${r.status}`}`);
            } catch (e) {
              return bad(res, 502, `the uploaded workbook could not be read (${String((e && e.message) || e).slice(0, 120)}) — nothing was recorded`);
            }
            extracted = j;
            const cv = extracted.cover || {};
            { const ie = coverIdentityErr(cv, "That workbook's"); if (ie) return res.status(409).json(ie); }
            if (cv.submitted_date_unreadable) {
              return res.status(409).json({ error: 'date_unreadable', msg: `That workbook's Cover carries a submission date that could not be read (${cv.submitted_date_unreadable}). Fix the cell and upload again — nothing was recorded.` });
            }
          }
        } else {
          /* No upload: the generated workbook's own Cover, as read by the extractor when it was
             generated (`record_generation` stores it in `filed`). A generation whose read failed
             carries no Cover and is refused as unidentified — re-generate, or upload the file sent. */
          { const ie = coverIdentityErr(gen.filed && gen.filed.cover, "The generated workbook's"); if (ie) return res.status(409).json(ie); }
          bytes = await getWorkbook(gen.workbook_path);
          if (!bytes) return bad(res, 502, 'the generated workbook could not be read back from storage');
        }
        if (!bytes.length) return bad(res, 400, 'workbook_b64 decoded to nothing');
        const sha = crypto.createHash('sha256').update(bytes).digest('hex');

        const existing = await sb(
          `water_mor_filings?supply_id=eq.${p.supply.id}&report_year=eq.${y}&report_month=eq.${m}` +
            `&superseded_at=is.null&select=id,workbook_sha256&limit=1`
        );
        const supersedes = existing && existing[0];
        if (supersedes && supersedes.workbook_sha256 === sha) {
          return res.status(200).json({ ok: true, unchanged: true, id: supersedes.id, sha256: sha });
        }
        /* ⛔ THE SCRIPT PATH NAMES ITS PERIOD TOO (2026-12-17, review WF-05). The history import
           (`scripts/file-mor-submittals.py`, ops code) supplies the extraction it made itself and was
           the one path that skipped the Cover identity check: a July workbook renamed "August" was
           extracted as August with only a note, and recorded as August's filing. The same check as an
           upload now runs on the Cover this filing will store (the script's Cover merged in above) —
           WSSN, month and year must all be present and must match. A blank WSSN, month or year is
           refused as `unidentified`; a different one as wrong_supply / wrong_month / wrong_year.
           It runs AFTER the unchanged answer on purpose: re-sending the exact bytes already on record
           for this month writes nothing and still answers `unchanged`, as every re-run of the import
           has since 2026-08-20. It runs BEFORE the storage upload and the replace, so a refusal leaves
           nothing behind and replaces nothing. */
        if (extracted && codeOk && !gen && body.filed && typeof body.filed === 'object' && Object.keys(body.filed).length) {
          const ie = coverIdentityErr(extracted.cover, "That workbook's");
          if (ie) return res.status(409).json(ie);
        }
        if (supersedes && !body.correction_reason) {
          return res.status(409).json({
            error: 'exists',
            msg: `${y}-${String(m).padStart(2, '0')} is already recorded as filed, with different bytes. Send correction_reason to record an amended report.`,
            id: supersedes.id,
          });
        }

        const path = `${encodeURIComponent(p.supply.wssn)}/${y}-${String(m).padStart(2, '0')}-${sha.slice(0, 8)}.xls`;

        /* WHAT THE WORKBOOK SAYS is whatever was read out of the bytes being recorded — by the
           extractor just now for an upload, by the same extractor at generation time for a filing
           recorded from a generation. Never from the page.
           THE COVER FACTS. Upload: the Cover's own cells, with the typed date/comments filling only
           what the Cover left blank — and a typed date that CONTRADICTS a dated Cover is refused,
           not silently overruled either way. No upload: the generated Cover carries no date, no
           comments; date and comments come from the form. `signed_by` is the name on the form's
           certification line — pre-printed with the OIC's name on this template, so it is the
           NAME ON THE LINE, never proof of a signature (finding 8). The fact that she signed and
           sent it is an attestation the signed-in person makes (`cover.attested`), required for a
           filing recorded from the page and stored in `notes` under her own `recorded_by`. */
        const typed = body.cover || {};
        const cv = (extracted && extracted.cover) || {};
        const isPersonFiling = Boolean(actor) && !(codeOk && !gen);
        if (isPersonFiling && typed.attested !== true) {
          return res.status(422).json({ error: 'validation', errors: [{ field: 'attested',
            msg: 'Recording a filing means stating that the report was signed and sent. Tick the attestation.' }] });
        }
        const attestation = isPersonFiling
          ? `Signed and sent to EGLE — attested by ${actor.name || actor.email} on ${new Date().toISOString().slice(0, 10)}.` : null;
        if (extracted && !(codeOk && !gen) && cv.submitted_date && typed.submitted_date
            && String(cv.submitted_date).slice(0, 10) !== String(typed.submitted_date).slice(0, 10)) {
          return res.status(409).json({
            error: 'date_conflict',
            msg: `The workbook's Cover says it was submitted ${usDate(cv.submitted_date)}, but you entered ${usDate(typed.submitted_date)}. Fix one of them — nothing was recorded.`,
            cover_date: cv.submitted_date, typed_date: typed.submitted_date,
          });
        }
        const genCover = (gen && gen.filed && gen.filed.cover) || {};
        const cover = extracted
          ? { ...cv,
              submitted_date: cv.submitted_date || typed.submitted_date || null,
              comments: cv.comments || typed.comments || null,
              signed_by: cv.signed_by || null,
              oic_cert: cv.oic_cert || p.supply.oic_cert || null,
              submitted_to: cv.submitted_to || p.supply.report_to_email || null }
          : { submitted_date: typed.submitted_date || null,
              comments: typed.comments || null,
              signed_by: genCover.signed_by || null,          // the name on the generated form's line
              oic_cert: genCover.oic_cert || p.supply.oic_cert || null,
              submitted_to: genCover.submitted_to || p.supply.report_to_email || null };
        const filed = extracted ? extracted : ((gen && gen.filed) || {});
        const extractNotes = (extracted && Array.isArray(extracted.notes) && extracted.notes.length)
          ? extracted.notes.join(' ') : null;
        const summary = {
          pumpage_days: Object.keys(filed.pumpage || {}).length,
          entry_points: Object.keys(filed.entry_points || {}).length,
          distribution: (filed.distribution || []).length,
          bacti: (filed.bacti || []).length,
          bacti_required: filed.bacti_required ?? null,
          lab_name: filed.lab_name ?? null,
        };

        /* The bytes go to storage only once every refusal above has been passed (R2-4): a rejected
           request must not leave an object behind that nothing references. */
        const up = await putWorkbook(path, bytes);
        if (!up.ok) return bad(res, 502, `could not store the workbook (${up.status}): ${up.msg}`);

        /* Supersede and insert in ONE transaction (Codex finding 7, migration 074). A superseded
           filing with nothing replacing it erases the record that a month was ever sent to the
           state; the JS restore that used to guard that could not run if the lambda died between
           the two calls. `water_replace_row` does both or neither. */
        const ins = await sb('rpc/water_replace_row', {
          method: 'POST',
          body: JSON.stringify({
            p_table: 'water_mor_filings',
            p_old: supersedes ? supersedes.id : null,
            p_row: {
              supply_id: p.supply.id,
              report_year: y, report_month: m,
              submitted_date: cover.submitted_date || null,
              signed_by: cover.signed_by || null,
              oic_cert: cover.oic_cert || null,
              submitted_to: cover.submitted_to || null,
              comments: cover.comments || null,
              workbook_name: String(body.workbook_name || (gen && gen.workbook_name) || `${y}-${String(m).padStart(2, '0')}.xls`),
              workbook_bucket: MOR_BUCKET,
              workbook_path: path,
              workbook_sha256: sha,
              workbook_bytes: bytes.length,
              filed,
              filed_summary: summary,
              /* A filing recorded from a generation is a PRODUCT filing whatever the caller says —
                 that is the first value of `source` the product has ever written, and it is what
                 keeps the first report filed from here distinguishable from the seven before it. */
              source: gen ? 'product'
                : (['backfill', 'product', 'import'].includes(body.source) ? body.source : 'backfill'),
              /* Who recorded the filing. A signed-in person wins over anything the caller
                 asserts about itself: the whole point of requiring identity for this action is
                 that the answer stops being self-reported. A script authenticating with the ops
                 code still supplies its own label, because there is no person behind it to name. */
              recorded_by: (actor ? (actor.name || actor.email) : null) || body.recorded_by || null,
              notes: [attestation, body.notes || null, extractNotes].filter(Boolean).join(' ') || null,
              correction_reason: body.correction_reason || null,
            },
          }),
        });
        /* Link the generation to the filing it became. Best-effort: the filing is already on the
           record, and a missing link degrades the panel's story, not the compliance record. */
        if (gen) {
          try {
            await sb(`water_mor_generations?id=eq.${gen.id}`, {
              method: 'PATCH', headers: { Prefer: 'return=minimal' },
              body: JSON.stringify({ filing_id: ins.id }),
            });
          } catch { /* reported nowhere on purpose — see above */ }
        }
        return res.status(200).json({
          ok: true, id: ins.id, sha256: sha, bytes: bytes.length, summary,
          signed_by: cover.signed_by || null,
          ...(gen ? { generation_id: gen.id } : {}),
          ...(supersedes ? { superseded: supersedes.id } : {}),
        });
      }

      // ---- setup: add an operator (gated by the supply access code) ---------------------------
      case 'add_operator': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        if (!/^\d{4}$/.test(String(body.pin || ''))) return bad(res, 400, 'pin must be 4 digits');
        // 2026-11-17 (part B): the PIN is stored hashed in `pin_hash`; the plain column is no longer written
        const ins = await sb('water_operators?select=id,name,initials', {
          method: 'POST', headers: { Prefer: 'return=representation' },
          body: JSON.stringify([{
            supply_id: p.supply.id,
            name: String(body.name || '').trim(),
            initials: String(body.initials || '').trim().toUpperCase(),
            pin_hash: hashPin(String(body.pin)),
            is_oic: Boolean(body.is_oic),
          }]),
        });
        return res.status(200).json({ ok: true, id: ins[0].id, name: ins[0].name, initials: ins[0].initials });
      }

      /* ---- is this operator's PIN right (2026-11-17, part B; open) -------------------------------
         The tablet asks before it sends a queued round on a supply with PINs on. Same check, same
         lockout as a submit — it is `pinVerifyStrict`, not a copy of it. It always checks the PIN
         it is given: an ops code or an office sign-in does not turn a question into a yes. */
      case 'check_pin': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        if (p.supply.require_pin !== true) return res.status(200).json({ ok: true, required: false });
        const r = await pinVerifyStrict(p, body);
        if (r.stop) return res.status(r.stop.status).json(r.stop.body);
        return res.status(200).json({ ok: true });
      }

      /* ---- set or reset one operator's PIN (2026-11-17, part B; owner only — ops code or admin) --
         Stores a hash, clears the failure counter and any lockout, and clears the old plain column
         so no readable PIN is left beside the hash. The PIN is never echoed. */
      case 'set_operator_pin': {
        const p = await loadProfile(wssn);
        if (!p) return bad(res, 404, 'unknown supply');
        const opId = String(body.operator_id || '');
        if (!isUuid(opId)) return bad(res, 400, 'operator_id required');
        const pinTxt = typeof body.pin === 'number' ? String(body.pin) : body.pin;
        if (!isPinFormat(pinTxt)) return bad(res, 400, 'pin must be 4 to 8 digits');
        const upd = await sb(`water_operators?id=eq.${opId}&supply_id=eq.${p.supply.id}&select=id`, {
          method: 'PATCH', headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ pin_hash: hashPin(String(pinTxt)), pin: null, pin_failed_count: 0, pin_locked_until: null }),
        });
        if (!(upd && upd[0])) return bad(res, 404, 'unknown operator');
        return res.status(200).json({ ok: true });
      }

      case 'set_active': {
        await sb(`water_supplies?wssn=eq.${encodeURIComponent(wssn)}`, {
          method: 'PATCH', headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ active: Boolean(body.active) }),
        });
        return res.status(200).json({ ok: true, active: Boolean(body.active) });
      }

      default:
        return bad(res, 400, `unknown action: ${action}`);
    }
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
