// civicscope-water/editor-payload.js — the ONE shape of a well-day the office editor submits.
//
// WHY THIS IS ITS OWN FILE, like derive.js. The OIC's editor (review.html) built its request inline,
// and the 2026-09-11 adversarial review (R4-1) found it had never matched what the API reads:
// feeds went as an ARRAY where derive() indexes an object by feed id, the residuals went as
// `free_cl` / `total_cl` / `ortho` where the API reads `tap_free` / `tap_total` / `tap_ortho`, and
// pressure, temperature, fluoride and direct-usage pounds were dropped. A pumping edit was refused
// for "missing" tank levels that were filled in; an idle-day edit could SAVE, replacing recorded
// observations with nulls. The tablet had the right shape all along; the editor had a second copy.
//
// So the shape lives here, imported by the page AND by scripts/verify-water-write-path.mjs, which
// drives a payload built by this exact function through the real handler. It is served publicly,
// like derive.js; there is nothing secret in it.
//
// ⛔ NUMBERS TRAVEL AS THE TEXT THAT WAS TYPED (2026-11-17, Codex R1-1). `readingPayload` used to
// run every field through Number(): "abc" became NaN, JSON turned NaN into null, and the server read
// null as an intentionally blank observation — a correction that typed "abc" over a recorded
// residual SAVED and cleared it; "0x10" and "1e3" arrived as ordinary numbers. Every numeric field
// now goes as its trimmed text (null when empty), so derive() on the server applies its plain-decimal
// rule to exactly what the person typed. `numericError` is the same rule, for the page to refuse
// before anything is sent.
//
// A feed flagged `active:false` (retired; the month's definitions carry it) is shown READ-ONLY and
// never sent: the server derives active feeds only and carries a retired feed's stored row as it was,
// so an edit to it would be reported as saved and silently ignored (R1-2).

/* The editable fields of a well-day, in the order the form shows them. Only OBSERVED values:
   meter, each feed's tank level and refill-to (or its direct usage, for a feed with no tank),
   the plant tap, and pressure / temperature where this entry point records them.
   `row` is the stored reading (with `feeds`) when editing, null when adding. */
/* Fields that are text, not numbers. Everything else the form carries is numeric. */
export const TEXT_FIELDS = new Set(['reading_time', 'operator_initials']);

export function readingFields(ep, row) {
  const out = [
    { k: 'meter_reading', label: 'Meter', v: row ? row.meter_reading : '' },
    // context the record carries and a correction must not lose (R5-2): shown, editable, preserved
    { k: 'reading_time', label: 'Time (HH:MM)', v: row ? (row.reading_time || '').slice(0, 5) : '', text: true },
    { k: 'operator_initials', label: 'Read by (initials)', v: row ? row.operator_initials : '', text: true },
  ];
  for (const fd of (ep && ep.feeds) || []) {
    const fr = row ? ((row.feeds || []).find((x) => x.feed_id === fd.id) || {}) : {};
    const name = fd.product_name || fd.kind;
    // a retired feed (active:false) is shown, labelled, and READ-ONLY — the server would ignore an edit
    const ro = fd.active === false ? { readonly: true } : {};
    const tag = fd.active === false ? ' (retired)' : '';
    if (fd.tank_tracked === false) {
      out.push({ k: `feed:${fd.id}:solution_lbs`, label: `${name} used (lbs)${tag}`, v: fr.solution_lbs, ...ro });
    } else {
      out.push({ k: `feed:${fd.id}:tank_level`, label: `${name} tank${tag}`, v: fr.tank_level, ...ro });
      out.push({ k: `feed:${fd.id}:refill_to`, label: `${name} refill to${tag}`, v: fr.refill_to, ...ro });
    }
  }
  if (!ep || ep.tap_free !== false)  out.push({ k: 'tap_free',  label: 'Tap free',  v: row ? row.tap_free : '' });
  if (!ep || ep.tap_total !== false) out.push({ k: 'tap_total', label: 'Tap total', v: row ? row.tap_total : '' });
  if (!ep || ep.tap_ortho !== false) out.push({ k: 'tap_ortho', label: 'Tap PO4',   v: row ? row.tap_ortho : '' });
  if (ep && ep.tap_fluoride)       out.push({ k: 'tap_fluoride', label: 'Tap fluoride', v: row ? row.tap_fluoride : '' });
  if (ep && ep.records_pressure)   out.push({ k: 'pressure_psi', label: 'Pressure (psi)', v: row ? row.pressure_psi : '' });
  if (ep && ep.records_temp)       out.push({ k: 'temp_f',       label: 'Temp (°F)',      v: row ? row.temp_f : '' });
  return out;
}

/* The request the API reads, built from the form's values (a map of field key → string or null).
   `feeds` is an OBJECT keyed by feed id — derive() reads `input.feeds[f.id]` — and every
   observation the form carried is present, so an edit never drops what it did not change.
   ⛔ `corrects_id` PINS THE REVISION SHE OPENED (R5-1). Two office tabs on one day: the second to
   save used to supersede whatever was live by then, silently discarding the first's correction.
   The server refuses (`target_mismatch`) when the live row is no longer the one this form was
   built from — on the first attempt and on every re-plan. */
/* The plain-decimal rule derive() applies, for the page to check BEFORE sending (R1-1): blank is
   blank; otherwise an optional leading minus, digits, at most one point; finite after conversion
   (a 400-digit decimal matches the pattern and converts to Infinity); non-negative except
   temperature. Returns the message to show, or null when the value is acceptable. */
const PLAIN_DECIMAL = /^-?(?:\d+\.?\d*|\.\d+)$/;
export function numericError(k, v, label = k) {
  if (v == null) return null;
  const t = String(v).trim();
  if (t === '') return null;
  const n = PLAIN_DECIMAL.test(t) ? Number(t) : NaN;
  if (!Number.isFinite(n)) return `${label} "${t.slice(0, 20)}" is not a number. Type digits and one decimal point only.`;
  if (n < 0 && k !== 'temp_f') return `${label} cannot be negative (you typed ${t}).`;
  return null;
}

export function readingPayload({ wssn, date, ep, vals, why, row = null, source = 'backfill' }) {
  // numeric fields travel as the TEXT typed (trimmed), null when empty — never through Number() (R1-1)
  const raw = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
  const txt = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
  const retired = new Set(((ep && ep.feeds) || []).filter((f) => f.active === false).map((f) => f.id));
  const input = { feeds: {} };
  const top = {};
  for (const [k, v] of Object.entries(vals || {})) {
    if (k.startsWith('feed:')) {
      const [, id, which] = k.split(':');
      if (retired.has(id)) continue;   // read-only: never sent as an edit (R1-2)
      (input.feeds[id] ||= {})[which] = raw(v);
    } else if (TEXT_FIELDS.has(k)) {
      top[k] = txt(v);            // reading_time / operator_initials ride at the top level, as the API reads them
    } else {
      input[k] = raw(v);
    }
  }
  return {
    action: 'submit_reading', wssn, reading_date: date,
    entry_point_id: ep ? ep.id : undefined,
    ...top,
    input, source,
    corrects_id: row && row.id ? row.id : undefined,
    correction_reason: why || null,
  };
}

/* ── SAMPLES (2026-12-17, review WF-13) ───────────────────────────────────────────────────────────
   The office editor's distribution and bacti requests now live here too, so the write-path gate drives
   the page's own request through the real handler (the same discipline as readingPayload).

   ⛔ A SITE NAME CAN BELONG TO TWO PLAN SITES. Setup allows "Hall" as both a distribution site and a
   routine bacti site. The page used to resolve the typed name against the FIRST plan site of ANY kind,
   so one of the two kinds got the other's id (and was refused), and a correction sent no id at all, so
   the server saw two matches and refused it as ambiguous — a pending tablet sample at that site could
   not be completed from the office. Now:
     - a NEW sample resolves the typed name within the kind it is (distribution / routine-or-repeat
       bacti / well or raw water);
     - a CORRECTION sends the stored row's site_id — unless the person changed the site name, in which
       case the new name wins and is resolved like a new sample's.
   A name with no plan site of the right kind sends no id, exactly as before, and the server decides
   (a single plan site of another kind is still refused there; an unplanned name is taken as typed). */

// "Well 1" and "Well #1" are the same site — the rule the page and the server already share
export const normName = (t) => String(t == null ? '' : t).replace(/#/g, ' ').trim().replace(/\s+/g, ' ').toLowerCase();

/* The plan kind a sample belongs to: `kind` is the editor's 'dist' | 'bacti'; `sampleKind` the bacti
   kind ('routine' | 'repeat' | 'other'). */
export const planKindOf = (kind, sampleKind) => (kind === 'dist' ? 'distribution'
  : String(sampleKind || 'routine') === 'other' ? 'bacti_other' : 'bacti_routine');

/* The active plan site of kind `want` whose name matches, or null. With two of the same kind and name
   the first is taken, which is what the page always did. */
export function planSiteFor(sites, name, want) {
  const n = normName(name);
  if (!n) return null;
  return (sites || []).find((x) => x.active !== false && x.kind === want && normName(x.name) === n) || null;
}

/* For a NEW bacti sample: the sentence to show when the typed name is a plan site of ANOTHER kind (the
   other bacti kind, or a distribution site) and of no site of this kind — else null. A name shared with
   a site of the right kind is fine (WF-13). The live page refused every cross-kind name; this keeps that,
   with a plain sentence for a distribution site. */
export function bactiSiteKindError(sites, name, sampleKind) {
  const want = planKindOf('bacti', sampleKind);
  if (planSiteFor(sites, name, want)) return null;
  const other = (sites || []).find((x) => x.active !== false && normName(x.name) === normName(name) && x.kind !== want);
  if (!other) return null;
  if (other.kind === 'bacti_other') return `${other.name} is a well / raw-water site — set Kind to "Well / raw water".`;
  if (other.kind === 'bacti_routine') return `${other.name} is a routine distribution site — set Kind to Routine or Repeat.`;
  return `${other.name} is a distribution site on the sampling plan, not a bacti site. Pick a bacti site, or type the name of the place the sample was taken.`;
}

/* The site id a sample request carries.
   A CORRECTION whose site name the person did not change carries the stored row's site id ONLY when an
   ACTIVE plan site still has that id under the SAME name as the stored row. The server finds the live
   row by the site's CURRENT name, so a site renamed or retired since the sample was taken must not be
   sent by id — that answered 409 target_mismatch (page check, 2026-12-17). In every such case, and when
   the id is not on the plan at all, nothing is sent: exactly the request the live page sends today.
   A correction whose name WAS changed, and a new sample, carry the plan site of the right kind for the
   typed name, or nothing when there is none (the field is left out of the request as it always was). */
export function sampleSiteId({ kind, sampleKind, sites, siteName, row }) {
  if (row && normName(siteName) === normName(row.site_name)) {
    const s = row.site_id ? (sites || []).find((x) => x.id === row.site_id) : null;
    return s && s.active !== false && normName(s.name) === normName(row.site_name) ? row.site_id : undefined;
  }
  const ps = planSiteFor(sites, siteName, planKindOf(kind, sampleKind));
  return ps ? ps.id : undefined;
}

/* The request the API reads for an office sample save. `vals` is the form's values (key → trimmed text
   or null); numbers travel as numbers, as they always have on this path. `row` is the stored sample
   being corrected, null for a new one. */
export function samplePayload({ kind, wssn, date, vals, why, row = null, sampleKind = null, sites = [], period = null }) {
  const num = (v) => (v == null ? null : Number(v));
  const site_id = sampleSiteId({ kind, sampleKind, sites, siteName: vals.site_name, row });
  if (kind === 'dist') {
    return { action: 'submit_dist', wssn, sample_date: date,
      site_name: vals.site_name, site_id,
      input: { free: num(vals.free), total: num(vals.total), ortho: num(vals.ortho) },
      // the exact live row this replaces — the server refuses if it is no longer that row (R3-2)
      corrects_id: row ? row.id : undefined,
      expect_absent: row ? undefined : true,
      expected_period: period || undefined,
      correction_reason: why || null };
  }
  // free/total live under `input` for this action — a top-level `free` reads as absent
  return { action: 'submit_bacti', wssn, collected_date: date,
    site_name: vals.site_name, site_id, result: vals.result, lab_name: vals.lab_name,
    // the kind is part of the sample's identity: routine and repeat are two rows on one day (R3-2)
    sample_kind: sampleKind || 'routine',
    corrects_id: row ? row.id : undefined,
    input: { free: num(vals.free), total: num(vals.total) },
    expect_absent: row ? undefined : true,
    expected_period: period || undefined,
    correction_reason: why || null };
}
