import React from "react";
import { useState, useEffect, useCallback } from "react";
import { createClient } from "@supabase/supabase-js";
import ReactDOM from "react-dom";
import { DndContext, DragOverlay, MouseSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, useDroppable, closestCorners, MeasuringStrategy } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import SORTER_SEED from "./librarySorterSeed.json";

// Local date helper — avoids UTC timezone causing wrong date late at night
function localDateStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

const SUPABASE_URL = "https://mhpjmofctkxxjbjjcvwt.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1ocGptb2ZjdGt4eGpiampjdnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzI5MDgyNTAsImV4cCI6MjA4ODQ4NDI1MH0.p4eZQcd0lUlE2D0J8-arRDJqOSEV4TNMmg6vTlSwLvU";
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { realtime: { enabled: false }, global: { fetch: fetch.bind(globalThis) } });

const LIBRARY = {
  "Fingerboard / Hangboard": ["Fingerboard Warmup and Rehab","Fingerboard Warmup","Max Hangs (7s on / 3min off)","Max Hangs (7s on/2min off)","Max Hangs (10 reps/2min off)","3 finger drag max hangs (7s on:2min off)","Repeaters (7s on / 3s off × 6)","One-Arm Deadhangs","Open-Hand Hangs","Half-Crimp Hangs","Recruitment Pulls","Density Hangs","Commercial Bouldering","Tension Board Boulders","Explosive Bodyweight Pull-ups"],
  "Limit Bouldering": ["Limit Boulder Problems (4×20min)","Limit Commercial Boulder Problems -- 1.5 hrs","Project Attempts (3–5 moves)","Flash Attempts","Flash Attempts -- Strength/Power","Bouldering Mileage","Crux Isolation Reps"],
  "Board Climbing (Kilter/Tension)": ["Kilter Board — Power Sets","Tension Board — Project","Tension Board — Limit Problems","Board Warm-Up Laps","Steep Board Endurance","Footwork Focus Sets"],
  "ARC / Endurance": ["ARC Laps (20min continuous)","4×4s","4x4","Endurance Laps","Enduro Triples OR Circuits","4×4s (BACKUP FOR CIRCUITS)","Linked Boulder Circuits","Traverse Laps","Capacity Intervals"],
  "System Board": ["Campus Makeups","System Board — Shoulder Press","System Board — Lock-Off Holds","Foot-Hand Matching Drills","Hip Positioning Drills"],
  "Campus Board": ["Campus Ladders (1-3-5)","Campus Ladders (1-2-3-4-5)","Double Dynos","Campus Touches","Offset Ladders"],
  "Strength (pull-ups, rows, etc.)": ["Weighted Pull-Ups","Weighted Pull-Up Negatives","Weighted Negatives + Explosive Pulls","Weighted Scap Pulls","One-Arm Pull-Up Progressions","Archer Pullups","Half Levers","Hanging Lat Pulls","Seated External Rotation","Incline Bench Press","Bench Press","Dips","Face Pulls","Hammer Curls","Reverse Curls","Cable Lat Pullover","Heavy Wrist Curls","Inverted Rows","Barbell Rows","Dumbbell Rows","Rear Delt Flies","Ring Push-Ups","Shoulder Press"],
  "Core / Antagonist": ["Front Lever Progressions","Dead Bug (3×10)","Hollow Body Holds","Copenhagen Planks","Wrist Curls / Extensions","Reverse Wrist Curls","Rotator Cuff Band Work","Plank Variations"],
  "Movement / Drills": ["Slab Practice","Slabapalooza","Comp Boulders","Campus Makeups","Route Climbing","Silent Feet Drills","Hip Drop Exercises","Flagging Practice","Balance Slab","Drop Knee Sequences","Breath & Tension Control"],
  "Recovery / Mobility": ["Forearm Stretching Routine","Thoracic Mobility","Hip Flexor Stretch","Shoulder Circles","Easy Traversing (flush out)","Foam Roll","Ice / Contrast Bath"],
  "Mental Training / Performance": ["Visualization Practice","Breathing / Relaxation Routine","Focus Cues","Pre-climb Ritual","Fear Ladder / Exposure Work","Journaling / Reflection","Video Review"],
  "Other": [],
};
const ALL_CATEGORIES = Object.keys(LIBRARY);

// ── SORTABLE EXERCISE LIBRARY (DB-backed Kanban board) ───────────────────────
// The hardcoded LIBRARY above acts as the seed + offline fallback. Once the
// library_categories / library_exercises tables have rows, they become the
// source of truth: applyLibraryToPicker rebuilds LIBRARY / ALL_CATEGORIES in
// place (same mutate-in-place pattern as the global C color object) so the
// exercise picker and every other reader sees the coach's own sorted library.
const BASE_LIBRARY_SNAPSHOT = JSON.parse(JSON.stringify(LIBRARY));
const LIB_PALETTE = ["#3d9e7a", "#5b7fa6", "#b3703d", "#8e6bb3", "#b34d4d", "#4d9db3", "#a3a34d", "#767676"];
// Fixed training phases (not user-editable): every exercise can have a primary
// phase (its column in the phase view) plus optional additional phases.
const PHASES = [
  { id: "base", label: "Base", short: "B", color: "#4d9db3" },
  { id: "strength", label: "Strength", short: "S", color: "#5b7fa6" },
  { id: "power", label: "Power", short: "P", color: "#b34d4d" },
  { id: "performance", label: "Performance", short: "PF", color: "#b3903d" },
];
// Legacy mapping, applied at the read boundary so every consumer sees
// normalized data: the old strength1/strength2 split folds back into
// "strength"; the retired "endurance" phase clears (endurance now lives as
// the ARC / Endurance CATEGORY, independent of phase) — those cards return
// to the No-phase tray for re-sorting.
const normalizePhases = (e) => {
  const fix = (p) => (p === "strength1" || p === "strength2" ? "strength" : (p === "endurance" ? "" : p));
  const extras = [...new Set((e.extra_phases || []).map(fix).filter(Boolean))];
  const phase = fix(e.phase || "");
  return { ...e, phase, extra_phases: extras.filter(p => p !== phase) };
};
const phaseById = (id) => PHASES.find(p => p.id === id);
let LIB_DEFAULTS = {}; // lowercased exercise name -> { sets, notes, category }
function applyLibraryToPicker(cats, exs) {
  if (!cats?.length) return; // nothing seeded yet — keep hardcoded defaults
  Object.keys(LIBRARY).forEach(k => { delete LIBRARY[k]; });
  LIB_DEFAULTS = {};
  const sortedCats = [...cats].sort((a, b) => a.sort_order - b.sort_order);
  for (const c of sortedCats) {
    const list = (exs || []).filter(e => e.category_id === c.id).sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name));
    LIBRARY[c.name] = list.map(e => e.name);
    list.forEach(e => { LIB_DEFAULTS[e.name.toLowerCase()] = { name: e.name, sets: e.sets || "", notes: e.notes || "", category: c.name, phases: [e.phase, ...(e.extra_phases || [])].filter(Boolean) }; });
  }
  const unsorted = (exs || []).filter(e => !e.category_id).sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name));
  if (unsorted.length) {
    LIBRARY["Unsorted"] = unsorted.map(e => e.name);
    unsorted.forEach(e => { LIB_DEFAULTS[e.name.toLowerCase()] = { name: e.name, sets: e.sets || "", notes: e.notes || "", category: "Unsorted", phases: [e.phase, ...(e.extra_phases || [])].filter(Boolean) }; });
  }
  ALL_CATEGORIES.length = 0;
  ALL_CATEGORIES.push(...Object.keys(LIBRARY));
}

const LIGHT = {
  black: "#f5f5f3", white: "#111111", orange: "#3d9e7a", purple: "#5b7fa6",
  gray: "#ffffff", gray2: "#f0efed", gray3: "#d8d8d6", muted: "#888884", border: "#e0e0de",
};
const DARK = {
  black: "#111111", white: "#f0efed", orange: "#3d9e7a", purple: "#7a9fc2",
  gray: "#1a1a1a", gray2: "#222222", gray3: "#333333", muted: "#888884", border: "#2e2e2e",
};
// Use var (not let/const) so C is hoisted and never in a temporal dead zone,
// even if the minifier reorders module-level statements.
var _darkMode = false;
try { _darkMode = localStorage.getItem("rp_dark") === "1"; } catch(e) {}
var C = _darkMode ? { ...DARK } : { ...LIGHT };

const SEED_ATHLETES = [
  { id: "a1", name: "Maya Torres", type: "Youth Comp", level: "V9" },
  { id: "a2", name: "Derek Sato", type: "Adult Performance", level: "5.13a" },
  { id: "a3", name: "Nadia Price", type: "Adult Recreational", level: "V4" },
  { id: "8ygufmv", name: "Patrick Daly", type: "Adult Performance", level: "V13/14, 14d" },
];

const PATRICK_DAYS = [
  { label: "Day 1 - Strength + Power", exercises: [
    { id: "wc5dbxl", text: "Fingerboard Warmup", category: "Fingerboard / Hangboard", sets: "18 sets", notes: "10s on: 20s rest. (1) 5 sets 3 finger drag (2) 5 sets open hand (3) 2 sets index middle (4) 2 sets middle ring (5) 4 sets half crimp." },
    { id: "osf9o4v", text: "3 finger drag max hangs (7s on:2min off)", category: "Fingerboard / Hangboard", sets: "5 sets per side.", notes: "One arm hangs. Treat first two sets as warmup/weight discovery. Increase weight between sets until you reach max." },
    { id: "fra147y", text: "Tension Board — Project", category: "Board Climbing (Kilter/Tension)", sets: "1 boulder", notes: "Pick a boulder you believe will take you more than 2 sessions." },
    { id: "utpnyn6", text: "Tension Board — Limit Problems", category: "Board Climbing (Kilter/Tension)", sets: "3-5 boulders", notes: "Choose climbs that you believe are attainable in 5-10 attempts." },
    { id: "d1blcjx", text: "Weighted Pull-Ups", category: "Strength (pull-ups, rows, etc.)", sets: "4 sets", notes: "5 reps max." },
    { id: "uw8d6g8", text: "Bench Press", category: "Strength (pull-ups, rows, etc.)", sets: "3 sets", notes: "5 reps per set." },
  ]},
  { label: "Day 2 - Power and Skills", exercises: [
    { id: "ahbeegz", text: "Fingerboard Warmup", category: "Fingerboard / Hangboard", sets: "18 sets", notes: "10s on: 20s rest." },
    { id: "p568n10", text: "Flash Attempts -- Strength/Power", category: "Limit Bouldering", sets: "10 boulders", notes: "Hard flash boulders. 3 good attempts, then move on." },
    { id: "luk1prw", text: "Comp Boulders", category: "Movement / Drills", sets: "3-10 boulders", notes: "4 minute drills when crowds permit." },
    { id: "nyuky5b", text: "Slab Practice", category: "Movement / Drills", sets: "30 mins", notes: "Either hard slabs or makeups at the gym." },
    { id: "n5s5mcy", text: "Weighted Pull-Up Negatives", category: "Strength (pull-ups, rows, etc.)", sets: "3", notes: "NEGATIVES. 80% of max. 3 reps of just negatives." },
    { id: "u0ypke9", text: "Incline Bench Press", category: "Strength (pull-ups, rows, etc.)", sets: "3", notes: "Sets to failure, choose weight so you are in the 6-8 rep range." },
  ]},
  { label: "Day 3 - Fitness", exercises: [
    { id: "fv96y2q", text: "Fingerboard Warmup", category: "Fingerboard / Hangboard", sets: "18 sets", notes: "10s on: 20s rest." },
    { id: "mvu399y", text: "4x4", category: "ARC / Endurance", sets: "4", notes: "Find non-crimpy boulders. 4 laps with no rest. Rest 4 minutes between sets." },
    { id: "0lxq8d8", text: "Endurance Laps", category: "ARC / Endurance", sets: "3 sets", notes: "If partner available, trifectas. If partner unavailable, 30-40 move circuit on spray wall." },
  ]},
  { label: "Day 4 - Power & Shoulders", exercises: [
    { id: "zh83j33", text: "Fingerboard Warmup", category: "Fingerboard / Hangboard", sets: "18 sets", notes: "10s on: 20s rest." },
    { id: "ufs4xje", text: "Campus Makeups", category: "System Board", sets: "20 minutes", notes: "Make ~5 hard flash level campus makeups." },
    { id: "c198tu2", text: "Seated External Rotation", category: "Strength (pull-ups, rows, etc.)", sets: "5", notes: "A la Aidan Roberts. To failure." },
    { id: "i4h95ul", text: "Lat Pulls", category: "Strength (pull-ups, rows, etc.)", sets: "3", notes: "Each set to failure." },
  ]},
];


const SEED_PLANS = {
  a1: {
    weeks: [{ label: "Week 1", days: [
      { label: "Day 1", exercises: [
        { id: "e1", text: "Max Hangs (7s on / 3min off)", category: "Fingerboard / Hangboard", sets: "5 sets", notes: "Half-crimp. Rest 3min between." },
        { id: "e2", text: "Kilter Board — Power Sets", category: "Board Climbing (Kilter/Tension)", sets: "20min", notes: "30° or steeper. 3–5 move problems." },
        { id: "e3", text: "Front Lever Progressions", category: "Core / Antagonist", sets: "3×5s", notes: "" },
        { id: "e4", text: "Wrist Curls / Extensions", category: "Core / Antagonist", sets: "3×15", notes: "" },
      ]},
      { label: "Day 2", exercises: [
        { id: "e5", text: "ARC Laps (20min continuous)", category: "ARC / Endurance", sets: "2×20min", notes: "Stay at 4/10 effort. Breathe." },
        { id: "e6", text: "Hip Drop Exercises", category: "Movement / Drills", sets: "3 problems", notes: "Focus on hip rock, not pulling." },
        { id: "e7", text: "Rotator Cuff Band Work", category: "Core / Antagonist", sets: "3×15 each", notes: "External rotation + press." },
      ]},
      { label: "Day 3", exercises: [
        { id: "e8", text: "Limit Boulder Problems (4×20min)", category: "Limit Bouldering", sets: "4×20min", notes: "Real limit." },
        { id: "e9", text: "Campus Ladders (1-3-5)", category: "Campus Board", sets: "5 ladders", notes: "No feet. Full lock-off." },
        { id: "e10", text: "Copenhagen Planks", category: "Core / Antagonist", sets: "3×20s each", notes: "" },
      ]},
    ]}],
    published: [0],
    blockStart: "", blockEnd: "", blockNotes: "",
  },
};  // Patrick's plan lives in Supabase — removed from seed to prevent overwrite on network errors

const _fl = document.createElement("link");
_fl.rel = "stylesheet";
_fl.href = "https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,700;0,9..144,900;1,9..144,300&family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&display=swap";
document.head.appendChild(_fl);
const _gs = document.createElement("style");
document.head.appendChild(_gs);
function updateGlobalStyles() {
  _gs.textContent = `*, *::before, *::after{box-sizing:border-box;margin:0;padding:0} body{background:${C.black};color:${C.white};font-family:'Plus Jakarta Sans',sans-serif} ::-webkit-scrollbar{width:3px;height:3px} ::-webkit-scrollbar-thumb{background:${C.gray3};border-radius:2px} input,textarea,select{font-family:'Plus Jakarta Sans',sans-serif} textarea.athlete-note::placeholder{color:#888;font-style:normal;font-size:12px;letter-spacing:0.3px}`;
}
// updateGlobalStyles() called inside App() only — not at module level to avoid TDZ

const uid = () => Math.random().toString(36).slice(2, 9);
const TEMPLATE_CREATOR_ID = "__template_creator__";
const VOLUME_TIERS_PAGE_ID = "__volume_tiers__";
const SIMULATOR_PAGE_ID = "__simulator__";
const ATHLETE_LOGS_PAGE_ID = "__athlete_logs__";
// Hidden for now (Dec 2026): RecoverBuddy (Athlete Logs + Volume view),
// the Simulator and Volume Tiers are kept in code but not shown in the
// coach view. Flip to true to bring them back. Athlete data is untouched.
const SHOW_RECOVERY_TOOLS = false;
const CALENDAR_PAGE_ID = "__calendar__";

// v38: tiny stable string hash (update seen-key fallback when no timestamp)
function hashStr(str) { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

// v46: read-tracking keys for the coach Update and the Plan Overview.
// A key changes whenever the content changes; "seen" = the athlete tapped
// Got it on that key. Stored in progress._meta.{updateSeen, overviewSeen}.
function updateKeyOf(plan) {
  return plan?.blockUpdate && String(plan.blockUpdate).trim()
    ? (plan.blockUpdateAt || ("h" + hashStr(String(plan.blockUpdate))))
    : null;
}
function overviewKeyOf(plan) {
  const notes = String(plan?.blockNotes || "").trim();
  const img = plan?.blockImageUrl || "";
  return (notes || img) ? "h" + hashStr(notes + "|" + img) : null;
}
function readStatus(plan, progress) {
  const meta = (progress && progress._meta) || {};
  const uKey = updateKeyOf(plan), oKey = overviewKeyOf(plan);
  const legacyUpdateSeen = !!(plan?.blockUpdateAt && meta._lastViewedUpdate && plan.blockUpdateAt <= meta._lastViewedUpdate);
  const uSeen = !!uKey && (meta.updateSeen?.key === uKey || legacyUpdateSeen);
  // v48: the Overview is "new" only when the coach flips "Show as new" on.
  // Editing it never flags it. Key = the moment the coach flipped it on.
  const oFlag = !!oKey && plan?.blockOverviewShowNew === true && plan?.blockOverviewNotifyAt ? plan.blockOverviewNotifyAt : null;
  const oSeen = !!oFlag && meta.overviewSeen?.key === oFlag;
  return {
    update: uKey ? { key: uKey, seen: uSeen, at: uSeen ? (meta.updateSeen?.at || null) : null } : null,
    overview: oFlag ? { key: oFlag, seen: oSeen, at: oSeen ? (meta.overviewSeen?.at || null) : null } : null,
  };
}
// v48: coach switch — show the Overview to the athlete as new (open above
// their workout until Got it). ON = flagged and not yet acknowledged; it
// turns itself off once the athlete taps Got it. Flip ON again to re-send.
function OverviewNewToggle({ plan, athleteProgress, onPatch, name }) {
  const hasOverview = !!overviewKeyOf(plan);
  const st = readStatus(plan, athleteProgress).overview;
  const on = !!st && !st.seen;
  const flip = () => {
    if (!hasOverview) return;
    onPatch(on ? { blockOverviewShowNew: false } : { blockOverviewShowNew: true, blockOverviewNotifyAt: new Date().toISOString() });
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "8px 0 10px", opacity: hasOverview ? 1 : 0.5 }}>
      <button type="button" role="switch" aria-checked={on} onClick={flip} disabled={!hasOverview}
        style={{ width: 38, height: 22, borderRadius: 11, border: "none", padding: 2, cursor: hasOverview ? "pointer" : "default", background: on ? C.purple : C.gray3, display: "flex", justifyContent: on ? "flex-end" : "flex-start", transition: "background 0.15s", flexShrink: 0 }}>
        <span style={{ width: 18, height: 18, borderRadius: 9, background: "#fff", display: "block", boxShadow: "0 1px 2px rgba(0,0,0,0.25)" }} />
      </button>
      <div style={{ ...mono, fontSize: 10, lineHeight: 1.4 }}>
        <div style={{ color: C.white }}>📣 Show overview as new to {name}</div>
        <div style={{ color: C.muted }}>{on ? "On — open above their workout until they tap Got it" : (st?.seen ? "Off — they've seen it. Flip on to show it again" : "Off — edits stay quiet")}</div>
      </div>
    </div>
  );
}

// v50: the date an overview was first created, stored on the plan as
// plan.blockOverviewCreatedAt ("YYYY-MM-DD"). Set automatically when a block
// overview goes from empty to written; the coach can correct it.
function fmtOverviewCreated(plan) {
  const v = plan?.blockOverviewCreatedAt;
  if (!v) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + "T12:00:00") : new Date(v);
  if (isNaN(d)) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}
function OverviewCreatedInput({ plan, onPatch }) {
  if (!overviewKeyOf(plan)) return null;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "6px 0 8px" }}>
      <span style={{ ...mono, fontSize: 10, color: C.muted }}>CREATED</span>
      <input type="date" value={plan?.blockOverviewCreatedAt || ""} onChange={e => onPatch({ blockOverviewCreatedAt: e.target.value })}
        style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "4px 8px", color: C.white, fontSize: 12, outline: "none", colorScheme: "light dark", ...mono }} />
    </div>
  );
}
// v51: archive of past plan overviews, for the coach only. Kept as one JSON
// list per athlete in coach_notes under "<coachKey>:overview-archive:<athleteId>".
// coach_notes is closed to athletes by its access rules, so an athlete never
// sees or loads an archived overview; they only ever see plan.blockNotes.
// Entry: { id, label, text, imageUrl, createdAt, archivedAt }.
const overviewArchiveKey = (coachKey, athleteId) => `${coachKey}:overview-archive:${athleteId}`;
async function dbGetOverviewArchive(coachKey, athleteId) {
  const { data, error } = await sb.from('coach_notes').select('body').eq('coach_id', overviewArchiveKey(coachKey, athleteId)).maybeSingle();
  if (error) throw error;
  if (!data?.body) return [];
  const v = JSON.parse(data.body); // a broken body throws, so it is never saved over
  return Array.isArray(v) ? v : [];
}
async function dbSaveOverviewArchive(coachKey, athleteId, list) {
  const { error } = await sb.from('coach_notes').upsert({ coach_id: overviewArchiveKey(coachKey, athleteId), body: JSON.stringify(list) });
  if (error) throw error;
}
function fmtArchiveDate(v) {
  if (!v) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + "T12:00:00") : new Date(v);
  if (isNaN(d)) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
function OverviewArchive({ athlete, plan, onPatch, coachKey }) {
  const athleteId = athlete?.id;
  const first = athlete?.name?.split(" ")[0] || "the athlete";
  const [list, setList] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false); // archive sheet
  const [label, setLabel] = useState("");
  const [viewing, setViewing] = useState(null);
  const [confirm, setConfirm] = useState(null); // "restore" | "delete"
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const hasCurrent = !!String(plan?.blockNotes || "").trim();

  useEffect(() => {
    let alive = true;
    setLoaded(false); setErr(""); setList([]); setViewing(null); setAsking(false);
    if (!athleteId || !coachKey) return;
    dbGetOverviewArchive(coachKey, athleteId)
      .then(v => { if (alive) { setList(v); setLoaded(true); } })
      .catch(() => { if (alive) setErr("Couldn't load past overviews."); });
    return () => { alive = false; };
  }, [athleteId, coachKey]);

  const entryFromCurrent = (lbl) => ({
    id: uid(),
    label: lbl,
    text: plan?.blockNotes || "",
    imageUrl: plan?.blockImageUrl || null,
    createdAt: plan?.blockOverviewCreatedAt || "",
    archivedAt: new Date().toISOString(),
  });
  const defaultLabel = () => {
    const c = fmtArchiveDate(plan?.blockOverviewCreatedAt);
    return c ? `Overview from ${c}` : `Overview archived ${fmtArchiveDate(new Date().toISOString())}`;
  };
  // Always re-read before writing so two open tabs don't drop entries.
  const writeList = async (fn) => {
    const fresh = await dbGetOverviewArchive(coachKey, athleteId);
    const next = fn(fresh);
    await dbSaveOverviewArchive(coachKey, athleteId, next);
    setList(next);
    return next;
  };

  const doArchive = async (startFresh) => {
    if (!hasCurrent || busy) return;
    setBusy(true); setErr("");
    try {
      const entry = entryFromCurrent(label.trim() || defaultLabel());
      await writeList(l => [entry, ...l]);
      // Only clear the live overview once the copy is safely saved.
      if (startFresh) onPatch({ blockNotes: "", blockOverviewCreatedAt: "", blockOverviewShowNew: false });
      setAsking(false); setOpen(true);
    } catch (e) { setErr("Couldn't save to the archive, so nothing was changed."); }
    setBusy(false);
  };
  const doRestore = async (entry) => {
    if (busy) return;
    setBusy(true); setErr("");
    try {
      const keepCurrent = hasCurrent ? [entryFromCurrent(`Replaced ${fmtArchiveDate(new Date().toISOString())}`)] : [];
      await writeList(l => [...keepCurrent, ...l.filter(x => x.id !== entry.id)]);
      onPatch({ blockNotes: entry.text || "", blockOverviewCreatedAt: entry.createdAt || "", blockOverviewShowNew: false });
      setViewing(null); setConfirm(null);
    } catch (e) { setErr("Couldn't restore it, so nothing was changed."); }
    setBusy(false);
  };
  const doDelete = async (entry) => {
    if (busy) return;
    setBusy(true); setErr("");
    try { await writeList(l => l.filter(x => x.id !== entry.id)); setViewing(null); setConfirm(null); }
    catch (e) { setErr("Couldn't delete it."); }
    setBusy(false);
  };
  const copyText = async (entry) => {
    try { await navigator.clipboard.writeText(entry.text || ""); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch (e) {}
  };

  const smallBtn = (color = C.muted, solid = false) => ({ ...mono, fontSize: 10, padding: "5px 9px", background: solid ? color : "none", border: `1px solid ${solid ? color : C.border}`, borderRadius: 4, color: solid ? "#fff" : color, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 });
  if (!athleteId || !coachKey || athleteId === TEMPLATE_CREATOR_ID) return null;

  return (
    <div style={{ margin: "10px 0 2px", borderTop: `1px dashed ${C.border}`, paddingTop: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <button onClick={() => setOpen(v => !v)} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", ...mono, fontSize: 10, color: C.muted, letterSpacing: 1, textTransform: "uppercase" }}>
          🗄 Past overviews {loaded ? `(${list.length})` : ""} <span style={{ fontSize: 9 }}>{open ? "▲" : "▼"}</span>
        </button>
        <button onClick={() => { setLabel(defaultLabel()); setAsking(true); }} disabled={!hasCurrent || busy}
          style={{ ...smallBtn(C.orange), opacity: hasCurrent ? 1 : 0.45, cursor: hasCurrent ? "pointer" : "default" }}
          title={hasCurrent ? "Save this overview to the archive (only you can see it)" : "No overview to archive"}>Archive this overview</button>
      </div>
      <div style={{ ...mono, fontSize: 9, color: C.muted, marginTop: 4 }}>Only you can see these. {first} only ever sees the current overview.</div>
      {err && <div style={{ ...mono, fontSize: 10, color: "#c0605f", marginTop: 6 }}>{err}</div>}

      {asking && (
        <div style={{ marginTop: 8, padding: 10, background: C.gray, border: `1px solid ${C.border}`, borderRadius: 6 }}>
          <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>NAME FOR THE ARCHIVE</div>
          <input autoFocus value={label} onChange={e => setLabel(e.target.value)} placeholder="e.g. Base 1 overview"
            style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "6px 8px", color: C.white, fontSize: 12, outline: "none", boxSizing: "border-box" }} />
          <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
            <button onClick={() => doArchive(true)} disabled={busy} style={smallBtn(C.orange, true)} title={`Saves a copy, then empties the overview so you can write ${first}'s new one`}>Archive & start a new one</button>
            <button onClick={() => doArchive(false)} disabled={busy} style={smallBtn(C.white)} title="Saves a copy and leaves the current overview as it is">Archive a copy only</button>
            <button onClick={() => setAsking(false)} disabled={busy} style={smallBtn()}>Cancel</button>
          </div>
          <div style={{ ...mono, fontSize: 9, color: C.muted, marginTop: 6, lineHeight: 1.5 }}>"Start a new one" empties the overview {first} sees until you write the new one. The block image stays.</div>
        </div>
      )}

      {open && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
          {!loaded && !err && <div style={{ ...mono, fontSize: 10, color: C.muted }}>Loading…</div>}
          {loaded && list.length === 0 && <div style={{ ...mono, fontSize: 10, color: C.muted }}>No past overviews yet.</div>}
          {list.map(e => (
            <button key={e.id} onClick={() => { setViewing(e); setConfirm(null); }}
              style={{ textAlign: "left", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 6, padding: "8px 10px", cursor: "pointer", color: C.white }}>
              <div style={{ fontSize: 13 }}>{e.label || "Overview"}</div>
              <div style={{ ...mono, fontSize: 9, color: C.muted, marginTop: 2 }}>
                {e.createdAt ? `Created ${fmtArchiveDate(e.createdAt)} · ` : ""}Archived {fmtArchiveDate(e.archivedAt)}
              </div>
            </button>
          ))}
        </div>
      )}

      {viewing && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 850, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={() => !busy && setViewing(null)}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, width: "100%", maxWidth: 620, maxHeight: "88vh", display: "flex", flexDirection: "column" }} onClick={ev => ev.stopPropagation()}>
            <div style={{ padding: "14px 16px 10px", borderBottom: `1px solid ${C.border}` }}>
              <div style={{ ...bebas, fontSize: 20, color: C.white }}>{viewing.label || "Overview"}</div>
              <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 2 }}>
                {athlete?.name} · {viewing.createdAt ? `Created ${fmtArchiveDate(viewing.createdAt)} · ` : ""}Archived {fmtArchiveDate(viewing.archivedAt)} · only you can see this
              </div>
            </div>
            <div style={{ padding: "12px 16px", overflowY: "auto", flex: 1 }}>
              {viewing.imageUrl && <img src={viewing.imageUrl} alt="" onError={ev => { ev.currentTarget.style.display = "none"; }} style={{ width: "100%", maxHeight: 180, objectFit: "cover", borderRadius: 6, marginBottom: 10 }} />}
              {viewing.text ? <div style={{ fontSize: 14, color: C.white, lineHeight: 1.6 }}>{renderMarkdown(viewing.text, C.white)}</div>
                : <div style={{ ...mono, fontSize: 11, color: C.muted }}>(No text)</div>}
            </div>
            <div style={{ padding: "10px 16px 14px", borderTop: `1px solid ${C.border}` }}>
              {confirm === "restore" ? (
                <div>
                  <div style={{ fontSize: 13, color: C.white, lineHeight: 1.5, marginBottom: 8 }}>
                    This becomes {first}'s current overview{hasCurrent ? ", and the one they have now goes into the archive first" : ""}. It won't show as new until you flip the switch.
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button onClick={() => doRestore(viewing)} disabled={busy} style={smallBtn(C.orange, true)}>Make it current</button>
                    <button onClick={() => setConfirm(null)} disabled={busy} style={smallBtn()}>Cancel</button>
                  </div>
                </div>
              ) : confirm === "delete" ? (
                <div>
                  <div style={{ fontSize: 13, color: C.white, lineHeight: 1.5, marginBottom: 8 }}>Delete this past overview for good?</div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button onClick={() => doDelete(viewing)} disabled={busy} style={smallBtn("#a05555", true)}>Delete</button>
                    <button onClick={() => setConfirm(null)} disabled={busy} style={smallBtn()}>Cancel</button>
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button onClick={() => setConfirm("restore")} style={smallBtn(C.orange)}>Make current again</button>
                  <button onClick={() => copyText(viewing)} style={smallBtn(C.white)}>{copied ? "Copied" : "Copy text"}</button>
                  <button onClick={() => setConfirm("delete")} style={smallBtn("#a05555")}>Delete</button>
                  <div style={{ flex: 1 }} />
                  <button onClick={() => setViewing(null)} style={smallBtn()}>Close</button>
                </div>
              )}
              {err && <div style={{ ...mono, fontSize: 10, color: "#c0605f", marginTop: 6 }}>{err}</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// v50: Got it for an unread overview only unlocks once the athlete has
// scrolled to the end of it (the end marker has been on screen).
function ScrollGatedGotIt({ onGotIt, color, previewMode }) {
  const endRef = React.useRef(null);
  const [reachedEnd, setReachedEnd] = useState(false);
  useEffect(() => {
    if (reachedEnd) return;
    const el = endRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") { setReachedEnd(true); return; }
    const io = new IntersectionObserver(entries => { if (entries.some(en => en.isIntersecting)) setReachedEnd(true); }, { threshold: 0.5 });
    io.observe(el);
    return () => io.disconnect();
  }, [reachedEnd]);
  return (
    <div ref={endRef} style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, marginTop: 12 }}>
      {previewMode && <span style={{ ...mono, fontSize: 10, color: C.muted, marginRight: "auto" }}>Preview — tapping won't mark it read for the athlete</span>}
      {!reachedEnd && !previewMode && <span style={{ ...mono, fontSize: 10, color: C.muted, marginRight: "auto" }}>Scroll to the end to finish reading ↓</span>}
      <button type="button" disabled={!reachedEnd} onClick={() => reachedEnd && onGotIt()}
        style={{ touchAction: "manipulation", ...mono, fontSize: 12, padding: "9px 18px", borderRadius: 7, border: "none", background: reachedEnd ? color : C.gray3, color: reachedEnd ? "#fff" : C.muted, cursor: reachedEnd ? "pointer" : "default" }}>Got it ✓</button>
    </div>
  );
}

// Coach-side receipt line
function ReadReceipt({ status, name }) {
  if (!status) return null;
  return (
    <div style={{ ...mono, fontSize: 10, marginTop: 6, color: status.seen ? "#2aaa5e" : "#b07d2b" }}>
      {status.seen ? `✓ Seen by ${name}${status.at ? " · " + fmtCommentTime(status.at) : ""}` : `Not seen yet by ${name}`}
    </div>
  );
}

// v36: comment timestamp, viewer's local time. "Oct 25 · 10:36 PM"; year added if not this year.
function fmtCommentTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (isNaN(d)) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const date = d.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `${date} · ${time}`;
}

function parseYouTubeTimestamp(url) {
  if (!url) return 0;
  // ?t=90 or &t=90 (seconds)
  const tSecs = url.match(/[?&]t=(\d+)s?(?:&|$)/);
  if (tSecs) return parseInt(tSecs[1]);
  // ?t=1m30s or &t=1h2m3s
  const tHMS = url.match(/[?&]t=(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?(?:&|$)/);
  if (tHMS && (tHMS[1] || tHMS[2] || tHMS[3])) {
    return (parseInt(tHMS[1]||0)*3600) + (parseInt(tHMS[2]||0)*60) + (parseInt(tHMS[3]||0));
  }
  return 0;
}
function parseYouTubeEmbed(url, startSecs) {
  if (!url) return null;
  const match = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([a-zA-Z0-9_-]{11})/);
  if (!match) return null;
  const id = match[1];
  // prefer explicit startSecs override, otherwise extract from URL
  const start = parseInt(startSecs) || parseYouTubeTimestamp(url);
  return `https://www.youtube.com/embed/${id}${start > 0 ? `?start=${start}` : ""}`;
}
function getVideoMeta(url) {
  if (!url) return null;
  // YouTube
  const embedUrl = parseYouTubeEmbed(url);
  if (embedUrl) return { type: 'embed', url: embedUrl };
  // Google Drive: convert /view or /edit to /preview for iframe embedding
  const driveMatch = url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (driveMatch) return { type: 'embed', url: `https://drive.google.com/file/d/${driveMatch[1]}/preview` };
  // Any other URL — open in new tab
  try { new URL(url); return { type: 'link', url }; } catch(e) { return null; }
}

const mono = { fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 600, letterSpacing: 0.2 };
const bebas = { fontFamily: "'Fraunces', serif", fontWeight: 700 };

// ── v49: MESSAGES ─────────────────────────────────────────────────────────────
// One chat per athlete (coach ↔ athlete). Exercise comments are threads inside
// it (exercise_id set); general chat has exercise_id = null. The card's
// "Add a note" is the athlete's training note: one per exercise, kind='note',
// upserted server-side. Table: messages (see supabase/messages.sql).
async function dbGetMessages(athleteIds) {
  let q = sb.from("messages").select("*").order("created_at", { ascending: true });
  if (athleteIds) q = q.in("athlete_id", athleteIds);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}
async function dbInsertMessage(row) {
  const { error } = await sb.from("messages").insert(row);
  if (error) throw error;
}
async function dbMarkMessagesRead(ids, role) {
  if (!ids.length) return;
  const { error } = await sb.from("messages").update(role === "coach" ? { read_by_coach: true } : { read_by_athlete: true }).in("id", ids);
  if (error) console.warn("[messages] mark read failed:", error);
}
async function dbMarkThreadDone(athleteId, exerciseId, done) {
  let q = sb.from("messages").update({ done }).eq("athlete_id", athleteId).eq("author", "athlete");
  q = exerciseId ? q.eq("exercise_id", exerciseId) : q.is("exercise_id", null);
  const { error } = await q;
  if (error) console.warn("[messages] mark done failed:", error);
}
// The note field saves on every keystroke; send the latest text once typing pauses.
const _noteMsgTimers = {};
function queueNoteMessage({ athleteId, exerciseId, week, day, name, body }) {
  const k = athleteId + "|" + exerciseId;
  clearTimeout(_noteMsgTimers[k]);
  _noteMsgTimers[k] = setTimeout(async () => {
    const { error } = await sb.rpc("messages_upsert_note", {
      p_athlete_id: athleteId, p_exercise_id: exerciseId, p_plan_week: week, p_plan_day: day,
      p_exercise_name: name || null, p_body: body || "",
    });
    if (error) console.warn("[messages] note save failed:", error);
  }, 1200);
}
function newMsgId() {
  try { if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); });
}
const msgTime = (m) => m.edited_at && m.kind === "note" ? m.edited_at : m.created_at;
const sortMsgs = (list) => [...list].sort((a, b) => String(msgTime(a)).localeCompare(String(msgTime(b))));
// { [athleteId]: { general: [...], threads: { [exerciseId]: [...] } } }, each list time-sorted
function groupMessages(messages) {
  const out = {};
  (messages || []).forEach(m => {
    const a = out[m.athlete_id] || (out[m.athlete_id] = { general: [], threads: {} });
    if (m.exercise_id) (a.threads[m.exercise_id] = a.threads[m.exercise_id] || []).push(m);
    else a.general.push(m);
  });
  Object.values(out).forEach(a => {
    a.general = sortMsgs(a.general);
    Object.keys(a.threads).forEach(k => { a.threads[k] = sortMsgs(a.threads[k]); });
  });
  return out;
}
const unreadFor = (list, role) => list.filter(m => role === "coach" ? (m.author === "athlete" && !m.read_by_coach) : (m.author === "coach" && !m.read_by_athlete));
function threadLabel(plan, list, hint) {
  const withLoc = [...list].reverse().find(m => m.plan_week != null) || (hint && hint.week != null ? { plan_week: hint.week, plan_day: hint.day } : null);
  const name = [...list].reverse().find(m => m.exercise_name)?.exercise_name
    || (withLoc && list[0] && findPlanExercise(plan, withLoc.plan_week, withLoc.plan_day, list[0].exercise_id)?.text)
    || hint?.name
    || "Removed exercise";
  let where = "";
  if (withLoc) {
    const wk = plan?.weeks?.[withLoc.plan_week];
    where = `${wk?.label || `Week ${withLoc.plan_week + 1}`} · ${wk?.days?.[withLoc.plan_day]?.label || `Day ${withLoc.plan_day + 1}`}`;
  }
  return { name, where };
}

function MessageBubble({ m, mine, role, showReceipt, showMeta = true, tag = null, tight = false }) {
  const isNote = m.kind === "note";
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: mine ? "flex-end" : "flex-start", margin: tight ? "2px 0" : "6px 0" }}>
      {tag}
      <div style={{
        maxWidth: "82%", padding: "9px 12px", borderRadius: 14,
        borderBottomRightRadius: mine ? 4 : 14, borderBottomLeftRadius: mine ? 14 : 4,
        background: mine ? C.orange : C.gray2, color: mine ? "#fff" : C.white,
        border: mine ? "none" : `1px solid ${C.border}`, fontSize: 14, lineHeight: 1.45, whiteSpace: "pre-wrap", wordBreak: "break-word",
      }}>
        {isNote && <div style={{ ...mono, fontSize: 9, letterSpacing: 1, textTransform: "uppercase", opacity: 0.75, marginBottom: 3 }}>📝 Training note</div>}
        {m.body}
      </div>
      {(showMeta || showReceipt) && <div style={{ ...mono, fontSize: 9, color: C.muted, marginTop: 3, padding: "0 4px" }}>
        {fmtCommentTime(msgTime(m)).split(" · ").pop()}{m.edited_at && isNote ? " · edited" : ""}
        {showReceipt && (role === "coach" ? (m.read_by_athlete ? " · ✓ Seen" : " · Not seen yet") : (m.read_by_coach ? " · ✓ Seen" : ""))}
      </div>}
    </div>
  );
}

// Day separator label for the chat: "Today", "Yesterday", "Mon, Dec 1".
function chatDayLabel(ts) {
  const d = new Date(ts); if (isNaN(d)) return "";
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const dd = new Date(d); dd.setHours(0, 0, 0, 0);
  const diff = Math.round((t - dd) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  const sameYear = d.getFullYear() === t.getFullYear();
  return d.toLocaleDateString("en-US", sameYear ? { weekday: "short", month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

function MessageComposer({ onSend, placeholder, mobile }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try { await onSend(body); setText(""); }
    catch (e) { alert("Message not sent — check your connection and try again."); }
    setSending(false);
  };
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-end", padding: "10px 12px", paddingBottom: mobile ? "calc(10px + env(safe-area-inset-bottom, 0px))" : 10, borderTop: `1px solid ${C.border}`, background: C.gray, flexShrink: 0 }}>
      <textarea value={text} onChange={e => setText(e.target.value)} placeholder={placeholder} rows={1}
        onKeyDown={e => { if (!mobile && e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
        style={{ flex: 1, resize: "none", maxHeight: 120, minHeight: 40, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 18, padding: "10px 14px", color: C.white, fontSize: mobile ? 16 : 14, outline: "none", fontFamily: "inherit", boxSizing: "border-box" }}
        onInput={e => { e.target.style.height = "auto"; e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px"; }} />
      <button type="button" onClick={send} disabled={!text.trim() || sending}
        style={{ ...mono, fontSize: 12, height: 40, padding: "0 16px", borderRadius: 20, border: "none", background: text.trim() ? C.orange : C.gray3, color: text.trim() ? "#fff" : C.muted, cursor: text.trim() ? "pointer" : "default", flexShrink: 0, touchAction: "manipulation" }}>
        {sending ? "…" : "Send"}
      </button>
    </div>
  );
}

// Overlay used by both roles. Coach: athlete list → chat → thread.
// Athlete: their chat → thread. View is controlled by the parent so other
// parts of the app (cards, banners, roster) can deep-link into it.
function MessagesPanel({ role, mobile, athletes, plans, messages, view, setView, onClose, onSend, onMarkRead, onMarkDone }) {
  const grouped = React.useMemo(() => groupMessages(messages), [messages]);
  const scrollRef = React.useRef(null);
  const { athleteId, threadKey } = view;
  // v51: standard chat by default; exercise comments are an opt-in layer.
  // Remembered per device. Opening the chat about an exercise turns it on.
  const [showEx, setShowEx] = useState(() => { try { return localStorage.getItem("rp_chat_show_ex") === "1"; } catch (_) { return false; } });
  const setShowExSaved = (v) => { setShowEx(v); try { localStorage.setItem("rp_chat_show_ex", v ? "1" : "0"); } catch (_) {} };
  const exOn = showEx || !!threadKey;
  const athlete = athletes.find(a => a.id === athleteId);
  const data = (athleteId && grouped[athleteId]) || { general: [], threads: {} };
  const plan = athleteId ? plans[athleteId] : null;
  const isMine = (m) => m.author === role;

  // v50: one conversation per athlete. Every message shows as a message;
  // messages about an exercise sit under a heading naming the exercise and
  // day. threadKey = the exercise the composer is replying about (null = general).
  const allMsgs = athleteId ? sortMsgs([...data.general, ...Object.values(data.threads).flat()]) : [];
  const shownMsgs = exOn ? allMsgs : data.general;
  const exUnread = athleteId ? unreadFor(Object.values(data.threads).flat(), role).length : 0;
  const unreadIds = unreadFor(shownMsgs, role).map(m => m.id).join(",");
  useEffect(() => {
    if (!athleteId || !unreadIds) return;
    onMarkRead(unreadIds.split(","));
  }, [athleteId, unreadIds]);
  // Scroll to the exercise being replied about, else to the newest message.
  useEffect(() => {
    const el = scrollRef.current; if (!el || !athleteId) return;
    if (threadKey) {
      const hits = el.querySelectorAll(`[data-ex="${String(threadKey).replace(/"/g, "")}"]`);
      const t = hits[hits.length - 1];
      if (t) { t.scrollIntoView({ block: "end" }); return; }
    }
    el.scrollTop = el.scrollHeight;
  }, [athleteId, threadKey, shownMsgs.length, exOn]);

  const sheet = {
    background: C.gray, border: `1px solid ${C.border}`, display: "flex", flexDirection: "column", overflow: "hidden",
    width: "100%", maxWidth: mobile ? "none" : 640, height: mobile ? "92dvh" : "85vh",
    borderRadius: mobile ? "14px 14px 0 0" : 12,
  };
  const iconBtn = { background: "none", border: "none", color: C.muted, fontSize: 20, cursor: "pointer", padding: "4px 8px", lineHeight: 1, touchAction: "manipulation" };

  // ── header ──
  let title = "Messages", subtitle = null, back = null, right = null;
  if (athleteId) {
    title = role === "coach" ? (athlete?.name || "Athlete") : "Messages with Coach";
    if (role === "coach") back = () => setView({ athleteId: null, threadKey: null });
  }

  // ── body ──
  let body;
  if (!athleteId) {
    // coach: athlete list
    const rows = athletes.map(a => {
      const g = grouped[a.id] || { general: [], threads: {} };
      const lists = [g.general, ...Object.values(g.threads)];
      const all = lists.flat();
      const last = all.reduce((x, m) => (!x || String(msgTime(m)) > String(msgTime(x)) ? m : x), null);
      return { a, last, unread: unreadFor(all, "coach").length };
    }).sort((x, y) => (y.last ? String(msgTime(y.last)) : "").localeCompare(x.last ? String(msgTime(x.last)) : "") || x.a.name.localeCompare(y.a.name));
    body = (
      <div style={{ padding: "10px 12px" }}>
        {rows.length === 0 && <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 30 }}>No athletes yet</div>}
        {rows.map(({ a, last, unread }) => (
          <button key={a.id} type="button" onClick={() => setView({ athleteId: a.id, threadKey: null })}
            style={{ width: "100%", textAlign: "left", display: "flex", gap: 10, alignItems: "center", padding: "11px 12px", marginBottom: 6, borderRadius: 10, cursor: "pointer", border: `1px solid ${unread ? C.orange : C.border}`, background: C.gray2, touchAction: "manipulation" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: C.white }}>{a.name}</span>
              </div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {last ? `${last.author === "coach" ? "You: " : ""}${last.body}` : "No messages yet"}
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0 }}>
              {last && <span style={{ ...mono, fontSize: 9, color: C.muted }}>{fmtCommentTime(msgTime(last)).split(" · ")[0]}</span>}
              {unread > 0 && <span style={{ ...mono, fontSize: 10, minWidth: 18, height: 18, borderRadius: 9, background: C.orange, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", padding: "0 5px", boxSizing: "border-box" }}>{unread}</span>}
            </div>
          </button>
        ))}
      </div>
    );
  } else {
    const lastMineId = [...shownMsgs].reverse().find(m => isMine(m) && m.kind !== "note")?.id;
    const rows = [];
    const gap = (a, b) => Math.abs(new Date(msgTime(b)) - new Date(msgTime(a))) / 60000;
    // A "run" = consecutive messages from one author about the same thing, <10 min apart, same day.
    const sameRun = (a, b) => !!(a && b && a.author === b.author && (a.exercise_id || null) === (b.exercise_id || null) && gap(a, b) < 10 && chatDayLabel(msgTime(a)) === chatDayLabel(msgTime(b)));
    // Exercise label shows at the start of each stretch about that exercise (any author).
    const tagStart = (a, b) => !a || (a.exercise_id || null) !== (b.exercise_id || null) || chatDayLabel(msgTime(a)) !== chatDayLabel(msgTime(b)) || a.author !== b.author;
    const latestTagIdx = {};
    shownMsgs.forEach((m, i) => { if (m.exercise_id && tagStart(shownMsgs[i - 1], m)) latestTagIdx[m.exercise_id] = i; });
    let prev = null;
    shownMsgs.forEach((m, i) => {
      const next = shownMsgs[i + 1];
      const day = chatDayLabel(msgTime(m));
      if (!prev || chatDayLabel(msgTime(prev)) !== day) {
        rows.push(<div key={"d" + m.id} style={{ ...mono, fontSize: 10, color: C.muted, textAlign: "center", margin: "14px 0 6px" }}>{day}</div>);
      }
      const key = m.exercise_id || null;
      const startsRun = !sameRun(prev, m);
      const endsRun = !sameRun(m, next);
      let tag = null;
      if (key && tagStart(prev, m)) {
        const thread = data.threads[key] || [];
        const lbl = threadLabel(plan, thread, null);
        tag = (
          <div style={{ display: "flex", alignItems: "center", gap: 6, maxWidth: "82%", marginBottom: 3, flexDirection: isMine(m) ? "row-reverse" : "row" }}>
            <button type="button" onClick={() => setView({ athleteId, threadKey: key })} title="Reply about this exercise"
              style={{ ...mono, fontSize: 10, color: C.purple, background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: isMine(m) ? "right" : "left", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
              💬 {lbl.name}{lbl.where ? ` · ${lbl.where}` : ""}
            </button>
          </div>
        );
      }
      rows.push(<MessageBubble key={m.id} m={m} mine={isMine(m)} role={role} showReceipt={m.id === lastMineId} showMeta={endsRun} tag={tag} tight={!startsRun} />);
      prev = m;
    });
    if (threadKey && !(data.threads[threadKey] || []).length) {
      const lbl = threadLabel(plan, [], view.hint);
      rows.push(<div key="empty-ex" style={{ ...mono, fontSize: 11, color: C.muted, textAlign: "center", padding: "12px 4px" }}>No comments on 💬 {lbl.name} yet — write one below.</div>);
    }
    body = (
      <div style={{ padding: "4px 12px 14px" }}>
        {rows.length === 0 && <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 30 }}>{exOn ? "No messages yet — say hi 👋" : (Object.keys(data.threads).length ? "No chat messages yet. Exercise comments are hidden — tap Exercise comments above to see them." : "No messages yet — say hi 👋")}</div>}
        {rows}
      </div>
    );
  }

  const replyLbl = athleteId && threadKey ? threadLabel(plan, data.threads[threadKey] || [], view.hint) : null;
  const composer = athleteId ? (
    <div style={{ flexShrink: 0 }}>
      {replyLbl && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 12px", borderTop: `1px solid ${C.border}`, background: C.gray2 }}>
          <div style={{ flex: 1, minWidth: 0, ...mono, fontSize: 10, color: C.purple, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            Replying about 💬 {replyLbl.name}{replyLbl.where ? ` · ${replyLbl.where}` : ""}
          </div>
          <button type="button" onClick={() => setView({ athleteId, threadKey: null })} aria-label="Stop replying about this exercise" style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 14, padding: "0 4px", touchAction: "manipulation" }}>✕</button>
        </div>
      )}
      <MessageComposer key={athleteId + "|" + (threadKey || "")} mobile={mobile}
        placeholder={threadKey ? `Reply about ${replyLbl?.name || "this exercise"}…` : (role === "coach" ? `Message ${athlete?.name?.split(" ")[0] || "athlete"}…` : "Message your coach…")}
        onSend={(body) => onSend(athleteId, threadKey || null, body)} />
    </div>
  ) : null;

  return ReactDOM.createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 9990, display: "flex", alignItems: mobile ? "flex-end" : "center", justifyContent: "center", padding: mobile ? 0 : 20 }} onClick={onClose}>
      <div style={sheet} onClick={e => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 8px 10px 6px", borderBottom: `1px solid ${C.border}`, flexShrink: 0 }}>
          {back ? <button type="button" onClick={back} style={iconBtn} aria-label="Back">‹</button> : <span style={{ width: 8 }} />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ ...bebas, fontSize: 18, letterSpacing: 0.5, color: C.white, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</div>
            {subtitle && <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 0.8 }}>{subtitle}</div>}
          </div>
          {right}
          <button type="button" onClick={onClose} style={iconBtn} aria-label="Close">✕</button>
        </div>
        {athleteId && (
          <div style={{ display: "flex", gap: 6, padding: "8px 12px", borderBottom: `1px solid ${C.border}`, flexShrink: 0 }}>
            {[[false, "Chat"], [true, "Chat + exercise comments"]].map(([v, l]) => {
              const on = exOn === v;
              return (
                <button key={l} type="button" onClick={() => { setShowExSaved(v); if (!v && threadKey) setView({ athleteId, threadKey: null }); }}
                  style={{ ...mono, fontSize: 11, padding: "5px 12px", borderRadius: 16, cursor: "pointer", border: `1px solid ${on ? C.orange : C.border}`, background: on ? "rgba(61,158,122,0.12)" : "none", color: on ? C.orange : C.muted, display: "flex", alignItems: "center", gap: 6, touchAction: "manipulation" }}>
                  {l}
                  {v && !exOn && exUnread > 0 && <span style={{ ...mono, fontSize: 9, minWidth: 16, height: 16, borderRadius: 8, background: C.orange, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", padding: "0 4px", boxSizing: "border-box" }}>{exUnread}</span>}
                </button>
              );
            })}
          </div>
        )}
        <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", WebkitOverflowScrolling: "touch" }}>{body}</div>
        {composer}
      </div>
    </div>,
    document.body
  );
}

// ── MIGRATION: old flat plan → weekly plan ────────────────────────────────────
function migratePlan(plan) {
  if (!plan) return { weeks: [{ label: "Week 1", days: [] }], published: [], blockStart: "", blockEnd: "", blockNotes: "" };
  if (plan.weeks) {
    // Rescue images stranded in the dead `blockImage` field (written by an old
    // mobile-editor bug; athletes render `blockImageUrl`).
    if (plan.blockImage && !plan.blockImageUrl) return { ...plan, blockImageUrl: plan.blockImage };
    return plan; // already migrated
  }
  // old format had plan.days
  const days = plan.days || [];
  return {
    weeks: [{ label: "Week 1", days }],
    published: [0],
    blockStart: plan.blockStart || "",
    blockEnd: plan.blockEnd || "",
    blockNotes: plan.blockNotes || "",
  };
}

// ── SUPABASE HELPERS ──────────────────────────────────────────────────────────
// Volume tiers scale the weekly load allowance per unit sleep. med_high = 1.0
// preserves the original behavior (load ratio threshold of 1.0 / 1.3). Higher
// tiers raise the ceiling; lower tiers lower it. The tier id is persisted on
// the athlete row as the text column `volume_tier`.
// Climbing grade dropdown options. "N/A" means the athlete doesn't use that scale.
const V_GRADES = ["N/A", "V0", "V1", "V2", "V3", "V4", "V5", "V6", "V7", "V8", "V9", "V10", "V11", "V12", "V13", "V14", "V15", "V16", "V17"];
const YDS_GRADES = ["N/A", "5.5", "5.6", "5.7", "5.8", "5.9", "5.10a", "5.10b", "5.10c", "5.10d", "5.11a", "5.11b", "5.11c", "5.11d", "5.12a", "5.12b", "5.12c", "5.12d", "5.13a", "5.13b", "5.13c", "5.13d", "5.14a", "5.14b", "5.14c", "5.14d", "5.15a", "5.15b", "5.15c", "5.15d"];
const FREQ_OPTIONS = [1, 2, 3, 4, 5, 6, 7];

// Plain-English explanations for each rec path. Keys match the `reasonKey`
// returned by computeRec. Authored copy — keep these in sync with model rules.
const REASON_TEXT = {
  sleptUnder6: "You slept less than 6 hours last night. Your recovery is impaired and you're at higher risk of injury. Skip today to maximize session quality for next time.",
  recentStrongZero: "You felt pretty weak yesterday, so a rest day is in order!",
  overCumLoad: "You've accumulated some fatigue in the last couple days, so rest up.",
  twoAdjacentHard: "Two back to back training days means it's time for rest. If you slept great you could train light today, but otherwise take it easy.",
  twoAdjacentHardSoftened: "You trained back to back days, but your sleep average is high AND you slept great last night. Train light today or rest up and get after it tomorrow.",
  overLoadCap: "You've exceeded your current training load capacity. Rest up, focus on high quality rested sessions. RecoverBuddy will help you ramp into this volume in no time.",
  reds_lowSleep_lowStrong: "Your sleep average is low and you've been feeling weak. Rest today to avoid frustration or injury.",
  reds_lowSleep_fourStrongDays: "You're not getting enough sleep. Sometimes when we feel strong on low sleep, our connective tissue is doing so much lifting that we're more likely to get hurt. If you're this strong on low sleep, think of what you'll accomplish with better rest!",
  reds_lowStrong_fourStrongDays: "You were feeling great recently, but then things dropped off. Seems like you got psyched, climbed a lot, and now are a little fatigued. Rest up and you'll be back at it in no time.",
  reds_all_three: "You're doing a lot on low sleep. Ease up and rest before you get hurt.",
  lowSleep_only: "You're not sleeping much, so train light today.",
  lowStrong_only: "You're sleeping well but you haven't been feeling good on the wall. Take it easier and train light today.",
  fourStrongDays_only: "You've been having consistently strong sessions. As odd as it may sound, sustained good performance stresses connective tissue even when nothing feels wrong. Ease up today before something tweaks so you can keep making gains.",
  fiveStrongDays: "You've been feeling strong at your current volume, so take a rest day and we'll up the volume going forward.",
  none: "You're resting well and you're not overly fatigued. Get after it.",
};

const VOLUME_TIERS = [
  { id: "low",       label: "Low",       multiplier: 0.5   },
  { id: "med_low",   label: "Med-Low",   multiplier: 0.875 },
  { id: "med_high",  label: "Med-High",  multiplier: 1.0   },
  { id: "high",      label: "High",      multiplier: 1.25  },
  { id: "very_high", label: "Very High", multiplier: 1.5   },
];
const DEFAULT_VOLUME_TIER = "med_high";
const getVolumeMultiplier = (athlete) => {
  const tier = VOLUME_TIERS.find(t => t.id === (athlete?.volume_tier || DEFAULT_VOLUME_TIER));
  return tier ? tier.multiplier : 1.0;
};

// BUGFIX v26: Supabase does NOT throw on query errors — it resolves with
// { data: null, error }. All boot-critical fetchers previously ignored
// `error`, so a failed request produced an empty-but-"successful" boot:
// the athlete saw zero checkboxes/notes while comments (fetched later,
// separately) still appeared. Now they throw, so the boot try/catch shows
// the retry screen instead of silently rendering empty state.
async function dbGetAthletes() { const { data, error } = await sb.from("athletes").select("*"); if (error) throw error; return data || []; }
async function dbUpsertAthlete(a) {
  // Survey fields (age, grades, frequency) are intentionally NOT included
  // here — they're only ever written via the athlete-side survey submit.
  // Coach edits don't touch them, which prevents accidental overwrites
  // when the coach's local state hasn't yet reflected a recent survey save.
  await sb.from("athletes").upsert({
    id: a.id, name: a.name, type: a.type, level: a.level, coach_id: a.coach_id || null,
    volume_tier: a.volume_tier || DEFAULT_VOLUME_TIER,
    has_plan: a.has_plan ?? true,
    has_recoverbuddy: a.has_recoverbuddy ?? false,
  });
}
async function dbDeleteAthlete(id) { await sb.from("athletes").delete().eq("id", id); }
async function dbGetPlans() {
  const { data, error } = await sb.from("plans").select("*");
  if (error) throw error;
  const result = {};
  (data || []).forEach(row => { result[row.athlete_id] = migratePlan(row.data); });
  return result;
}
// v45: find the exercise a comment refers to. Comments store the week/day the
// athlete was VIEWING; a multi-day exercise actually lives on its home day, so
// a direct lookup missed and the inbox showed the raw ID ("y9yi0o2") — and the
// coach reply skipped the shared slot the athlete's card reads. Search the
// stored day, then the rest of that week, then the whole plan.
function findPlanExercise(plan, weekIdx, dayIdx, exId) {
  const weeks = plan?.weeks || [];
  const inDay = (wk, di) => wk?.days?.[di]?.exercises?.find(e => e && e.id === exId);
  let ex = inDay(weeks[weekIdx], dayIdx);
  if (ex) return ex;
  const wk = weeks[weekIdx];
  for (let di = 0; di < (wk?.days?.length || 0); di++) { ex = inDay(wk, di); if (ex) return ex; }
  for (let wi = 0; wi < weeks.length; wi++) {
    for (let di = 0; di < (weeks[wi]?.days?.length || 0); di++) { ex = inDay(weeks[wi], di); if (ex) return ex; }
  }
  return null;
}

async function dbSaveAthleteComment(athleteId, weekIdx, dayIdx, exId, body) {
  try {
    const { data: ex } = await sb.from('exercise_comments').select('id').eq('athlete_id', athleteId).eq('exercise_id', exId).eq('author', 'athlete').order('created_at', { ascending: false });
    if (ex?.length) {
      await sb.from('exercise_comments').update({ body, read_by_coach: false, created_at: new Date().toISOString() }).eq('id', ex[0].id);
      // Self-heal: remove duplicate rows left by the old check-then-insert race
      if (ex.length > 1) await sb.from('exercise_comments').delete().in('id', ex.slice(1).map(r => r.id));
    }
    else await sb.from('exercise_comments').insert({ athlete_id: athleteId, plan_week: weekIdx, plan_day: dayIdx, exercise_id: exId, author: 'athlete', body, read_by_coach: false, read_by_athlete: true });
  } catch(e) { console.warn('[comment] athlete save failed:', e); }
}
async function dbSaveCoachReply(athleteId, weekIdx, dayIdx, exId, body) {
  try {
    const { data: ex } = await sb.from('exercise_comments').select('id').eq('athlete_id', athleteId).eq('exercise_id', exId).eq('author', 'coach').order('created_at', { ascending: false });
    if (ex?.length) {
      await sb.from('exercise_comments').update({ body, read_by_athlete: false, created_at: new Date().toISOString() }).eq('id', ex[0].id);
      if (ex.length > 1) await sb.from('exercise_comments').delete().in('id', ex.slice(1).map(r => r.id));
    }
    else await sb.from('exercise_comments').insert({ athlete_id: athleteId, plan_week: weekIdx, plan_day: dayIdx, exercise_id: exId, author: 'coach', body, read_by_athlete: false, read_by_coach: true });
  } catch(e) { console.warn('[comment] coach reply failed:', e); }
}
async function dbGetUnreadComments(ids) {
  try { const { data } = await sb.from('exercise_comments').select('*').in('athlete_id', ids).eq('author', 'athlete').eq('read_by_coach', false); return data || []; } catch(e) { return []; }
}
async function dbGetCommentsForAthlete(athleteId) {
  try { const { data } = await sb.from('exercise_comments').select('*').eq('athlete_id', athleteId).order('created_at', { ascending: false }); return data || []; } catch(e) { return []; }
}
// v28: full comment table for the athlete-separated inbox — previously the
// global inbox only fetched threads for athletes with UNREAD notes, so
// already-read conversations were invisible.
async function dbGetAllComments() {
  try { const { data } = await sb.from('exercise_comments').select('*').order('created_at', { ascending: false }); return data || []; } catch(e) { return []; }
}

// ── v29: billing reminders (admin only) ─────────────────────────────
// Table: billing (athlete_id text pk, bill_day int, last_marked date)
async function dbGetBilling() {
  try { const { data } = await sb.from('billing').select('*'); return data || []; } catch(e) { return []; }
}
async function dbUpsertBilling(athleteId, fields) {
  try { await sb.from('billing').upsert({ athlete_id: athleteId, ...fields }); } catch(e) {}
}
// ── v31: athlete activity + weeks-left roster alerts ────────────────
// Table: athlete_activity (athlete_id text pk, last_active date)
let _lastActivityTouch = null; // stamp at most once per day per session
async function dbTouchActivity(athleteId) {
  const today = new Date().toLocaleDateString('en-CA');
  if (_lastActivityTouch === athleteId + today) return;
  _lastActivityTouch = athleteId + today;
  try { await sb.from('athlete_activity').upsert({ athlete_id: athleteId, last_active: today }); } catch(e) {}
}
async function dbGetActivity() {
  try { const { data } = await sb.from('athlete_activity').select('*'); return data || []; } catch(e) { return []; }
}
// ── v32: per-coach to-do note ───────────────────────────────────────
// Table: coach_notes (coach_id text pk, body text)
async function dbGetCoachNote(coachKey) {
  try { const { data } = await sb.from('coach_notes').select('*').eq('coach_id', coachKey).maybeSingle(); return data?.body || ""; } catch(e) { return ""; }
}
async function dbSaveCoachNote(coachKey, body) {
  try { await sb.from('coach_notes').upsert({ coach_id: coachKey, body }); } catch(e) {}
}
// v39: pinned-week math lives here (was copy-pasted in 3 places).
// Override shapes:
//   { weekIdx, setOnDate, changeoverDay }  changeoverDay 0=Sun..6=Sat — advances
//       one week on each changeover day strictly AFTER setOnDate.
//   { weekIdx, setOnDate }  (pre-v39) — advances every 7 days from setOnDate.
//   number (legacy) — static.
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function parseLocalDate(str) { const [y, m, d] = String(str).split("-").map(Number); return new Date(y, m - 1, d); }
function daysBetween(a, b) { return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000); }
// First changeover date strictly after `anchor`.
function firstChangeoverAfter(anchor, cd) {
  const add = ((cd - anchor.getDay() + 7) % 7) || 7;
  return new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + add);
}
// Raw (unclamped) weeks advanced since the pin, as of `today`.
function pinWeeksSince(ov, today) {
  const anchor = parseLocalDate(ov.setOnDate);
  if (typeof ov.changeoverDay === "number") {
    const first = firstChangeoverAfter(anchor, ov.changeoverDay);
    const d = daysBetween(first, today);
    return d < 0 ? 0 : 1 + Math.floor(d / 7);
  }
  return Math.max(0, Math.floor(daysBetween(anchor, today) / 7));
}
function overrideWeekIdx(ov, weeksLen) {
  if (ov == null || !weeksLen) return null;
  if (typeof ov === "object" && typeof ov.weekIdx === "number" && typeof ov.setOnDate === "string") {
    const now = new Date(); now.setHours(0, 0, 0, 0);
    return Math.min(ov.weekIdx + pinWeeksSince(ov, now), weeksLen - 1);
  }
  if (typeof ov === "number") return Math.min(ov, weeksLen - 1);
  return null;
}
// Next date the pinned week will roll over (null if none / unknown day).
function nextChangeoverDate(ov) {
  if (!ov || typeof ov !== "object" || typeof ov.changeoverDay !== "number") return null;
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const anchor = parseLocalDate(ov.setOnDate);
  const base = now < anchor ? anchor : now;
  return firstChangeoverAfter(base, ov.changeoverDay);
}

// Current week for a plan: pinned override (auto-advancing from its anchor
// date) wins; else derived from blockStart. Mirrors the plan-editor logic.
function computeCurrentWeekIdx(plan) {
  const weeksLen = plan?.weeks?.length || 0;
  if (!weeksLen) return null;
  const ov = plan?.currentWeekOverride;
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const ovIdx = overrideWeekIdx(ov, weeksLen);
  if (ovIdx != null) return ovIdx;
  if (!plan?.blockStart) return null;
  const [sy, sm, sd] = plan.blockStart.split("-").map(Number);
  const start = new Date(sy, sm - 1, sd);
  if (now < start) return null;
  return Math.min(Math.floor((now - start) / (7 * 24 * 60 * 60 * 1000)), weeksLen - 1);
}
// Visible (published) weeks remaining, counting the current week itself.
// null = can't tell (no plan / nothing published / block not started).
function visibleWeeksLeft(plan) {
  const cur = computeCurrentWeekIdx(plan);
  const pub = plan?.published || [];
  if (cur == null || !pub.length) return null;
  return pub.filter(i => i >= cur).length;
}

// Given a monthly bill day (1–31) and the last date marked charged,
// classify: unset / paid (with next due) / due (with days overdue).
// Short months clamp the day (bill_day 31 → Feb 28/29).
function billingInfo(bill_day, last_marked) {
  if (!bill_day || bill_day < 1) return { state: 'unset' };
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const occ = (y, m) => { const dim = new Date(y, m + 1, 0).getDate(); return new Date(y, m, Math.min(bill_day, dim)); };
  const y = now.getFullYear(), m = now.getMonth();
  const thisOcc = occ(y, m);
  const lastDue = thisOcc <= now ? thisOcc : occ(y, m - 1);
  const nextDue = thisOcc <= now ? occ(y, m + 1) : thisOcc;
  const marked = last_marked ? new Date(String(last_marked).slice(0, 10) + 'T00:00:00') : null;
  if (marked && marked >= lastDue) return { state: 'paid', nextDue };
  const daysOver = Math.round((now - lastDue) / 86400000);
  return { state: 'due', lastDue, daysOver, nextDue };
}
async function dbMarkCommentsReadByCoach(athleteId) {
  try { await sb.from('exercise_comments').update({ read_by_coach: true }).eq('athlete_id', athleteId).eq('author', 'athlete'); } catch(e) {}
}
async function dbMarkCommentsReadByAthlete(athleteId) {
  try { await sb.from('exercise_comments').update({ read_by_athlete: true }).eq('athlete_id', athleteId).eq('author', 'coach'); } catch(e) {}
}
// v28: mark a SINGLE reply read. The old flow marked ALL replies read when
// the athlete tapped the banner, even though it navigated to only the first
// one — remaining replies silently disappeared from the banner unseen.
async function dbMarkReplyRead(commentId) {
  try { await sb.from('exercise_comments').update({ read_by_athlete: true }).eq('id', commentId).eq('author', 'coach'); } catch(e) {}
}

async function dbUpsertPlan(athleteId, planData) { await sb.from("plans").upsert({ athlete_id: athleteId, data: planData }); }
async function dbSaveArchive(athleteId, label, planData, progressData) {
  await sb.from("plan_archives").insert({ athlete_id: athleteId, label, plan_data: planData, progress_data: progressData || null });
}
async function dbGetArchives(athleteId) {
  const { data } = await sb.from("plan_archives").select("*").eq("athlete_id", athleteId).order("archived_at", { ascending: false });
  return data || [];
}
async function dbBackupPlan(athleteId, planData, backupType = 'edit') {
  try {
    const limit = backupType === 'daily' ? 90 : 50;
    const { data: existing } = await sb.from("plan_backups").select("id").eq("athlete_id", athleteId).eq("backup_type", backupType).order("saved_at", { ascending: true });
    if (existing && existing.length >= limit) {
      const toDelete = existing.slice(0, existing.length - limit + 1).map(r => r.id);
      await sb.from("plan_backups").delete().in("id", toDelete);
    }
    await sb.from("plan_backups").insert({ athlete_id: athleteId, data: planData, backup_type: backupType });
  } catch(e) { console.warn("Backup failed:", e); }
}
async function uploadExerciseImage(file, exId) {
  const ext = file.name.split('.').pop();
  const path = `${exId}-${Date.now()}.${ext}`;
  const { error } = await sb.storage.from('exercise-images').upload(path, file, { upsert: true, contentType: file.type });
  if (error) throw error;
  const { data } = sb.storage.from('exercise-images').getPublicUrl(path);
  return data.publicUrl;
}

async function dbBackupProgress(athleteId, progressData, backupType = 'edit') {
  try {
    const limit = backupType === 'daily' ? 90 : 50;
    const { data: existing } = await sb.from("progress_backups").select("id").eq("athlete_id", athleteId).eq("backup_type", backupType).order("saved_at", { ascending: true });
    if (existing && existing.length >= limit) {
      const toDelete = existing.slice(0, existing.length - limit + 1).map(r => r.id);
      await sb.from("progress_backups").delete().in("id", toDelete);
    }
    await sb.from("progress_backups").insert({ athlete_id: athleteId, data: progressData, backup_type: backupType });
  } catch(e) { console.warn("Progress backup failed:", e); }
}
async function dbBackupFatigueLogs(athleteId, logsData, backupType = 'edit') {
  try {
    const limit = backupType === 'daily' ? 90 : 50;
    const { data: existing } = await sb.from("fatigue_log_backups").select("id").eq("athlete_id", athleteId).eq("backup_type", backupType).order("saved_at", { ascending: true });
    if (existing && existing.length >= limit) {
      const toDelete = existing.slice(0, existing.length - limit + 1).map(r => r.id);
      await sb.from("fatigue_log_backups").delete().in("id", toDelete);
    }
    await sb.from("fatigue_log_backups").insert({ athlete_id: athleteId, data: logsData, backup_type: backupType });
  } catch(e) { console.warn("Fatigue log backup failed:", e); }
}
async function dbGetProgress() {
  const { data, error } = await sb.from("progress").select("*");
  if (error) throw error;
  const result = {};
  (data || []).forEach(row => { result[row.athlete_id] = row.data; });
  return result;
}
async function dbUpsertProgress(athleteId, progressData) { const { error } = await sb.from("progress").upsert({ athlete_id: athleteId, data: progressData }); if (error) throw error; }

// ── v44: progress saves ─────────────────────────────────────────────────────
// Bug: every progress write sent the athlete's ENTIRE progress record, fire-
// and-forget, errors ignored. So (a) a device with an older copy — e.g. the
// coach replying to a note from a session loaded before the athlete logged —
// overwrote the athlete's checkmarks, (b) taps sent in quick succession could
// land out of order (older record last), (c) a failed save on gym wifi was
// silently dropped. Notes still reached the inbox because they're saved to
// exercise_comments separately.
// Fix: write ONE exercise entry at a time through the progress_patch RPC
// (atomic, merges into the stored row, never touches other entries), queued
// per athlete, retried, and surfaced in a toast if it still fails. Until the
// SQL function exists it falls back to read-merge-write of the stored row.
let _patchRpc = null;            // null unknown, true ok, false missing
const _progressChains = {};      // per-athlete write queue
const _failedProgress = [];      // writes that exhausted retries
const _progressListeners = new Set();
function onProgressSaveFailures(fn) { _progressListeners.add(fn); fn(_failedProgress.length); return () => _progressListeners.delete(fn); }
function _emitProgressFailures() { _progressListeners.forEach(f => f(_failedProgress.length)); }
const _isMissingFn = (err) => !!err && (err.code === "PGRST202" || err.code === "42883" || /could not find the function|function .* does not exist/i.test(err.message || ""));
async function _progressPatchOnce(aid, dayKey, exId, value) {
  if (_patchRpc !== false) {
    const { error } = await sb.rpc("progress_patch", { p_athlete_id: aid, p_day_key: dayKey, p_ex_id: exId, p_value: value });
    if (!error) { _patchRpc = true; return; }
    if (_isMissingFn(error)) { _patchRpc = false; console.warn("[progress] progress_patch RPC missing — using full-record writes. Run the v44 SQL."); }
    else throw error;
  }
  // Fallback (SQL not run yet): read the stored row, merge just this entry,
  // write it back. Same merge rules as the SQL function; only a narrow race
  // between two devices saving at the same instant remains.
  const { data: row, error: readErr } = await sb.from("progress").select("data").eq("athlete_id", aid).maybeSingle();
  if (readErr) throw readErr;
  const stored = (row && row.data && typeof row.data === "object") ? row.data : {};
  let merged;
  if (exId == null) merged = { ...stored, [dayKey]: value };
  else {
    const day = (stored[dayKey] && typeof stored[dayKey] === "object" && !Array.isArray(stored[dayKey])) ? stored[dayKey] : {};
    const entry = (day[exId] && typeof day[exId] === "object") ? day[exId] : {};
    merged = { ...stored, [dayKey]: { ...day, [exId]: { ...entry, ...value } } };
  }
  await dbUpsertProgress(aid, merged);
}
async function _withRetry(fn) {
  let last;
  for (const wait of [0, 1000, 3000, 8000]) {
    if (wait) await new Promise(r => setTimeout(r, wait));
    try { await fn(); return true; } catch (e) { last = e; }
  }
  console.warn("[progress] save failed after retries:", last);
  return false;
}
function saveProgressEntry(aid, dayKey, exId, value) {
  const prev = _progressChains[aid] || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    const ok = await _withRetry(() => _progressPatchOnce(aid, dayKey, exId, value));
    if (!ok) { _failedProgress.push({ aid, dayKey, exId, value }); _emitProgressFailures(); }
  });
  _progressChains[aid] = next;
  return next;
}
function retryFailedProgress() {
  const items = _failedProgress.splice(0);
  _emitProgressFailures();
  items.forEach(i => saveProgressEntry(i.aid, i.dayKey, i.exId, i.value));
}
if (typeof window !== "undefined") window.addEventListener("online", () => { if (_failedProgress.length) retryFailedProgress(); });
// Sign-in: every athlete and coach has a real Supabase account. Passwords are
// stored hashed by Supabase and never come back to the app. Coaches can set a
// new password but can't read one.
// Which athletes (and, for the admin, which coaches) have a password set.
async function dbGetPasswordStatus() {
  const { data, error } = await sb.rpc("rp_password_status");
  if (error) throw error;
  const result = {};
  (data || []).forEach(row => { if (row.kind === "athlete") result[row.ref_id] = true; });
  return result;
}
// kind: "athlete" | "coach" | "admin". A blank athlete password removes it.
async function dbSetPassword(kind, id, password) {
  const { error } = await sb.rpc("rp_set_password", { p_kind: kind, p_id: id, p_password: password });
  if (error) throw error;
}
async function dbGetCoaches() { const { data, error } = await sb.from("coaches").select("id,name"); if (error) throw error; return data || []; }
async function dbAddCoach(c) { const { error } = await sb.from("coaches").insert({ id: c.id, name: c.name, password: c.password }); if (error) throw error; }
async function dbRenameCoach(id, name) { const { error } = await sb.from("coaches").update({ name }).eq("id", id); if (error) throw error; }
// Map a signed-in Supabase user to the app's session shape.
function sessionFromAuth(authSession) {
  const md = authSession?.user?.app_metadata || {};
  if (md.rp_role === "athlete" && md.athlete_id) return { role: "athlete", athleteId: md.athlete_id };
  if (md.rp_role === "admin") return { role: "coach", isAdmin: true };
  if (md.rp_role === "coach" && md.coach_id) return { role: "coach", isAdmin: false, coachId: md.coach_id };
  return null;
}
// Returns the session on success, or an error message.
async function signInWithName(kind, name, password) {
  const { data: email, error: lookupError } = await sb.rpc("rp_login_email", { p_kind: kind, p_name: name || "" });
  if (lookupError) return { error: "Couldn't connect. Check your connection and try again." };
  if (!email) {
    if (kind !== "athlete") return { error: "Incorrect name or password." };
    const { data: status } = await sb.rpc("rp_login_athlete_status", { p_name: name || "" });
    if (status === "no_password") return { error: "No password set. Contact your coach." };
    return { error: "Name not found. Check your spelling (use your full name)." };
  }
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("invalid")) return { error: kind === "athlete" ? "Incorrect password." : "Incorrect name or password." };
    return { error: "Couldn't sign in. Check your connection and try again." };
  }
  const s = sessionFromAuth(data.session);
  if (!s) { await sb.auth.signOut(); return { error: "This account isn't set up yet. Contact your coach." }; }
  return { session: s };
}
async function dbDeleteCoach(id) { await sb.from("coaches").delete().eq("id", id); }
async function dbGetTemplates(coachId) {
  const q = coachId ? sb.from("templates").select("*").eq("coach_id", coachId) : sb.from("templates").select("*").is("coach_id", null);
  const { data } = await q.order("created_at", { ascending: false });
  return data || [];
}
async function dbSaveTemplate(t) { await sb.from("templates").upsert({ id: t.id, coach_id: t.coachId || null, name: t.name, type: t.type, data: t.data }); }
async function dbDeleteTemplate(id) { await sb.from("templates").delete().eq("id", id); }
async function dbGetAthletesByCoach(coachId) { const { data } = await sb.from("athletes").select("*").eq("coach_id", coachId); return data || []; }

// Sortable library. All helpers degrade gracefully if tables don't exist yet.
async function dbGetLibraryCategories() { try { const { data } = await sb.from("library_categories").select("*").order("sort_order"); return data || []; } catch(e) { return []; } }
async function dbGetLibraryExercises() { try { const { data } = await sb.from("library_exercises").select("*").order("sort_order"); return (data || []).map(normalizePhases); } catch(e) { return []; } }
async function dbAddLibraryCategory(name, color, sortOrder) { const { data, error } = await sb.from("library_categories").insert({ name, color, sort_order: sortOrder }).select().single(); return { data, error }; }
async function dbUpdateLibraryCategory(id, patch) { const { error } = await sb.from("library_categories").update(patch).eq("id", id); return { error }; }
async function dbDeleteLibraryCategory(id) { const { error } = await sb.from("library_categories").delete().eq("id", id); return { error }; }
async function dbAddLibraryExercise(row) { const { data, error } = await sb.from("library_exercises").insert(row).select().single(); return { data, error }; }
async function dbUpdateLibraryExercise(id, patch) { const { error } = await sb.from("library_exercises").update(patch).eq("id", id); return { error }; }
async function dbDeleteLibraryExercise(id) { const { error } = await sb.from("library_exercises").delete().eq("id", id); return { error }; }
async function dbSaveExercisePositions(rows) {
  // rows: [{ id, name, category_id, sort_order }]. name must be included:
  // upsert's INSERT stage enforces NOT NULL on name even when the row exists
  // and only the ON CONFLICT UPDATE will actually run.
  if (!rows.length) return { error: null };
  const { error } = await sb.from("library_exercises").upsert(rows, { onConflict: "id" });
  return { error };
}
async function dbSeedLibraryFromDefaults() {
  // One-time migration: turn the hardcoded library into sortable DB rows.
  const catNames = Object.keys(BASE_LIBRARY_SNAPSHOT);
  const { data: catRows, error: catErr } = await sb.from("library_categories")
    .insert(catNames.map((n, i) => ({ name: n, color: LIB_PALETTE[i % LIB_PALETTE.length], sort_order: i }))).select();
  if (catErr) return { error: catErr };
  const exRows = [];
  for (const c of catRows) {
    const names = [...(BASE_LIBRARY_SNAPSHOT[c.name] || [])].sort((a, b) => a.localeCompare(b));
    names.forEach((n, i) => exRows.push({ name: n, category_id: c.id, sets: "", notes: "", sort_order: i }));
  }
  const { error: exErr } = await sb.from("library_exercises").insert(exRows);
  return { error: exErr };
}
async function dbUpsertAthleteWithCoach(a) {
  // Survey fields are intentionally NOT included — see dbUpsertAthlete comment.
  await sb.from("athletes").upsert({
    id: a.id, name: a.name, type: a.type, level: a.level, coach_id: a.coach_id,
    volume_tier: a.volume_tier || DEFAULT_VOLUME_TIER,
    has_plan: a.has_plan ?? true,
    has_recoverbuddy: a.has_recoverbuddy ?? false,
  });
}
async function dbUploadBlockImage(athleteId, file) {
  const ext = file.name.split(".").pop();
  const path = `${athleteId}/block-image.${ext}`;
  await sb.storage.from("athlete-images").remove([path]);
  const { error } = await sb.storage.from("athlete-images").upload(path, file, { upsert: true, contentType: file.type });
  if (error) throw error;
  const { data } = sb.storage.from("athlete-images").getPublicUrl(path);
  return data.publicUrl + "?t=" + Date.now();
}
async function dbDeleteBlockImage(url) {
  if (!url) return;
  const idx = url.indexOf('athlete-images/');
  if (idx === -1) return;
  const path = url.slice(idx + 'athlete-images/'.length).split('?')[0];
  await sb.storage.from('athlete-images').remove([decodeURIComponent(path)]);
}

// ── COMPONENTS ────────────────────────────────────────────────────────────────
function Badge({ type }) {
  const map = { "Youth Comp": { bg: "rgba(91,127,166,0.1)", color: "#4a7aab" }, "Adult Performance": { bg: "rgba(61,158,122,0.15)", color: C.orange }, "Adult Recreational": { bg: "rgba(194,130,50,0.12)", color: "#a06818" } };
  const s = map[type] || map["Adult Recreational"];
  return <span style={{ ...mono, fontSize: 10, letterSpacing: 1, textTransform: "uppercase", padding: "2px 7px", borderRadius: 3, background: s.bg, color: s.color }}>{type}</span>;
}

function WeekBadge({ plan }) {
  if (!plan?.blockStart || !plan?.blockEnd) return null;
  const [sy, sm, sd] = plan.blockStart.split("-").map(Number);
  const [ey, em, ed] = plan.blockEnd.split("-").map(Number);
  const start = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  const now = new Date(); now.setHours(0, 0, 0, 0);
  if (now > end) return null;
  let label;
  if (now < start) {
    const daysUntil = Math.round((start - now) / (24 * 60 * 60 * 1000));
    const dayName = start.toLocaleDateString("en-US", { weekday: "long" });
    label = daysUntil === 1 ? "Block starts tomorrow" : daysUntil <= 6 ? `Block starts ${dayName}` : daysUntil === 7 ? "Block starts in one week" : `Block starts in ${daysUntil} days`;
  } else {
    const totalWeeks = Math.ceil((end - start) / (7 * 24 * 60 * 60 * 1000));
    const currentWeek = Math.min(Math.ceil((now - start + 1) / (7 * 24 * 60 * 60 * 1000)), totalWeeks);
    label = `Week ${currentWeek} of ${totalWeeks}`;
  }
  return <span style={{ ...mono, fontSize: 10, color: C.muted, background: C.gray2, border: `1px solid ${C.border}`, padding: "4px 10px", borderRadius: 5 }}>{label}</span>;
}

// ── RICH TEXT EDITOR ──────────────────────────────────────────────────────────
function renderMarkdown(text, textColor) {
  const tc = textColor || C.white;
  if (!text) return null;
  const lines = String(text).split('\n');
  const els = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('# ')) {
      els.push(<div key={i} style={{ fontFamily:"'Fraunces',serif", fontSize: 22, letterSpacing: 1, color:tc, marginBottom: 6, marginTop: i>0?12:0 }}>{line.slice(2)}</div>);
    } else if (line.startsWith('## ')) {
      els.push(<div key={i} style={{ fontFamily:"'Plus Jakarta Sans',sans-serif", fontSize: 15, fontWeight: 700, color:tc, marginBottom: 4, marginTop: i>0?10:0 }}>{line.slice(3)}</div>);
    } else if (line.startsWith('- ') || line.startsWith('• ') || line.startsWith('* ')) {
      const items = [];
      while (i < lines.length && (lines[i].startsWith('- ') || lines[i].startsWith('• ') || lines[i].startsWith('* '))) {
        items.push(<li key={i} style={{ marginBottom: 3 }}>{inlineFormat(lines[i].slice(2))}</li>);
        i++;
      }
      els.push(<ul key={'ul'+i} style={{ paddingLeft: 18, marginBottom: 8, marginTop: 2 }}>{items}</ul>);
      continue;
    } else if (/^\d+\. /.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) {
        const content = lines[i].replace(/^\d+\. /, '');
        items.push(<li key={i} style={{ marginBottom: 3 }}>{inlineFormat(content)}</li>);
        i++;
      }
      els.push(<ol key={'ol'+i} style={{ paddingLeft: 20, marginBottom: 8, marginTop: 2 }}>{items}</ol>);
      continue;
    } else if (line.trim() === '') {
      els.push(<div key={i} style={{ height: 6 }} />);
    } else {
      els.push(<div key={i} style={{ marginBottom: 4, lineHeight: 1.65 }}>{inlineFormat(line)}</div>);
    }
    i++;
  }
  return els;
}

function inlineFormat(text) {
  const parts = [];
  let rest = text;
  let key = 0;
  while (rest.length > 0) {
    const boldMatch = rest.match(/^\*\*(.+?)\*\*/);
    const italicMatch = rest.match(/^\*(.+?)\*/);
    const boldItalicMatch = rest.match(/^\*\*\*(.+?)\*\*\*/);
    if (boldItalicMatch && rest.startsWith('***')) {
      parts.push(<strong key={key++}><em>{boldItalicMatch[1]}</em></strong>);
      rest = rest.slice(boldItalicMatch[0].length);
    } else if (boldMatch && rest.startsWith('**')) {
      parts.push(<strong key={key++}>{boldMatch[1]}</strong>);
      rest = rest.slice(boldMatch[0].length);
    } else if (italicMatch && rest.startsWith('*')) {
      parts.push(<em key={key++}>{italicMatch[1]}</em>);
      rest = rest.slice(italicMatch[0].length);
    } else {
      const next = rest.search(/\*\*\*|\*\*|\*/);
      if (next === -1) { parts.push(rest); rest = ''; }
      // v37: unpaired "*" (e.g. "RPE 8*", "3 x 5 * 2") — previously next===0
      // sliced nothing and looped forever, freezing the app. Emit it literally.
      else if (next === 0) { parts.push(rest[0]); rest = rest.slice(1); }
      else { parts.push(rest.slice(0, next)); rest = rest.slice(next); }
    }
  }
  return parts.length === 1 && typeof parts[0] === 'string' ? parts[0] : <span>{parts}</span>;
}

function RichTextEditor({ value, onChange, placeholder, rows = 4 }) {
  const [focused, setFocused] = useState(false);
  const ref = React.useRef(null);

  const wrap = (before, after) => {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const sel = value.slice(start, end);
    const newVal = value.slice(0, start) + before + sel + after + value.slice(end);
    onChange(newVal);
    setTimeout(() => {
      el.focus();
      el.selectionStart = start + before.length;
      el.selectionEnd = end + before.length;
    }, 0);
  };

  const insertBullet = () => {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const newVal = value.slice(0, lineStart) + '- ' + value.slice(lineStart);
    onChange(newVal);
    setTimeout(() => { el.focus(); el.selectionStart = el.selectionEnd = start + 2; }, 0);
  };

  const insertNumbered = () => {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const newVal = value.slice(0, lineStart) + '1. ' + value.slice(lineStart);
    onChange(newVal);
    setTimeout(() => { el.focus(); el.selectionStart = el.selectionEnd = start + 3; }, 0);
  };

  const toolBtn = (label, action) => (
    <button key={label} onMouseDown={e => { e.preventDefault(); action(); }}
      style={{ ...mono, fontSize: 11, padding: "4px 9px", borderRadius: 4, border: `1px solid ${C.border}`, background: C.gray, color: C.white, cursor: "pointer", fontWeight: label==="B"?700:"normal", fontStyle: label==="I"?"italic":"normal" }}>{label}</button>
  );

  return (
    <div style={{ border: `1px solid ${focused ? C.orange : C.border}`, borderRadius: 8, overflow: "hidden", background: C.gray2 }}>
      <div style={{ display: "flex", gap: 4, padding: "6px 8px", borderBottom: `1px solid ${C.border}`, background: C.gray2, flexWrap: "wrap" }}>
        {toolBtn("B", () => wrap("**", "**"))}
        {toolBtn("I", () => wrap("*", "*"))}
        {toolBtn("H1", () => wrap("# ", ""))}
        {toolBtn("H2", () => wrap("## ", ""))}
        {toolBtn("•", insertBullet)}
        {toolBtn("1.", insertNumbered)}
      </div>
      <textarea ref={ref} value={value} onChange={e => onChange(e.target.value)}
        placeholder={placeholder} rows={rows}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{ width: "100%", background: "transparent", border: "none", color: C.white, fontSize: 13, lineHeight: 1.6, resize: "vertical", outline: "none", padding: "10px 12px", fontFamily: "'Plus Jakarta Sans', sans-serif" }} />
    </div>
  );
}

// ── EXERCISE CARD ─────────────────────────────────────────────────────────────
function ExerciseCard({ ex, ep = {}, onToggle, onNote, onMoveToOverflow, onRestoreDay, onEdit, isOverflow, isShared, sourceDayLabel, alsoOnLabels, deferLabel, highlight = false, thread, onOpenThread }) {
  const checked = !!ep.checked;
  const note = ep.note || "";
  const selectedOption = ep.selectedOption ?? null;
  const deferToOtherDay = false; // v43: deferred cards move to the "Deferred" list, so the box is never shown ticked
  const [editing, setEditing] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [draft, setDraft] = useState({ text: ex.text, sets: ex.sets || "", notes: ex.notes || "", category: ex.category || "", videoUrl: ex.videoUrl || "", videoStart: ex.videoStart || "" });
  const hasOptions = ex.options && ex.options.length > 0;
  const videoMeta = getVideoMeta(ex.videoUrl);
  const inp = { width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "8px 10px", color: C.white, fontSize: 13, outline: "none", ...mono };

  return (
    <div id={"excard-" + ex.id} style={{ background: checked ? "rgba(61,158,122,0.06)" : isOverflow ? "rgba(91,127,166,0.07)" : C.gray, border: `1px solid ${highlight ? C.orange : editing ? C.orange : checked ? "rgba(61,158,122,0.4)" : isOverflow ? "rgba(91,127,166,0.25)" : C.border}`, borderRadius: 10, padding: "16px", transition: "all 0.15s", boxShadow: highlight ? `0 0 0 3px rgba(61,158,122,0.35)` : "none" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 14 }}>
        <button onClick={onToggle} style={{ width: 26, height: 26, minWidth: 26, borderRadius: 6, border: `2px solid ${checked ? "#2aaa5e" : C.gray3}`, background: checked ? "#2aaa5e" : "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", marginTop: 2, transition: "all 0.15s", flexShrink: 0 }}>
          {checked && <span style={{ color: "#fff", fontSize: 14, fontWeight: 700, lineHeight: 1 }}>✓</span>}
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          {editing ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <input value={draft.text} onChange={e => setDraft(d => ({ ...d, text: e.target.value }))} autoFocus style={{ ...inp, fontSize: 14, fontWeight: 500 }} />
              <input value={draft.sets} onChange={e => setDraft(d => ({ ...d, sets: e.target.value }))} placeholder="Sets / volume" style={inp} />
              <RichTextEditor value={draft.notes} onChange={v => setDraft(d => ({ ...d, notes: v }))} placeholder="Coach notes..." rows={3} />
              <input value={draft.videoUrl||""} onChange={e => setDraft(d => ({ ...d, videoUrl: e.target.value }))} placeholder="Video URL (YouTube, Google Drive, etc.)..." style={inp} />
              <select value={ALL_CATEGORIES.includes(draft.category) ? draft.category : "Other"} onChange={e => setDraft(d => ({ ...d, category: e.target.value }))} style={{ ...inp, color: C.muted }}>
                {ALL_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button onClick={() => { setDraft({ text: ex.text, sets: ex.sets || "", notes: ex.notes || "", category: ex.category || "", videoUrl: ex.videoUrl || "", videoStart: ex.videoStart || "" }); setEditing(false); }} style={{ ...mono, fontSize: 11, padding: "6px 12px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
                <button onClick={() => { onEdit({ ...ex, ...draft }); setEditing(false); }} style={{ ...mono, fontSize: 11, padding: "6px 14px", background: C.orange, border: "none", borderRadius: 5, color: "#fff", cursor: "pointer" }}>Save</button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                <div style={{ fontSize: 15, fontWeight: 500, color: checked ? C.muted : C.white, textDecoration: checked ? "line-through" : "none", lineHeight: 1.4 }}>{ex.text}</div>
                {videoMeta && !editing && (
                  <button onClick={() => videoMeta.type === 'embed' ? setShowVideo(true) : window.open(videoMeta.url, '_blank')} style={{ ...mono, fontSize: 10, padding: "3px 8px", borderRadius: 4, border: `1px solid #c0392b`, background: "rgba(192,57,43,0.08)", color: "#c0392b", cursor: "pointer", whiteSpace: "nowrap", letterSpacing: 0.5 }}>▶ Demo</button>
                )}
                {ex.imageUrl && !videoMeta && !editing && (
                  <button onClick={() => setShowVideo(true)} style={{ ...mono, fontSize: 10, padding: "3px 8px", borderRadius: 4, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer", whiteSpace: "nowrap" }}>📷</button>
                )}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: ex.notes ? 6 : 0 }}>
                {ex.sets && <span style={{ fontFamily:"'Plus Jakarta Sans',sans-serif", fontSize: 15, fontWeight: 500, color: C.orange, display: "block", marginBottom: 2 }}>{ex.sets}</span>}
                <span style={{ ...mono, fontSize: 10, color: C.muted }}>{ex.category}</span>
                {isOverflow && ex.fromDay != null && <span style={{ ...mono, fontSize: 10, color: "#4a7aab", background: "rgba(91,127,166,0.1)", padding: "2px 6px", borderRadius: 3 }}>skipped from {ex.fromWeek != null ? `W${ex.fromWeek + 1} · ` : ""}Day {ex.fromDay + 1}</span>}
                {sourceDayLabel && <span style={{ ...mono, fontSize: 10, color: C.purple, background: "rgba(91,127,166,0.1)", padding: "2px 6px", borderRadius: 3 }}>from {sourceDayLabel}</span>}
                {alsoOnLabels && <span style={{ ...mono, fontSize: 10, color: C.purple, background: "rgba(91,127,166,0.1)", padding: "2px 6px", borderRadius: 3 }}>also on {alsoOnLabels}</span>}
              </div>
              {ex.notes && <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5 }}>{renderMarkdown(ex.notes, C.muted)}</div>}
              {ex.imageUrl && !editing && (
                <div style={{ marginTop: 8 }}>
                  <img src={ex.imageUrl} alt={ex.text} onClick={() => setShowVideo(true)}
                    style={{ width: "100%", maxHeight: 180, objectFit: "cover", borderRadius: 7, cursor: "pointer", border: `1px solid ${C.border}` }} />
                </div>
              )}
              {deferLabel && !checked && (
                <button onClick={(e) => { e.stopPropagation(); onNote(note, selectedOption, true); }}
                  style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, ...mono, fontSize: 11, padding: "7px 12px", borderRadius: 6, border: `1px solid ${deferToOtherDay ? C.purple : "rgba(91,127,166,0.3)"}`, background: deferToOtherDay ? "rgba(91,127,166,0.1)" : "transparent", color: deferToOtherDay ? C.purple : C.muted, cursor: "pointer", textAlign: "left", width: "100%" }}>
                  <div style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${deferToOtherDay ? C.purple : "rgba(91,127,166,0.4)"}`, background: deferToOtherDay ? C.purple : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    {deferToOtherDay && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700, lineHeight: 1 }}>✓</span>}
                  </div>
                  I'll complete this on {deferLabel}
                </button>
              )}
              {/* Options */}
              {hasOptions && (
                <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>Choose one</div>
                  {ex.options.map((opt, i) => {
                    const isSelected = selectedOption === i;
                    return (
                      <button key={i} onClick={() => onNote(note, isSelected ? null : i)} style={{ textAlign: "left", padding: "10px 12px", borderRadius: 7, border: `1px solid ${isSelected ? C.orange : C.border}`, background: isSelected ? "rgba(61,158,122,0.1)" : C.gray2, cursor: "pointer", transition: "all 0.15s", width: "100%" }}>
                        <div style={{ fontSize: 13, fontWeight: isSelected ? 600 : 400, color: isSelected ? C.orange : C.white, marginBottom: (opt.sets || opt.notes) ? 4 : 0 }}>{opt.label}</div>
                        {opt.sets && <div style={{ ...mono, fontSize: 12, color: isSelected ? C.orange : C.muted, opacity: 0.9 }}>{opt.sets}</div>}
                        {opt.notes && <div style={{ ...mono, fontSize: 11, color: C.muted, fontStyle: "italic", marginTop: 2, lineHeight: 1.4 }}>{opt.notes}</div>}
                      </button>
                    );
                  })}
                  {selectedOption !== null && <div style={{ ...mono, fontSize: 10, color: C.orange }}>✓ {ex.options[selectedOption]?.label}</div>}
                </div>
              )}
            </>
          )}
        </div>
        {!editing && (
          <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", gap: 5 }}>
            <button onClick={() => setEditing(true)} style={{ ...mono, fontSize: 10, padding: "5px 8px", borderRadius: 5, border: `1px solid ${C.border}`, background: "transparent", color: C.muted, cursor: "pointer" }}>✎</button>
            {isOverflow
              ? <button onClick={onRestoreDay} style={{ ...mono, fontSize: 10, padding: "5px 8px", borderRadius: 5, border: `1px solid ${C.border}`, background: "transparent", color: C.muted, cursor: "pointer", whiteSpace: "nowrap" }}>← back</button>
              : <button onClick={onMoveToOverflow} style={{ ...mono, fontSize: 10, padding: "5px 8px", borderRadius: 5, border: `1px solid ${C.border}`, background: "transparent", color: C.muted, cursor: "pointer", whiteSpace: "nowrap" }}>skip →</button>
            }
          </div>
        )}
      </div>
      {!editing && (
        <div style={{ marginTop: 10, marginLeft: 40 }}>
          <textarea value={note} onChange={e => onNote(e.target.value, selectedOption)} placeholder="Add a note..." rows={1} className="athlete-note"
            style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, color: C.white, fontSize: 13, resize: "none", outline: "none", padding: "7px 10px", ...mono }}
            onFocus={e => { e.target.style.borderColor = C.orange; e.target.style.background = C.gray2; }} onBlur={e => { e.target.style.borderColor = C.border; }} />
        </div>
      )}
      {/* v49: message thread for this exercise */}
      {thread && !editing && (thread.lastCoach ? (
        <button type="button" onClick={onOpenThread} style={{ display: "block", width: "calc(100% - 40px)", textAlign: "left", marginTop: 8, marginLeft: 40, background: "rgba(61,158,122,0.08)", border: `1px solid ${thread.unread ? C.orange : "rgba(61,158,122,0.25)"}`, borderLeft: `3px solid ${C.orange}`, borderRadius: 6, padding: "8px 10px", cursor: "pointer", touchAction: "manipulation" }}>
          <div style={{ ...mono, fontSize: 9, color: C.orange, textTransform: "uppercase", letterSpacing: 1, marginBottom: 3, display: "flex", alignItems: "center", gap: 6 }}>
            💬 Coach{thread.unread > 0 && <span style={{ background: C.orange, color: "#fff", borderRadius: 4, padding: "1px 5px", fontSize: 8 }}>NEW</span>}
          </div>
          <div style={{ fontSize: 13, color: C.white, lineHeight: 1.5, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{thread.lastCoach.body}</div>
          <div style={{ ...mono, fontSize: 10, color: C.purple, marginTop: 5 }}>Open thread · {thread.count} message{thread.count === 1 ? "" : "s"} · Reply ›</div>
        </button>
      ) : (
        <button type="button" onClick={onOpenThread} style={{ ...mono, display: "block", marginTop: 6, marginLeft: 40, background: "none", border: "none", padding: "4px 0", fontSize: 10, color: C.purple, cursor: "pointer", touchAction: "manipulation" }}>
          💬 {thread.count > 0 ? `Thread · ${thread.count} message${thread.count === 1 ? "" : "s"} ›` : "Message coach about this ›"}
        </button>
      ))}
      {!thread && ep._coachReply && (
        <div style={{ marginTop: 8, marginLeft: 40, background: "rgba(61,158,122,0.08)", border: `1px solid ${ep._coachReplyUnread ? C.orange : "rgba(61,158,122,0.25)"}`, borderLeft: `3px solid ${C.orange}`, borderRadius: 6, padding: "9px 12px" }}>
          <div style={{ ...mono, fontSize: 9, color: C.orange, textTransform: "uppercase", letterSpacing: 1, marginBottom: 3, display: "flex", alignItems: "center", gap: 6 }}>
            💬 Coach{ep._coachReplyUnread && <span style={{ background: C.orange, color: "#fff", borderRadius: 4, padding: "1px 5px", fontSize: 8 }}>NEW</span>}
          </div>
          <div style={{ fontSize: 13, color: C.white, lineHeight: 1.5 }}>{ep._coachReply}</div>
        </div>
      )}
      {/* Image modal */}
      {showVideo && ex.imageUrl && !videoMeta && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.92)", zIndex: 700, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={() => setShowVideo(false)}>
          <div style={{ width: "100%", maxWidth: 560 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div style={{ ...bebas, fontSize: 18, color: "#fff", letterSpacing: 1 }}>{ex.text}</div>
              <button onClick={() => setShowVideo(false)} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.7)", cursor: "pointer", fontSize: 24, lineHeight: 1 }}>✕</button>
            </div>
            <img src={ex.imageUrl} alt={ex.text} style={{ width: "100%", borderRadius: 10, objectFit: "contain", maxHeight: "70vh" }} onClick={e => e.stopPropagation()} />
          </div>
        </div>
      )}
      {/* Video modal */}
      {showVideo && videoMeta?.type === 'embed' && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.85)", zIndex: 700, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div style={{ width: "100%", maxWidth: 560 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div style={{ ...bebas, fontSize: 18, color: "#fff", letterSpacing: 1 }}>{ex.text}</div>
              <button onClick={() => setShowVideo(false)} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.7)", cursor: "pointer", fontSize: 24, lineHeight: 1 }}>✕</button>
            </div>
            <div style={{ position: "relative", paddingBottom: "56.25%", height: 0, borderRadius: 10, overflow: "hidden", background: "#000" }}>
              <iframe src={videoMeta.url} style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: "none" }} allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
            </div>
            <button onClick={() => setShowVideo(false)} style={{ ...mono, marginTop: 14, width: "100%", padding: "11px", borderRadius: 8, border: "none", background: "rgba(255,255,255,0.1)", color: "#fff", cursor: "pointer", fontSize: 12 }}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── EXERCISE PICKER ───────────────────────────────────────────────────────────
function ExercisePicker({ onAdd, onClose }) {
  const [tab, setTab] = useState("library");
  const [search, setSearch] = useState("");
  const [phaseFilter, setPhaseFilter] = useState(null); // null = all phases
  const [openCat, setOpenCat] = useState(null);
  const [sets, setSets] = useState(""); const [coachNotes, setCoachNotes] = useState(""); const [selected, setSelected] = useState(null);
  const [customName, setCustomName] = useState(""); const [customCat, setCustomCat] = useState(ALL_CATEGORIES[0]); const [customSets, setCustomSets] = useState(""); const [customNotes, setCustomNotes] = useState("");
  const inp = { width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "8px 10px", color: C.white, fontSize: 13, outline: "none" };
  const lbl = { ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, display: "block", marginBottom: 4 };
  // An exercise passes the phase filter if any of its phases (primary or
  // additional) match — so multi-phase exercises appear in every phase they fit.
  const phaseOk = (e) => !phaseFilter || (LIB_DEFAULTS[e.toLowerCase()]?.phases || []).includes(phaseFilter);
  const catExs = (cat) => LIBRARY[cat].filter(phaseOk).filter(e => !search || e.toLowerCase().includes(search.toLowerCase()) || cat.toLowerCase().includes(search.toLowerCase()));
  const filtered = ALL_CATEGORIES.filter(cat => catExs(cat).length > 0 || (!search && !phaseFilter));

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 300, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ background: C.gray2, borderRadius: "12px 12px 0 0", width: "100%", maxWidth: 540, maxHeight: "90vh", display: "flex", flexDirection: "column", overflow: "hidden", border: `1px solid ${C.border}` }}>
        <div style={{ padding: "20px 20px 0", borderBottom: `1px solid ${C.border}`, flexShrink: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <div style={{ ...bebas, fontSize: 22 }}>Add Exercise</div>
            <button onClick={onClose} style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 20 }}>✕</button>
          </div>
          <div style={{ display: "flex" }}>
            {[["library","From Library"],["custom","Custom"]].map(([k,l]) => (
              <button key={k} onClick={() => setTab(k)} style={{ ...mono, fontSize: 11, padding: "8px 16px", background: "none", border: "none", cursor: "pointer", borderBottom: `2px solid ${tab===k?C.orange:"transparent"}`, color: tab===k?C.orange:C.muted, marginBottom: -1 }}>{l}</button>
            ))}
          </div>
        </div>
        {tab === "library" ? (
          <>
            <div style={{ padding: "12px 20px", borderBottom: `1px solid ${C.border}`, flexShrink: 0 }}>
              <input autoFocus value={search} onChange={e => setSearch(e.target.value)} placeholder="Search exercises..." style={{ ...inp, fontSize: 14 }} />
              <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
                <button onClick={() => setPhaseFilter(null)}
                  style={{ ...mono, fontSize: 10, padding: "5px 10px", borderRadius: 12, cursor: "pointer", border: `1px solid ${!phaseFilter ? C.orange : C.border}`, background: !phaseFilter ? "rgba(61,158,122,0.12)" : "none", color: !phaseFilter ? C.orange : C.muted }}>All</button>
                {PHASES.map(p => (
                  <button key={p.id} onClick={() => setPhaseFilter(phaseFilter === p.id ? null : p.id)}
                    style={{ ...mono, fontSize: 10, padding: "5px 10px", borderRadius: 12, cursor: "pointer", border: `1px solid ${phaseFilter === p.id ? p.color : C.border}`, background: phaseFilter === p.id ? p.color : "none", color: phaseFilter === p.id ? "#fff" : C.muted }}>{p.label}</button>
                ))}
              </div>
            </div>
            <div style={{ flex: 1, overflowY: "auto", padding: "8px 12px" }}>
              {filtered.map(cat => (
                <div key={cat}>
                  <button onClick={() => setOpenCat(openCat === cat ? null : cat)} style={{ width: "100%", background: "none", border: "none", color: C.muted, cursor: "pointer", display: "flex", justifyContent: "space-between", padding: "10px 4px", ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1 }}>
                    <span>{cat}</span><span>{openCat===cat?"▲":"▼"}</span>
                  </button>
                  {(openCat===cat||search||phaseFilter) && catExs(cat).map(ex => (
                    <button key={ex} onClick={() => {
                      const next = selected===ex?null:ex;
                      setSelected(next);
                      const d = next ? LIB_DEFAULTS[next.toLowerCase()] : null;
                      setSets(d?.sets || ""); setCoachNotes(d?.notes || "");
                    }} style={{ width: "100%", textAlign: "left", background: selected===ex?"rgba(61,158,122,0.1)":"transparent", border: `1px solid ${selected===ex?C.orange:"transparent"}`, borderRadius: 6, padding: "10px 12px", color: selected===ex?C.orange:C.white, cursor: "pointer", fontSize: 14, marginBottom: 3 }}>{ex}</button>
                  ))}
                </div>
              ))}
            </div>
            {selected ? (
              <div style={{ padding: "16px 20px", borderTop: `1px solid ${C.border}`, flexShrink: 0, background: C.gray }}>
                <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 12, color: C.orange }}>{selected}</div>
                <div style={{ marginBottom: 10 }}><label style={lbl}>Sets / Volume</label><input value={sets} onChange={e => setSets(e.target.value)} placeholder="e.g. 5 sets, 3×10, 20min" style={inp} /></div>
                <div style={{ marginBottom: 14 }}><label style={lbl}>Coach Notes (optional)</label><input value={coachNotes} onChange={e => setCoachNotes(e.target.value)} placeholder="Cues, intensity..." style={inp} /></div>
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <button onClick={onClose} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
                  <button onClick={() => { onAdd({ id: uid(), text: selected, category: Object.keys(LIBRARY).find(c => LIBRARY[c].includes(selected)) || LIB_DEFAULTS[selected.toLowerCase()]?.category || "Other", sets, notes: coachNotes }); onClose(); }} style={{ ...mono, fontSize: 11, padding: "8px 16px", background: C.orange, border: "none", borderRadius: 5, color: "#fff", cursor: "pointer" }}>Add</button>
                </div>
              </div>
            ) : (
              <div style={{ padding: "12px 20px", borderTop: `1px solid ${C.border}`, display: "flex", justifyContent: "flex-end" }}>
                <button onClick={onClose} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ flex: 1, overflowY: "auto", padding: "20px" }}>
              <div style={{ marginBottom: 14 }}><label style={lbl}>Exercise Name</label><input autoFocus value={customName} onChange={e => setCustomName(e.target.value)} placeholder="e.g. Single-leg squat..." style={{ ...inp, fontSize: 14 }} /></div>
              <div style={{ marginBottom: 14 }}>
                <label style={lbl}>Category</label>
                <select value={ALL_CATEGORIES.includes(customCat) ? customCat : "Other"} onChange={e => { if (e.target.value !== "__custom__") setCustomCat(e.target.value); else setCustomCat(""); }} style={{ ...inp, marginBottom: customCat === "" || !ALL_CATEGORIES.includes(customCat) ? 8 : 0 }}>
                  {ALL_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                  <option value="__custom__">+ Type custom category...</option>
                </select>
                {(customCat === "" || !ALL_CATEGORIES.includes(customCat)) && (
                  <input value={customCat} onChange={e => setCustomCat(e.target.value)} placeholder="Type category name..." style={inp} />
                )}
              </div>
              <div style={{ marginBottom: 14 }}><label style={lbl}>Sets / Volume</label><input value={customSets} onChange={e => setCustomSets(e.target.value)} placeholder="e.g. 3×8, 20min" style={inp} /></div>
              <div style={{ marginBottom: 14 }}><label style={lbl}>Coach Notes (optional)</label><input value={customNotes} onChange={e => setCustomNotes(e.target.value)} placeholder="Cues, intensity..." style={inp} /></div>
            </div>
            <div style={{ padding: "14px 20px", borderTop: `1px solid ${C.border}`, display: "flex", gap: 8, justifyContent: "flex-end", flexShrink: 0 }}>
              <button onClick={onClose} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
              <button onClick={() => { if (!customName.trim()) return; onAdd({ id: uid(), text: customName.trim(), category: customCat, sets: customSets, notes: customNotes }); onClose(); }} disabled={!customName.trim()} style={{ ...mono, fontSize: 11, padding: "8px 16px", background: customName.trim()?C.orange:C.gray3, border: "none", borderRadius: 5, color: customName.trim()?"#fff":C.muted, cursor: customName.trim()?"pointer":"default" }}>Add</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── DAY EDITOR (used inside week editor) ─────────────────────────────────────
// v41: "athlete can choose a different day" stores DAY INDICES. Indices go
// stale when an exercise is pasted into the day it pointed at, or days are
// moved/removed — the athlete then saw "I'll complete this on <its own day>"
// with nothing lit on the coach side. Sanitize: drop own-day, out-of-range and
// duplicate indices. _wasShared marks exercises that lost ALL their indices so
// the athlete view can still find progress saved under the shared key.
function sanitizeDaysShared(days) {
  if (!Array.isArray(days)) return days;
  const len = days.length;
  let changed = false;
  const out = days.map((d, di) => {
    if (!d || !Array.isArray(d.exercises)) return d;
    let dChanged = false;
    const exs = d.exercises.map(ex => {
      if (!ex || !Array.isArray(ex.sharedDays) || !ex.sharedDays.length) return ex;
      const clean = [...new Set(ex.sharedDays)].filter(x => Number.isInteger(x) && x >= 0 && x < len && x !== di);
      if (clean.length === ex.sharedDays.length) return ex;
      dChanged = true;
      return clean.length ? { ...ex, sharedDays: clean } : { ...ex, sharedDays: [], _wasShared: true };
    });
    if (!dChanged) return d;
    changed = true;
    return { ...d, exercises: exs };
  });
  return changed ? out : days;
}
// Remap shared-day indices after days move/are removed. map(oldIdx) -> newIdx | null.
function remapDaysShared(days, map) {
  return days.map(d => ({
    ...d,
    exercises: (d.exercises || []).map(ex => {
      if (!Array.isArray(ex.sharedDays) || !ex.sharedDays.length) return ex;
      const sd = ex.sharedDays.map(map).filter(x => x != null);
      let pos = ex.sharedDayPositions;
      if (pos) { pos = {}; Object.entries(ex.sharedDayPositions).forEach(([k, v]) => { const nk = map(Number(k)); if (nk != null) pos[nk] = v; }); }
      return { ...ex, sharedDays: sd, ...(pos ? { sharedDayPositions: pos } : {}) };
    }),
  }));
}
const stripShared = (ex) => { const { sharedDays, sharedDayPositions, _wasShared, ...rest } = ex; return rest; };

function DayEditor({ days: rawDays, onDaysChange: rawOnDaysChange, clipboard, onCopy, dayClipboard, onCopyDay, templates = [], onSaveTemplate, onInsertDayTemplate, sharedDay, setSharedDay }) {
  // v41: edit from (and save) sanitized shared-day indices — heals stale data on any edit
  const days = React.useMemo(() => sanitizeDaysShared(rawDays || []), [rawDays]);
  const onDaysChange = (nd) => rawOnDaysChange(sanitizeDaysShared(nd).map(d => ({ ...d, exercises: (d.exercises || []).map(e => { if (!e._wasShared) return e; const { _wasShared, ...r } = e; return r; }) })));
  const [_activeDay, _setActiveDay] = useState(0);
  const activeDay = sharedDay !== undefined ? sharedDay : _activeDay;
  const setActiveDay = setSharedDay || _setActiveDay;
  const [showPicker, setShowPicker] = useState(false);
  const [editingLabel, setEditingLabel] = useState(null);
  const [draftLabel, setDraftLabel] = useState("");

  const updateDay = (i, exs) => onDaysChange(days.map((d, j) => j===i ? {...d, exercises: exs} : d));
  const renameDay = (i, l) => onDaysChange(days.map((d, j) => j===i ? {...d, label: l} : d));
  const addDay = () => { const nd = [...days, {label:`Day ${days.length+1}`, exercises:[]}]; onDaysChange(nd); setActiveDay(nd.length-1); };
  const removeDay = (i) => { if(days.length<=1) return; const nd=remapDaysShared(days.filter((_,j)=>j!==i), x => x === i ? null : x > i ? x - 1 : x); onDaysChange(nd); setActiveDay(Math.min(activeDay, nd.length-1)); };
  const moveDay = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= days.length) return;
    const swapped = [...days];
    [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
    const nd = remapDaysShared(swapped, x => x === i ? j : x === j ? i : x);
    onDaysChange(nd);
    setActiveDay(j);
  };
  const pasteDay = () => { if(!dayClipboard) return; const nd=[...days,{label:dayClipboard.label+" (copy)",exercises:dayClipboard.exercises.map(e=>({...stripShared(e),id:uid()}))}]; onDaysChange(nd); setActiveDay(nd.length-1); };
  const addExercise = (ex) => updateDay(activeDay, [...(days[activeDay]?.exercises||[]), ex]);
  const removeExercise = (id) => updateDay(activeDay, days[activeDay].exercises.filter(e=>e.id!==id));
  const moveEx = (id, dir) => { const exs=[...days[activeDay].exercises]; const i=exs.findIndex(e=>e.id===id); if(i+dir<0||i+dir>=exs.length) return; [exs[i],exs[i+dir]]=[exs[i+dir],exs[i]]; updateDay(activeDay,exs); };
  const updateEx = (id, f, v) => updateDay(activeDay, days[activeDay].exercises.map(e=>e.id===id?{...e,[f]:v}:e));
  const day = days[activeDay] || { exercises: [] };

  // inject shared exercises from other days, sorted by position
  const sharedInThisDay = days.reduce((acc, d, dIdx) => {
    if (dIdx === activeDay) return acc;
    d.exercises.forEach(ex => {
      if (ex.sharedDays && ex.sharedDays.includes(activeDay)) {
        const pos = ex.sharedDayPositions?.[activeDay] ?? 9999;
        acc.push({ ...ex, _isShared: true, _sourceDay: dIdx, _pos: pos });
      }
    });
    return acc;
  }, []).sort((a, b) => a._pos - b._pos);

  return (
    <div>
      {/* Day tabs */}
      <div style={{ display: "flex", gap: 6, marginBottom: 6, overflowX: "auto", paddingBottom: 4, flexWrap: "wrap" }}>
        {days.map((d, i) => (
          <div key={i} style={{ display: "flex", flexDirection: "column", minWidth: 80 }}>
            {editingLabel === i ? (
              <input autoFocus value={draftLabel} onChange={e => setDraftLabel(e.target.value)}
                onBlur={() => { if(draftLabel.trim()) renameDay(i,draftLabel.trim()); setEditingLabel(null); }}
                onKeyDown={e => { if(e.key==="Enter"){if(draftLabel.trim())renameDay(i,draftLabel.trim());setEditingLabel(null);}if(e.key==="Escape")setEditingLabel(null); }}
                style={{ ...bebas, fontSize: 13, padding: "10px 8px 4px", borderRadius: 7, border: `1px solid ${C.orange}`, background: "rgba(61,158,122,0.1)", color: C.orange, outline: "none", textAlign: "center", width: "100%" }} />
            ) : (
              <button onClick={() => setActiveDay(i)} style={{ padding: "10px 8px 6px", borderRadius: 7, border: `1px solid ${i===activeDay?C.orange:C.border}`, background: i===activeDay?"rgba(61,158,122,0.1)":C.gray, color: i===activeDay?C.orange:C.white, cursor: "pointer", textAlign: "center" }}>
                <div style={{ ...bebas, fontSize: 13 }}>{d.label}</div>
                <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 1 }}>{d.exercises.length} ex</div>
              </button>
            )}
            {i===activeDay && editingLabel!==i && (
              <div style={{ display: "flex", justifyContent: "center", gap: 3, marginTop: 3, flexWrap: "wrap" }}>
                <button onClick={() => moveDay(i, -1)} disabled={i===0} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: i===0?"#ccc":C.muted, cursor: i===0?"default":"pointer" }}>←</button>
                <button onClick={() => moveDay(i, 1)} disabled={i===days.length-1} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: i===days.length-1?"#ccc":C.muted, cursor: i===days.length-1?"default":"pointer" }}>→</button>
                <button onClick={() => { setDraftLabel(d.label); setEditingLabel(i); }} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: C.muted, cursor: "pointer" }}>✎</button>
                <button onClick={() => onCopyDay(d)} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: C.muted, cursor: "pointer" }}>⎘</button>
                {onSaveTemplate && <button onClick={() => onSaveTemplate("day", d, d.label)} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: C.orange, cursor: "pointer" }} title="Save as template">★</button>}
                {days.length > 1 && <button onMouseDown={e => { e.preventDefault(); e.stopPropagation(); removeDay(i); }} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: "#a05555", cursor: "pointer" }}>✕</button>}
              </div>
            )}
          </div>
        ))}
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <button onClick={addDay} style={{ padding: "10px 12px", borderRadius: 7, border: `1px dashed ${C.border}`, background: "none", color: C.muted, cursor: "pointer", ...mono, fontSize: 11, whiteSpace: "nowrap" }}>+ Day</button>
          {dayClipboard && <button onClick={pasteDay} style={{ padding: "5px 10px", borderRadius: 7, border: `1px dashed ${C.purple}`, background: "rgba(91,127,166,0.06)", color: C.purple, cursor: "pointer", ...mono, fontSize: 10 }}>⎘ Paste</button>}
          {onInsertDayTemplate && templates.filter(t => t.type === "day").length > 0 && <button onClick={onInsertDayTemplate} style={{ padding: "5px 10px", borderRadius: 7, border: `1px dashed ${C.orange}`, background: "rgba(61,158,122,0.06)", color: C.orange, cursor: "pointer", ...mono, fontSize: 10, whiteSpace: "nowrap" }}>★ From template</button>}
        </div>
      </div>

      {/* Exercises */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>
        {day.exercises.length === 0 && sharedInThisDay.length === 0 && <div style={{ textAlign: "center", padding: "32px 0", color: C.muted, ...mono, fontSize: 12 }}>No exercises yet.</div>}
        {(() => {
          const combined = [];
          day.exercises.forEach((ex, idx) => combined.push({ ex, idx, isShared: false }));
          sharedInThisDay.forEach((ex, si) => {
            const pos = ex.sharedDayPositions?.[activeDay] ?? (day.exercises.length + si);
            combined.splice(Math.min(Math.max(0, pos), combined.length), 0, { ex, isShared: true, si });
          });
          return combined.map(({ ex, idx, isShared, si }, combinedIdx) => {
            if (isShared) {
              const moveShared = (dir) => {
                const newPos = Math.max(0, Math.min(combined.length - 1, combinedIdx + dir));
                const newDays = days.map((d, di) => di === ex._sourceDay
                  ? { ...d, exercises: d.exercises.map(e => e.id === ex.id ? { ...e, sharedDayPositions: { ...(e.sharedDayPositions || {}), [activeDay]: newPos } } : e) }
                  : d
                );
                onDaysChange(newDays);
              };
              return (
                <div key={ex.id + "_shared"} style={{ background: "rgba(91,127,166,0.06)", border: `1px solid rgba(91,127,166,0.3)`, borderRadius: 8, padding: "10px 14px" }}>
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ ...mono, fontSize: 10, color: C.purple, background: "rgba(91,127,166,0.1)", padding: "2px 6px", borderRadius: 3, display: "inline-block", marginBottom: 4 }}>from {days[ex._sourceDay]?.label}</div>
                      <div style={{ fontSize: 13, fontWeight: 500, color: C.white, marginBottom: 3 }}>{ex.text}</div>
                      {ex.sets && <div style={{ ...mono, fontSize: 11, color: C.orange }}>{ex.sets}</div>}
                      <div style={{ ...mono, fontSize: 10, color: C.muted }}>{ex.category}</div>
                      {ex.notes && <div style={{ ...mono, fontSize: 11, color: C.muted, fontStyle: "italic", marginTop: 3 }}>{ex.notes}</div>}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 3, flexShrink: 0 }}>
                      <button onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); moveShared(-1); }} disabled={combinedIdx === 0} style={{ background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: combinedIdx===0?"#ccc":C.muted, cursor: combinedIdx===0?"default":"pointer", padding: "3px 7px", fontSize: 11 }}>↑</button>
                      <button onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); moveShared(1); }} disabled={combinedIdx === combined.length-1} style={{ background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: combinedIdx===combined.length-1?"#ccc":C.muted, cursor: combinedIdx===combined.length-1?"default":"pointer", padding: "3px 7px", fontSize: 11 }}>↓</button>
                    </div>
                  </div>
                </div>
              );
            }
          const options = ex.options || [];
          const addOption = () => updateEx(ex.id, "options", options.length === 0 ? [{ label: "", sets: "", notes: "" }, { label: "", sets: "", notes: "" }] : [...options, { label: "", sets: "", notes: "" }]);
          const updateOption = (oi, updated) => updateEx(ex.id, "options", options.map((o, i) => i===oi ? { ...o, ...updated } : o));
          const removeOption = (oi) => updateEx(ex.id, "options", options.filter((_, i) => i !== oi));
          return (
            <div key={ex.id} style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 14px" }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                    <input value={ex.text} onChange={e => updateEx(ex.id,"text",e.target.value)} style={{ flex: 1, fontSize: 14, fontWeight: 500, background: "transparent", border: "none", borderBottom: `1px solid transparent`, color: C.white, outline: "none", padding: "1px 0" }} onFocus={e => e.target.style.borderBottomColor=C.gray3} onBlur={e => e.target.style.borderBottomColor="transparent"} />
                    <button onMouseDown={e => { e.preventDefault(); updateEx(ex.id,"type", ex.type === "alternating" ? undefined : "alternating"); }} style={{ ...mono, fontSize: 8, padding: "3px 6px", background: ex.type === "alternating" ? "rgba(91,127,166,0.2)" : "none", border: `1px solid ${ex.type === "alternating" ? "#5b7fa6" : C.border}`, borderRadius: 3, color: ex.type === "alternating" ? "#5b7fa6" : C.muted, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 }}>A/B</button>
                    <label style={{ ...mono, fontSize: 8, padding: "3px 6px", background: "none", border: `1px solid ${ex.imageUrl ? C.orange : C.border}`, borderRadius: 3, color: ex.imageUrl ? C.orange : C.muted, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 }}>
                      {ex.imageUrl ? "📷 ✓" : "📷"}
                      <input type="file" accept="image/*" style={{ display: "none" }} onChange={async e => {
                        const file = e.target.files[0]; if (!file) return;
                        try {
                          const url = await uploadExerciseImage(file, ex.id);
                          updateEx(ex.id, "imageUrl", url);
                        } catch(err) { alert("Upload failed: " + err.message); }
                      }} />
                    </label>
                    {ex.imageUrl && <button onMouseDown={e => { e.preventDefault(); updateEx(ex.id, "imageUrl", ""); }} style={{ ...mono, fontSize: 8, padding: "3px 6px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: "#a05555", cursor: "pointer", flexShrink: 0 }}>✕</button>}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 2 }}>
                    <select value={ALL_CATEGORIES.includes(ex.category) ? ex.category : "__custom__"}
                      onChange={e => { if (e.target.value !== "__custom__") updateEx(ex.id, "category", e.target.value); else updateEx(ex.id, "category", ""); }}
                      style={{ ...mono, fontSize: 10, color: C.muted, background: "transparent", border: "none", outline: "none", cursor: "pointer", padding: 0, appearance: "none", WebkitAppearance: "none" }}>
                      {ALL_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                      {!ALL_CATEGORIES.includes(ex.category) && ex.category && <option value="__custom__">{ex.category}</option>}
                      <option value="__custom__">+ Custom...</option>
                    </select>
                    <span style={{ ...mono, fontSize: 10, color: C.muted, opacity: 0.5 }}>▾</span>
                    {!ALL_CATEGORIES.includes(ex.category) && (
                      <input value={ex.category} onChange={e => updateEx(ex.id, "category", e.target.value)} placeholder="Type category..."
                        style={{ ...mono, fontSize: 10, color: C.muted, background: "transparent", border: "none", borderBottom: `1px solid ${C.border}`, outline: "none", padding: "1px 0", width: 120 }} />
                    )}
                  </div>
                  <div style={{ marginTop: 8 }}>
                    <input value={ex.sets||""} onChange={e => updateEx(ex.id,"sets",e.target.value)} placeholder="Sets / volume" style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 4, padding: "5px 8px", color: C.orange, fontSize: 11, ...mono, outline: "none", marginBottom: 6 }} />
                    <RichTextEditor value={ex.notes||""} onChange={v => updateEx(ex.id,"notes",v)} placeholder="Coach notes (bold, bullets, numbered lists supported)..." rows={2} />
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                    <input value={ex.videoUrl||""} onChange={e => updateEx(ex.id,"videoUrl",e.target.value)} placeholder="Video URL (YouTube, Google Drive, etc.)..." style={{ flex: 1, minWidth: 160, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 4, padding: "5px 8px", color: C.muted, fontSize: 11, outline: "none" }} />
                  </div>
                  {ex.videoUrl && getVideoMeta(ex.videoUrl) && (() => {
                    const t = parseYouTubeTimestamp(ex.videoUrl);
                    return <div style={{ ...mono, fontSize: 10, color: C.orange, marginTop: 4 }}>✓ Demo video set{t > 0 ? ` · starts at ${Math.floor(t/60)}:${String(t%60).padStart(2,"0")}` : ""}</div>;
                  })()}
                  {/* Options editor */}
                  {options.length > 0 && (
                    <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>Options (athlete picks one)</div>
                      {options.map((opt, oi) => (
                        <div key={oi} style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "8px 10px" }}>
                          <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6 }}>
                            <div style={{ ...mono, fontSize: 10, color: C.muted, minWidth: 16 }}>{oi + 1}.</div>
                            <input value={opt.label} onChange={e => updateOption(oi, { ...opt, label: e.target.value })} placeholder={`Option ${oi + 1} name...`}
                              style={{ flex: 1, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 4, padding: "5px 8px", color: C.white, fontSize: 12, outline: "none", fontWeight: 500 }} />
                            <button onClick={() => removeOption(oi)} style={{ background: "none", border: "none", color: "#a05555", cursor: "pointer", fontSize: 13, padding: "2px 4px" }}>✕</button>
                          </div>
                          <div style={{ display: "flex", gap: 6, marginLeft: 22 }}>
                            <input value={opt.sets||""} onChange={e => updateOption(oi, { ...opt, sets: e.target.value })} placeholder="Sets / volume..."
                              style={{ flex: 1, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 4, padding: "4px 8px", color: C.orange, fontSize: 11, ...mono, outline: "none" }} />
                            <input value={opt.notes||""} onChange={e => updateOption(oi, { ...opt, notes: e.target.value })} placeholder="Notes..."
                              style={{ flex: 2, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 4, padding: "4px 8px", color: C.muted, fontSize: 11, outline: "none" }} />
                          </div>
                        </div>
                      ))}
                      <button onClick={addOption} style={{ alignSelf: "flex-start", ...mono, fontSize: 10, padding: "4px 10px", background: "none", border: `1px dashed ${C.border}`, borderRadius: 4, color: C.muted, cursor: "pointer" }}>+ Option</button>
                    </div>
                  )}
                  {options.length === 0 && (
                    <button onClick={addOption} style={{ marginTop: 8, ...mono, fontSize: 10, padding: "4px 10px", background: "none", border: `1px dashed ${C.border}`, borderRadius: 4, color: C.muted, cursor: "pointer" }}>+ Add options</button>
                  )}
                  {/* Shared days picker */}
                  <div style={{ marginTop: 10 }}>
                    <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 5 }}>Athlete can choose a different day to complete this exercise:</div>
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      {days.map((d, di) => {
                        if (di === activeDay) return null;
                        const shared = ex.sharedDays || [];
                        const isOn = shared.includes(di);
                        return (
                          <button key={di} onClick={(e) => {
                            e.stopPropagation();
                            const fresh = days[activeDay]?.exercises?.find(x => x.id === ex.id);
                            const cur = (fresh || ex).sharedDays || [];
                            const nowOn = cur.includes(di);
                            updateEx(ex.id, "sharedDays", nowOn ? cur.filter(x => x !== di) : [...cur, di]);
                          }} style={{ ...mono, fontSize: 10, padding: "3px 8px", borderRadius: 4, border: `1px solid ${isOn ? C.purple : C.border}`, background: isOn ? "rgba(91,127,166,0.12)" : "transparent", color: isOn ? C.purple : C.muted, cursor: "pointer" }}>
                            {d.label}
                          </button>
                        );
                      })}
                      {days.length <= 1 && <span style={{ ...mono, fontSize: 10, color: C.muted }}>Add more days first</span>}
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3, flexShrink: 0 }}>
                  <button onClick={() => moveEx(ex.id,-1)} disabled={idx===0} style={{ background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: C.muted, cursor: "pointer", padding: "3px 7px", fontSize: 11 }}>↑</button>
                  <button onClick={() => moveEx(ex.id,1)} disabled={idx===day.exercises.length-1} style={{ background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: C.muted, cursor: "pointer", padding: "3px 7px", fontSize: 11 }}>↓</button>
                  <button onClick={() => onCopy(ex)} style={{ background: clipboard?.id===ex.id?"rgba(61,158,122,0.12)":"none", border: `1px solid ${clipboard?.id===ex.id?C.orange:C.border}`, borderRadius: 3, color: clipboard?.id===ex.id?C.orange:C.muted, cursor: "pointer", padding: "3px 7px", fontSize: 11 }}>⎘</button>
                  <button onClick={() => removeExercise(ex.id)} style={{ background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: "#a05555", cursor: "pointer", padding: "3px 7px", fontSize: 11 }}>✕</button>
                </div>
              </div>
            </div>
          );
          });
        })()}
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={() => setShowPicker(true)} style={{ flex: 1, padding: "12px", borderRadius: 8, border: `1px dashed ${C.orange}`, background: "rgba(61,158,122,0.06)", color: C.orange, cursor: "pointer", ...mono, fontSize: 12 }}>+ Add Exercise</button>
        {clipboard && <button onClick={() => addExercise({...stripShared(clipboard),id:uid()})} style={{ padding: "12px 14px", borderRadius: 8, border: `1px dashed ${C.purple}`, background: "rgba(91,127,166,0.06)", color: C.purple, cursor: "pointer", ...mono, fontSize: 11, maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>⎘ {clipboard.text.length>18?clipboard.text.slice(0,18)+"…":clipboard.text}</button>}
      </div>
      {showPicker && <ExercisePicker onAdd={addExercise} onClose={() => setShowPicker(false)} />}
    </div>
  );
}

// ── ARRANGE DAYS (drag-and-drop board) ───────────────────────────────────────
// Full-screen board for one week: every day is a column (a stacked section on
// phones) and exercises drag between days with everything they carry (sets,
// notes, video, options...). Nothing is written until the coach taps Save;
// Cancel throws the draft away. Desktop: grab the ⠿ handle. Phone: press and
// hold a card, or use its "Move to…" menu. Keyboard: focus ⠿, Space, arrows.
const ARRANGE_DESC_KEY = "rp_arrange_desc";
const arrangeDayId = (k) => `arrday:${k}`;

// Build the board's draft from a week's days. _dk = a drag id unique on the
// board (exercise ids are not guaranteed unique across days in old data).
function arrangeDraftFrom(days) {
  return (days || []).map((d, i) => ({
    key: uid() + i,
    origIdx: i,
    label: d.label || `Day ${i + 1}`,
    rest: (() => { const { label, exercises, ...r } = d || {}; return r; })(),
    exercises: (d?.exercises || []).map(ex => ({ ...ex, _dk: uid() + Math.random().toString(36).slice(2, 5), _origDay: i })),
  }));
}

// Turn the draft back into plan days. Shared-day indices ("athlete can choose
// a different day") follow their day to its new position; indices of removed
// days are dropped, and an exercise never lists its own day.
function arrangeDraftToDays(draft) {
  const newIdxOf = {};
  draft.forEach((col, ni) => { if (col.origIdx != null) newIdxOf[col.origIdx] = ni; });
  const days = draft.map(col => ({
    ...col.rest,
    label: col.label,
    exercises: col.exercises.map(({ _dk, _origDay, ...ex }) => ex),
  }));
  const remapped = remapDaysShared(days, x => (newIdxOf[x] != null ? newIdxOf[x] : null));
  return sanitizeDaysShared(remapped).map(d => ({
    ...d,
    exercises: (d.exercises || []).map(e => { if (!e._wasShared) return e; const { _wasShared, ...r } = e; return r; }),
  }));
}

// Exercises the athlete already checked off or left a note on this week that would now sit on a
// different day (their check lives under the old day, so it won't show).
function arrangeLoggedMoves(draft, weekIdx, progress) {
  if (!progress || weekIdx == null) return [];
  const out = [];
  draft.forEach((col, ni) => col.exercises.forEach(ex => {
    if (ex._origDay == null || ex._origDay === ni) return;
    if (Array.isArray(ex.sharedDays) && ex.sharedDays.length) return; // multi-day exercises log under a shared key, not the day
    const v = progress[`w${weekIdx}_d${ex._origDay}`]?.[ex.id];
    const done = !!(v && typeof v === "object" && (v.checked || (typeof v.note === "string" && v.note.trim())));
    if (done) out.push(ex.text || "Exercise");
  }));
  return out;
}

function ArrangeCardBody({ ex, showDesc, sharedLabels, handle, moveMenu, lifted = false }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 8, background: C.gray, border: `1px solid ${lifted ? C.orange : C.border}`, borderRadius: 8, padding: "10px 10px 10px 6px", boxShadow: lifted ? "0 8px 22px rgba(0,0,0,0.35)" : "none" }}>
      {handle}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 500, color: C.white, lineHeight: 1.3, wordBreak: "break-word" }}>{ex.text || "Untitled exercise"}</div>
        {ex.sets && <div style={{ ...mono, fontSize: 11, color: C.orange, marginTop: 2 }}>{ex.sets}</div>}
        {sharedLabels && sharedLabels.length > 0 && (
          <div style={{ ...mono, fontSize: 9, color: C.purple, marginTop: 3 }}>athlete can also do it on {sharedLabels.join(", ")}</div>
        )}
        {showDesc && ex.notes && (
          <div style={{ fontSize: 12, color: C.muted, marginTop: 6, lineHeight: 1.45 }}>{renderMarkdown(ex.notes, C.muted)}</div>
        )}
        {showDesc && !ex.notes && Array.isArray(ex.options) && ex.options.length > 0 && (
          <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 4 }}>Options: {ex.options.map(o => o.label).filter(Boolean).join(" / ")}</div>
        )}
      </div>
      {moveMenu}
    </div>
  );
}

function ArrangeCard({ ex, mobile, showDesc, sharedLabels, dayOptions, onMoveTo }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: ex._dk });
  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
    // phones: the whole card is the press-and-hold target; scrolling still works on a quick swipe
    ...(mobile ? { touchAction: "manipulation", WebkitUserSelect: "none", userSelect: "none", WebkitTouchCallout: "none" } : {}),
  };
  const handle = (
    <button ref={setActivatorNodeRef} {...(mobile ? {} : listeners)} {...attributes} aria-label={`Drag ${ex.text || "exercise"}`} title="Drag to move"
      style={{ background: "none", border: "none", color: C.muted, cursor: mobile ? "default" : "grab", padding: "2px 4px", fontSize: 16, lineHeight: 1, touchAction: "none", flexShrink: 0 }}>⠿</button>
  );
  const moveMenu = (
    <select value="" onChange={e => { if (e.target.value !== "") onMoveTo(Number(e.target.value)); }} onPointerDown={e => e.stopPropagation()} onTouchStart={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()}
      aria-label="Move to another day" title="Move to…"
      style={{ ...mono, fontSize: 10, color: C.muted, background: "transparent", border: `1px solid ${C.border}`, borderRadius: 4, padding: "3px 4px", maxWidth: mobile ? 92 : 80, flexShrink: 0, cursor: "pointer" }}>
      <option value="">Move to…</option>
      {dayOptions.map(o => <option key={o.idx} value={o.idx} disabled={o.current}>{o.label}{o.current ? " (here)" : ""}</option>)}
    </select>
  );
  return (
    <div ref={setNodeRef} style={style} {...(mobile ? listeners : {})}>
      <ArrangeCardBody ex={ex} showDesc={showDesc} sharedLabels={sharedLabels} handle={handle} moveMenu={moveMenu} />
    </div>
  );
}

function ArrangeColumn({ col, colIdx, colCount, mobile, showDesc, isOver, draftLabels, origLabels, onRename, onMoveCol, onRemoveCol, onMoveEx }) {
  const { setNodeRef } = useDroppable({ id: arrangeDayId(col.key) });
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(col.label);
  const commit = () => { const v = val.trim(); if (v) onRename(v); else setVal(col.label); setEditing(false); };
  const btn = { ...mono, fontSize: 11, padding: "3px 7px", background: "none", border: `1px solid ${C.border}`, borderRadius: 4, color: C.muted, cursor: "pointer" };
  const dayOptions = draftLabels.map((label, idx) => ({ idx, label, current: idx === colIdx }));
  return (
    <div style={{ flex: mobile ? "none" : "0 0 280px", width: mobile ? "100%" : 280, display: "flex", flexDirection: "column", background: isOver ? "rgba(61,158,122,0.08)" : C.gray2, border: `1px solid ${isOver ? C.orange : C.border}`, borderRadius: 10, padding: 10, transition: "background 0.12s, border-color 0.12s" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
        {editing ? (
          <input autoFocus value={val} onChange={e => setVal(e.target.value)} onBlur={commit}
            onKeyDown={e => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setVal(col.label); setEditing(false); } }}
            style={{ ...bebas, flex: 1, minWidth: 0, fontSize: 15, padding: "4px 6px", borderRadius: 5, border: `1px solid ${C.orange}`, background: C.gray, color: C.white, outline: "none" }} />
        ) : (
          <button onClick={() => { setVal(col.label); setEditing(true); }} title="Rename day"
            style={{ ...bebas, flex: 1, minWidth: 0, textAlign: "left", fontSize: 15, color: C.white, background: "none", border: "none", padding: "4px 0", cursor: "text", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {col.label} <span style={{ ...mono, fontSize: 10, color: C.muted }}>✎</span>
          </button>
        )}
        <span style={{ ...mono, fontSize: 10, color: C.muted, flexShrink: 0 }}>{col.exercises.length}</span>
        <button onClick={() => onMoveCol(-1)} disabled={colIdx === 0} title="Move day earlier" style={{ ...btn, opacity: colIdx === 0 ? 0.35 : 1 }}>{mobile ? "↑" : "←"}</button>
        <button onClick={() => onMoveCol(1)} disabled={colIdx === colCount - 1} title="Move day later" style={{ ...btn, opacity: colIdx === colCount - 1 ? 0.35 : 1 }}>{mobile ? "↓" : "→"}</button>
        {col.exercises.length === 0 && colCount > 1 && <button onClick={onRemoveCol} title="Remove empty day" style={{ ...btn, color: "#a05555" }}>✕</button>}
      </div>
      <SortableContext id={arrangeDayId(col.key)} items={col.exercises.map(e => e._dk)} strategy={verticalListSortingStrategy}>
        <div ref={setNodeRef} style={{ display: "flex", flexDirection: "column", gap: 6, minHeight: 56, flex: 1 }}>
          {col.exercises.map(ex => {
            // sharedDays hold the ORIGINAL day positions; show today's names for them
            const sharedLabels = (ex.sharedDays || []).filter(si => si !== col.origIdx).map(si => origLabels[si]).filter(Boolean);
            return <ArrangeCard key={ex._dk} ex={ex} mobile={mobile} showDesc={showDesc} sharedLabels={sharedLabels} dayOptions={dayOptions} onMoveTo={(to) => onMoveEx(ex._dk, to)} />;
          })}
          {col.exercises.length === 0 && (
            <div style={{ ...mono, fontSize: 11, color: C.muted, textAlign: "center", padding: "18px 0", border: `1px dashed ${C.border}`, borderRadius: 8 }}>Drop exercises here</div>
          )}
        </div>
      </SortableContext>
    </div>
  );
}

function WeekArranger({ days, weekIdx, weekLabel, isLive, athleteName, progress, mobile, onSave, onClose }) {
  const [draft, setDraft] = useState(() => arrangeDraftFrom(days));
  const [dirty, setDirty] = useState(false);
  const [showDesc, setShowDesc] = useState(() => { try { return localStorage.getItem(ARRANGE_DESC_KEY) === "1"; } catch { return false; } });
  const [activeId, setActiveId] = useState(null);
  const [overCol, setOverCol] = useState(null);
  const snapshot = React.useRef(null);

  const toggleDesc = () => setShowDesc(v => { const nv = !v; try { localStorage.setItem(ARRANGE_DESC_KEY, nv ? "1" : "0"); } catch {} return nv; });
  const change = (fn) => { setDraft(prev => fn(prev)); setDirty(true); };

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const colIndexOf = (id, d = draft) => {
    if (id == null) return -1;
    const s = String(id);
    if (s.startsWith("arrday:")) return d.findIndex(c => arrangeDayId(c.key) === s);
    return d.findIndex(c => c.exercises.some(e => e._dk === s));
  };

  const onDragStart = ({ active }) => { snapshot.current = draft; setActiveId(active.id); };
  const onDragOver = ({ active, over }) => {
    if (!over) { setOverCol(null); return; }
    const oc = colIndexOf(over.id);
    setOverCol(oc >= 0 ? draft[oc].key : null);
    setDraft(prev => {
      const from = colIndexOf(active.id, prev);
      const to = colIndexOf(over.id, prev);
      if (from < 0 || to < 0) return prev;
      if (from === to) return prev;
      const src = prev[from].exercises;
      const dst = prev[to].exercises;
      const item = src.find(e => e._dk === active.id);
      if (!item) return prev;
      const overIdx = dst.findIndex(e => e._dk === over.id);
      let insertAt = dst.length;
      if (overIdx >= 0) {
        const r = active.rect.current.translated;
        const below = r && over.rect ? r.top > over.rect.top + over.rect.height / 2 : false;
        insertAt = overIdx + (below ? 1 : 0);
      }
      return prev.map((c, i) => {
        if (i === from) return { ...c, exercises: src.filter(e => e._dk !== active.id) };
        if (i === to) return { ...c, exercises: [...dst.slice(0, insertAt), item, ...dst.slice(insertAt)] };
        return c;
      });
    });
    setDirty(true);
  };
  const onDragEnd = ({ active, over }) => {
    setActiveId(null); setOverCol(null);
    if (!over) return;
    setDraft(prev => {
      const ci = colIndexOf(active.id, prev);
      const oi = colIndexOf(over.id, prev);
      if (ci < 0 || ci !== oi) return prev;
      const exs = prev[ci].exercises;
      const a = exs.findIndex(e => e._dk === active.id);
      const b = exs.findIndex(e => e._dk === over.id);
      if (a < 0 || b < 0 || a === b) return prev;
      return prev.map((c, i) => i === ci ? { ...c, exercises: arrayMove(exs, a, b) } : c);
    });
    setDirty(true);
  };
  const onDragCancel = () => { if (snapshot.current) setDraft(snapshot.current); setActiveId(null); setOverCol(null); };

  const moveExTo = (dk, to) => change(prev => {
    const from = colIndexOf(dk, prev);
    if (from < 0 || from === to || !prev[to]) return prev;
    const item = prev[from].exercises.find(e => e._dk === dk);
    return prev.map((c, i) => i === from ? { ...c, exercises: c.exercises.filter(e => e._dk !== dk) } : i === to ? { ...c, exercises: [...c.exercises, item] } : c);
  });
  const moveCol = (i, dir) => change(prev => {
    const j = i + dir; if (j < 0 || j >= prev.length) return prev;
    const n = [...prev]; [n[i], n[j]] = [n[j], n[i]]; return n;
  });
  const renameCol = (i, label) => change(prev => prev.map((c, j) => j === i ? { ...c, label } : c));
  const removeCol = (i) => change(prev => prev.length <= 1 || prev[i].exercises.length ? prev : prev.filter((_, j) => j !== i));
  const addCol = () => change(prev => [...prev, { key: uid() + "n", origIdx: null, label: `Day ${prev.length + 1}`, rest: {}, exercises: [] }]);

  const cancel = () => { if (dirty && !window.confirm("Discard these changes? Nothing has been saved.")) return; onClose(); };
  const save = () => { onSave(arrangeDraftToDays(draft)); onClose(); };

  const activeEx = activeId ? draft.flatMap(c => c.exercises).find(e => e._dk === activeId) : null;
  const labels = draft.map(c => c.label);
  const origLabels = {}; draft.forEach(c => { if (c.origIdx != null) origLabels[c.origIdx] = c.label; });
  const loggedMoves = arrangeLoggedMoves(draft, weekIdx, progress);
  const first = (athleteName || "").split(" ")[0] || "the athlete";

  return ReactDOM.createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 9995, background: C.black, color: C.white, display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: mobile ? "10px 12px" : "12px 20px", borderBottom: `1px solid ${C.border}`, flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 140 }}>
          <div style={{ ...bebas, fontSize: mobile ? 18 : 22 }}>Arrange days · {weekLabel}</div>
          <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 2 }}>
            {mobile ? "Press and hold a card to drag it, or use Move to…" : "Drag ⠿ to move an exercise within a day or to another day"}
          </div>
        </div>
        <button onClick={toggleDesc} aria-pressed={showDesc}
          style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 6, border: `1px solid ${showDesc ? C.orange : C.border}`, background: showDesc ? "rgba(61,158,122,0.08)" : "none", color: showDesc ? C.orange : C.muted, cursor: "pointer" }}>
          {showDesc ? "● Descriptions on" : "○ Descriptions off"}
        </button>
        <button onClick={cancel} style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 6, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>Cancel</button>
        <button onClick={save} disabled={!dirty}
          style={{ ...mono, fontSize: 11, padding: "8px 16px", borderRadius: 6, border: "none", background: dirty ? C.orange : C.gray3, color: "#fff", cursor: dirty ? "pointer" : "default", fontWeight: 600 }}>Save</button>
      </div>
      {(isLive || loggedMoves.length > 0) && (
        <div style={{ padding: mobile ? "8px 12px" : "8px 20px", borderBottom: `1px solid ${C.border}`, ...mono, fontSize: 10, color: C.muted, display: "flex", flexDirection: "column", gap: 3 }}>
          {isLive && <div><span style={{ color: "#2aaa5e" }}>● live to athlete</span> · Saving updates what {first} sees right away.</div>}
          {loggedMoves.length > 0 && <div style={{ color: "#c08a3a" }}>{first} already logged {loggedMoves.length === 1 ? `"${loggedMoves[0]}"` : `${loggedMoves.length} of the moved exercises`} this week. On the new day {loggedMoves.length === 1 ? "its check and note" : "their checks and notes"} won't show.</div>}
        </div>
      )}
      <div style={{ flex: 1, overflow: "auto", WebkitOverflowScrolling: "touch", padding: mobile ? 12 : 20 }}>
        <DndContext sensors={sensors} collisionDetection={closestCorners} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
          onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={onDragCancel}>
          <div style={{ display: "flex", flexDirection: mobile ? "column" : "row", alignItems: mobile ? "stretch" : "flex-start", gap: mobile ? 10 : 14, minWidth: mobile ? 0 : "min-content" }}>
            {draft.map((col, i) => (
              <ArrangeColumn key={col.key} col={col} colIdx={i} colCount={draft.length} mobile={mobile} showDesc={showDesc}
                isOver={!!activeId && overCol === col.key} draftLabels={labels} origLabels={origLabels}
                onRename={l => renameCol(i, l)} onMoveCol={dir => moveCol(i, dir)} onRemoveCol={() => removeCol(i)} onMoveEx={moveExTo} />
            ))}
            <button onClick={addCol} style={{ flex: mobile ? "none" : "0 0 120px", padding: "14px", borderRadius: 10, border: `1px dashed ${C.border}`, background: "none", color: C.muted, cursor: "pointer", ...mono, fontSize: 12 }}>+ Day</button>
          </div>
          <DragOverlay>
            {activeEx ? <div style={{ width: mobile ? "calc(100vw - 48px)" : 260 }}><ArrangeCardBody ex={activeEx} showDesc={showDesc} lifted handle={<span style={{ color: C.muted, padding: "2px 4px", fontSize: 16 }}>⠿</span>} /></div> : null}
          </DragOverlay>
        </DndContext>
      </div>
    </div>,
    document.body
  );
}

// ── COACH PLAN EDITOR ─────────────────────────────────────────────────────────
// Detect mobile viewports. The breakpoint of 640px keeps tablets on the
// desktop editor; only narrow phone-class viewports trigger the mobile UI.
function useIsMobile() {
  const [mobile, setMobile] = useState(() => typeof window !== "undefined" && window.innerWidth < 640);
  useEffect(() => {
    const onResize = () => setMobile(window.innerWidth < 640);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return mobile;
}

// Mobile plan editor — drill-down through Weeks -> Days -> Exercises.
// Pass 2: reorder mode, add-exercise sheet, undo toast, block-info card,
// "More" expand on each exercise card.
// ── Mobile plan builder helpers ──────────────────────────────────────────
// Week labels of the plain "Week N" form follow their position, so copying,
// moving or deleting weeks on the phone keeps the numbering in order.
// Custom labels ("Deload", "Week 3 · Test") are never touched.
const PLAIN_WEEK_LABEL = /^Week \d+$/;
const renumberPlainWeeks = (ws) => ws.map((w, i) => PLAIN_WEEK_LABEL.test(w?.label || "") && w.label !== `Week ${i + 1}` ? { ...w, label: `Week ${i + 1}` } : w);
const mCloneEx = (e) => ({ ...stripShared(e), id: uid() });
const mCloneDay = (d, label) => ({ ...d, label: label != null ? label : d.label, exercises: (d.exercises || []).map(mCloneEx) });
// Within one week shared-day indices stay valid, so a whole-week copy keeps them (same as desktop).
const mCloneWeek = (w, label) => ({ ...w, label, days: (w.days || []).map(d => ({ ...d, exercises: (d.exercises || []).map(e => ({ ...e, id: uid() })) })) });
const mCleanDays = (days) => sanitizeDaysShared(days).map(d => ({ ...d, exercises: (d.exercises || []).map(e => { if (!e._wasShared) return e; const { _wasShared, ...r } = e; return r; }) }));
const mLogged = (v) => !!(v && typeof v === "object" && (v.checked || (typeof v.note === "string" && v.note.trim())));
const mDayHasLogs = (prog, wi, di) => { const d = prog?.[`w${wi}_d${di}`]; return !!(d && typeof d === "object" && Object.values(d).some(mLogged)); };
const mWeekHasLogs = (prog, wi) => Object.keys(prog || {}).some(k => k.startsWith(`w${wi}_d`) && prog[k] && typeof prog[k] === "object" && Object.values(prog[k]).some(mLogged));
const mWeeksFromHaveLogs = (prog, from) => Object.keys(prog || {}).some(k => { const m = /^w(\d+)_d\d+$/.exec(k); return m && Number(m[1]) >= from && prog[k] && typeof prog[k] === "object" && Object.values(prog[k]).some(mLogged); });
// currentWeekOverride is a number (old) or { weekIdx, setOnDate, changeoverDay }.
const mMapOverride = (ov, fn) => {
  if (ov == null) return ov;
  if (typeof ov === "number") { const n = fn(ov); return n == null ? null : n; }
  if (typeof ov === "object" && typeof ov.weekIdx === "number") { const n = fn(ov.weekIdx); return n == null ? null : { ...ov, weekIdx: n }; }
  return ov;
};
// Mirrors updatePlan's guard, so an undo that would be refused isn't offered.
const mSaveAllowed = (fromLen, toLen) => toLen > 0 && !(fromLen > 2 && toLen < Math.floor(fromLen / 2));
let mClipboard = { day: null, ex: null }; // survives switching athletes

function MHeader({ title, sub, onBack, right = null }) {
  return (
    <div style={{ position: "sticky", top: 0, zIndex: 10, background: C.black, borderBottom: `1px solid ${C.border}`, padding: "10px 12px", display: "flex", alignItems: "center", gap: 8 }}>
      {onBack ? (
        <button onClick={onBack} aria-label="Back" style={{ ...mono, fontSize: 16, padding: "6px 12px", background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: C.white, cursor: "pointer" }}>‹</button>
      ) : <div style={{ width: 4 }} />}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ ...bebas, fontSize: 18, letterSpacing: 0.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</div>
        {sub && <div style={{ ...mono, fontSize: 10, color: C.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub}</div>}
      </div>
      {right}
    </div>
  );
}

function MSheet({ title, sub, onClose, children, footer }) {
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 500, display: "flex", alignItems: "flex-end" }}>
      <div onClick={e => e.stopPropagation()} style={{ width: "100%", background: C.gray2, borderTop: `1px solid ${C.border}`, borderRadius: "14px 14px 0 0", padding: "14px 14px calc(14px + env(safe-area-inset-bottom, 0px))", maxHeight: "86vh", display: "flex", flexDirection: "column", boxSizing: "border-box" }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: C.gray3, margin: "0 auto 10px", flexShrink: 0 }} />
        {title && <div style={{ ...bebas, fontSize: 19, marginBottom: sub ? 2 : 10, flexShrink: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</div>}
        {sub && <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 10, flexShrink: 0 }}>{sub}</div>}
        <div style={{ overflowY: "auto", flex: 1, minHeight: 0, WebkitOverflowScrolling: "touch" }}>{children}</div>
        {footer && <div style={{ flexShrink: 0, paddingTop: 10 }}>{footer}</div>}
      </div>
    </div>
  );
}

function MAction({ icon, label, sub, onClick, danger, disabled }) {
  return (
    <button onClick={disabled ? undefined : onClick} disabled={disabled}
      style={{ width: "100%", textAlign: "left", background: "none", border: "none", borderBottom: `1px solid ${C.border}`, padding: "13px 4px", display: "flex", alignItems: "center", gap: 12, cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.4 : 1 }}>
      <span style={{ width: 22, textAlign: "center", fontSize: 15, color: danger ? "#a05555" : C.muted }}>{icon}</span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "block", fontSize: 14, color: danger ? "#a05555" : C.white }}>{label}</span>
        {sub && <span style={{ display: "block", ...mono, fontSize: 10, color: C.muted, marginTop: 2 }}>{sub}</span>}
      </span>
    </button>
  );
}

const mInput = () => ({ width: "100%", boxSizing: "border-box", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 16, outline: "none" });
const mLabel = () => ({ ...mono, fontSize: 10, color: C.muted, marginBottom: 4, textTransform: "uppercase", letterSpacing: 1 });
const mBtn = (primary) => ({ flex: primary ? 2 : 1, ...mono, fontSize: 12, padding: "12px", background: primary ? C.orange : "none", border: primary ? "none" : `1px solid ${C.border}`, borderRadius: 8, color: primary ? "#fff" : C.muted, cursor: "pointer" });
const mDots = () => ({ ...mono, fontSize: 16, lineHeight: 1, padding: "8px 10px", background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: C.muted, cursor: "pointer", flexShrink: 0 });
const mArrow = (off) => ({ ...mono, fontSize: 12, padding: "8px 10px", background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: off ? C.gray3 : C.white, cursor: off ? "default" : "pointer", whiteSpace: "nowrap", maxWidth: "38%", overflow: "hidden", textOverflow: "ellipsis" });

function MobileCoachPlanEditor({ athlete, plan, onPlanChange, onPublish, sharedWeekIdx, setSharedWeekIdx, sharedDay, setSharedDay, athleteProgress, coachKey }) {
  // view: "weeks" (plan outline) | "days" (one week) | "day" (one day)
  const [view, setView] = useState("weeks");
  const [weekIdx, setWeekIdx] = useState(0);
  const [dayIdx, setDayIdx] = useState(0);

  const [showPublish, setShowPublish] = useState(false);
  const [publishDraft, setPublishDraft] = useState([]);
  const [showBlockInfo, setShowBlockInfo] = useState(false);
  const [uploadingBlockImage, setUploadingBlockImage] = useState(false);

  const [reorderWeeks, setReorderWeeks] = useState(false);
  const [reorderDays, setReorderDays] = useState(false);
  const [reorderMode, setReorderMode] = useState(false); // exercises in the day view
  const [arranging, setArranging] = useState(false);     // drag-and-drop "Arrange days" board
  const [sheet, setSheet] = useState(null);              // the one open action sheet, see renderSheet()
  const [showAddSheet, setShowAddSheet] = useState(false);
  const [draftEx, setDraftEx] = useState({ text: "", sets: "", category: "Strength", notes: "" });
  const [uploadingExImageId, setUploadingExImageId] = useState(null);
  const [, setClipTick] = useState(0);
  const setClip = (patch) => { mClipboard = { ...mClipboard, ...patch }; setClipTick(t => t + 1); };

  // One undo toast at a time. "snapshot" restores the plan fields a change touched.
  const [undoToast, setUndoToast] = useState(null); // { kind, msg, payload }
  const undoTimerRef = React.useRef(null);
  const queueUndoToast = (toast) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoToast(toast);
    undoTimerRef.current = setTimeout(() => setUndoToast(null), 5000);
  };
  const clearUndo = () => { if (undoTimerRef.current) clearTimeout(undoTimerRef.current); setUndoToast(null); };
  useEffect(() => () => { if (undoTimerRef.current) clearTimeout(undoTimerRef.current); }, []);

  const weeks = plan?.weeks || [];
  const published = plan?.published || [];
  const prog = athleteProgress || {};
  const first = athlete?.name?.split(" ")[0] || "The athlete";
  const isLiveWeek = (i) => published.includes(i);

  // ── Core writes ────────────────────────────────────────────────────────
  // Typing goes through edit(): one undo step per field you edit, not per keystroke.
  const edit = (patch, key) => onPlanChange({ ...plan, ...patch }, key ? { coalesce: key } : undefined);
  // Structural changes go through commit(): a new undo step plus the Undo toast.
  const commit = (msg, patch) => {
    const before = {};
    Object.keys(patch).forEach(k => { before[k] = plan ? plan[k] : undefined; });
    onPlanChange({ ...plan, ...patch });
    const fromLen = (patch.weeks || weeks).length;
    const canUndo = mSaveAllowed(fromLen, (before.weeks || weeks).length);
    queueUndoToast({ kind: "snapshot", msg, payload: canUndo ? before : null });
  };
  const undo = () => {
    if (!undoToast) return;
    if (undoToast.kind === "snapshot" && undoToast.payload) onPlanChange({ ...plan, ...undoToast.payload });
    if (undoToast.kind === "exercise_delete") {
      const { wi, di, ei, ex } = undoToast.payload;
      const day = weeks[wi]?.days[di];
      if (day) { const exs = [...day.exercises]; exs.splice(ei, 0, ex); onPlanChange({ ...plan, weeks: weeks.map((w, j) => j === wi ? { ...w, days: w.days.map((d, k) => k === di ? { ...d, exercises: exs } : d) } : w) }); }
    }
    clearUndo();
  };

  const setWeekDays = (ws, wi, days) => ws.map((w, j) => j === wi ? { ...w, days: mCleanDays(days) } : w);
  const updateDayFields = (wi, di, patch, key) => edit({ weeks: weeks.map((w, j) => j !== wi ? w : { ...w, days: w.days.map((d, k) => k === di ? { ...d, ...patch } : d) }) }, key);
  const updateExercise = (wi, di, exId, patch, key) => edit({ weeks: weeks.map((w, j) => j !== wi ? w : { ...w, days: w.days.map((d, k) => k !== di ? d : { ...d, exercises: d.exercises.map(e => e.id === exId ? { ...e, ...patch } : e) }) }) }, key);

  // ── Week actions ───────────────────────────────────────────────────────
  const addWeek = () => {
    const ws = renumberPlainWeeks([...weeks, { label: `Week ${weeks.length + 1}`, days: [{ label: "Day 1", exercises: [] }] }]);
    commit("Week added", { weeks: ws });
  };
  const duplicateWeek = (wi, copies, where) => {
    const src = weeks[wi];
    if (!src || copies < 1) return;
    const at = where === "after" ? wi + 1 : weeks.length;
    if (at < weeks.length && mWeeksFromHaveLogs(prog, at) &&
      !window.confirm(`${first} has logged workouts in the weeks after ${src.label}. Putting copies in between shifts those weeks later, and their logged checks and notes would then show on the wrong week. Add the copies anyway?`)) return;
    const plain = PLAIN_WEEK_LABEL.test(src.label || "");
    const made = Array.from({ length: copies }, (_, k) => mCloneWeek(src, plain ? "Week 0" : `${src.label} (copy${copies > 1 ? ` ${k + 1}` : ""})`));
    const ws = renumberPlainWeeks([...weeks.slice(0, at), ...made, ...weeks.slice(at)]);
    const shift = (p) => p >= at ? p + copies : p;
    commit(`${copies} cop${copies === 1 ? "y" : "ies"} of ${src.label} added as draft${copies === 1 ? "" : "s"}`, {
      weeks: ws, published: published.map(shift), currentWeekOverride: mMapOverride(plan?.currentWeekOverride, shift),
    });
  };
  const moveWeek = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= weeks.length) return;
    if ((mWeekHasLogs(prog, i) || mWeekHasLogs(prog, j)) &&
      !window.confirm(`${first} has logged workouts in one of these weeks. Logged checks and notes stay with the week's position, so after the move they'd show on the other week. Move it anyway?`)) return;
    const w = [...weeks];
    [w[i], w[j]] = [w[j], w[i]];
    const swap = (p) => p === i ? j : p === j ? i : p;
    commit(`${weeks[i].label} moved ${dir < 0 ? "up" : "down"}`, {
      weeks: renumberPlainWeeks(w), published: published.map(swap).sort((a, b) => a - b), currentWeekOverride: mMapOverride(plan?.currentWeekOverride, swap),
    });
    if (weekIdx === i) setWeekIdx(j); else if (weekIdx === j) setWeekIdx(i);
  };
  const deleteWeek = (i) => {
    if (weeks.length <= 1) { window.alert("A plan needs at least one week, so the last week can't be deleted."); return; }
    const logs = mWeekHasLogs(prog, i);
    if (!window.confirm(`Delete ${weeks[i].label}? All its days and exercises go.${logs ? ` ${first} has logged workouts in this week.` : ""}${isLiveWeek(i) ? ` It's live, so ${first} stops seeing it.` : ""}`)) return;
    const map = (p) => p === i ? null : p > i ? p - 1 : p;
    commit(`${weeks[i].label} deleted`, {
      weeks: renumberPlainWeeks(weeks.filter((_, j) => j !== i)),
      published: published.map(map).filter(p => p != null),
      currentWeekOverride: mMapOverride(plan?.currentWeekOverride, p => p === i ? Math.max(0, i - 1) : map(p)),
    });
    setWeekIdx(Math.max(0, Math.min(weekIdx > i ? weekIdx - 1 : weekIdx, weeks.length - 2)));
    setView("weeks");
  };
  const toggleLive = (i) => {
    const on = isLiveWeek(i);
    onPublish(on ? published.filter(p => p !== i) : [...published, i].sort((a, b) => a - b));
    queueUndoToast({ kind: "info", msg: on ? `${weeks[i].label} hidden from ${first}` : `${weeks[i].label} is live for ${first}` });
  };

  // ── Day actions ────────────────────────────────────────────────────────
  const addDay = (wi) => {
    const wk = weeks[wi];
    commit("Day added", { weeks: setWeekDays(weeks, wi, [...wk.days, { label: `Day ${wk.days.length + 1}`, exercises: [] }]) });
  };
  const duplicateDay = (wi, di) => {
    const days = [...weeks[wi].days];
    const src = days[di];
    // Insert after it; shared indices of later days shift up by one.
    const shifted = remapDaysShared(days, x => x > di ? x + 1 : x);
    const nd = [...shifted.slice(0, di + 1), mCloneDay(src, `${src.label} (copy)`), ...shifted.slice(di + 1)];
    commit(`${src.label} duplicated`, { weeks: setWeekDays(weeks, wi, nd) });
  };
  const moveDay = (wi, di, dir) => {
    const days = weeks[wi].days;
    const dj = di + dir;
    if (dj < 0 || dj >= days.length) return;
    if ((mDayHasLogs(prog, wi, di) || mDayHasLogs(prog, wi, dj)) &&
      !window.confirm(`${first} has logged one of these days. Logged checks and notes stay with the day's position, so after the move they'd show on the other day. Move it anyway?`)) return;
    const sw = [...days];
    [sw[di], sw[dj]] = [sw[dj], sw[di]];
    commit(`${days[di].label} moved ${dir < 0 ? "earlier" : "later"}`, { weeks: setWeekDays(weeks, wi, remapDaysShared(sw, x => x === di ? dj : x === dj ? di : x)) });
    if (view === "day" && dayIdx === di) setDayIdx(dj);
  };
  const removeDayFrom = (days, di) => remapDaysShared(days.filter((_, j) => j !== di), x => x === di ? null : x > di ? x - 1 : x);
  const deleteDay = (wi, di) => {
    const days = weeks[wi].days;
    if (days.length <= 1) { window.alert("A week needs at least one day. Delete the week instead."); return; }
    const logs = mDayHasLogs(prog, wi, di);
    if (!window.confirm(`Delete ${days[di].label}? All its exercises go.${logs ? ` ${first} has logged this day.` : ""}`)) return;
    commit(`${days[di].label} deleted`, { weeks: setWeekDays(weeks, wi, removeDayFrom(days, di)) });
    setDayIdx(Math.max(0, Math.min(dayIdx, days.length - 2)));
    setView("days");
  };
  const copyDayToWeek = (wi, di, ti, move) => {
    const src = weeks[wi].days[di];
    if (move && mDayHasLogs(prog, wi, di) &&
      !window.confirm(`${first} has logged ${src.label}. Moving it leaves those checks and notes behind. Move it anyway?`)) return;
    let ws = setWeekDays(weeks, ti, [...weeks[ti].days, mCloneDay(src)]);
    if (move) {
      if (weeks[wi].days.length <= 1) { window.alert("That's the only day in this week, so it can't be moved out. Copy it instead."); return; }
      ws = setWeekDays(ws, wi, removeDayFrom(weeks[wi].days, di));
    }
    commit(`${src.label} ${move ? "moved" : "copied"} to ${weeks[ti].label}`, { weeks: ws });
    if (move) { setView("days"); setDayIdx(0); }
  };
  const copyDayToLaterWeeks = (wi, di) => {
    const src = weeks[wi].days[di];
    const later = weeks.length - wi - 1;
    if (!later) return;
    let ws = weeks;
    for (let k = wi + 1; k < weeks.length; k++) ws = setWeekDays(ws, k, [...ws[k].days, mCloneDay(src)]);
    commit(`${src.label} added to ${later} later week${later === 1 ? "" : "s"}`, { weeks: ws });
  };
  const pasteDay = (wi) => {
    if (!mClipboard.day) return;
    commit(`${mClipboard.day.label} pasted`, { weeks: setWeekDays(weeks, wi, [...weeks[wi].days, mCloneDay(mClipboard.day)]) });
  };

  // ── Exercise actions ───────────────────────────────────────────────────
  const exAt = (wi, di, exId) => (weeks[wi]?.days[di]?.exercises || []).findIndex(e => e.id === exId);
  const addExerciseFromSheet = (keepOpen) => {
    if (!draftEx.text.trim()) return;
    const day = weeks[weekIdx].days[dayIdx];
    const newEx = { id: uid(), text: draftEx.text.trim(), sets: draftEx.sets, category: draftEx.category, notes: draftEx.notes };
    onPlanChange({ ...plan, weeks: setWeekDays(weeks, weekIdx, weeks[weekIdx].days.map((d, k) => k === dayIdx ? { ...day, exercises: [...day.exercises, newEx] } : d)) });
    setDraftEx({ text: "", sets: "", category: draftEx.category, notes: "" });
    if (!keepOpen) setShowAddSheet(false);
  };
  const deleteExercise = (wi, di, exId) => {
    const day = weeks[wi].days[di];
    const ei = exAt(wi, di, exId);
    if (ei < 0) return;
    onPlanChange({ ...plan, weeks: setWeekDays(weeks, wi, weeks[wi].days.map((d, k) => k === di ? { ...day, exercises: day.exercises.filter(e => e.id !== exId) } : d)) });
    queueUndoToast({ kind: "exercise_delete", msg: "Exercise deleted", payload: { wi, di, ei, ex: day.exercises[ei] } });
  };
  const moveExercise = (wi, di, ei, dir) => {
    const day = weeks[wi].days[di];
    const ej = ei + dir;
    if (ej < 0 || ej >= day.exercises.length) return;
    const exs = [...day.exercises];
    [exs[ei], exs[ej]] = [exs[ej], exs[ei]];
    onPlanChange({ ...plan, weeks: setWeekDays(weeks, wi, weeks[wi].days.map((d, k) => k === di ? { ...day, exercises: exs } : d)) });
  };
  const duplicateExercise = (wi, di, exId) => {
    const day = weeks[wi].days[di];
    const ei = exAt(wi, di, exId);
    const exs = [...day.exercises.slice(0, ei + 1), mCloneEx(day.exercises[ei]), ...day.exercises.slice(ei + 1)];
    commit("Exercise duplicated", { weeks: setWeekDays(weeks, wi, weeks[wi].days.map((d, k) => k === di ? { ...day, exercises: exs } : d)) });
  };
  const sendExercise = (wi, di, exId, twi, tdi, move) => {
    const src = weeks[wi].days[di];
    const ex = src.exercises.find(e => e.id === exId);
    if (!ex) return;
    if (move && !(ex.sharedDays?.length) && mLogged(prog[`w${wi}_d${di}`]?.[ex.id]) &&
      !window.confirm(`${first} already logged "${ex.text || "this exercise"}". On the new day its check and note won't show. Move it anyway?`)) return;
    const sameWeek = twi === wi;
    // A move inside the week keeps the exercise (and its shared days); anything else is a fresh copy.
    const moved = move && sameWeek ? ex : mCloneEx(ex);
    let ws = weeks;
    if (move) ws = setWeekDays(ws, wi, ws[wi].days.map((d, k) => k === di ? { ...d, exercises: d.exercises.filter(e => e.id !== exId) } : d));
    ws = setWeekDays(ws, twi, ws[twi].days.map((d, k) => k === tdi ? { ...d, exercises: [...d.exercises, moved] } : d));
    const where = `${sameWeek ? "" : weeks[twi].label + " · "}${weeks[twi].days[tdi].label}`;
    commit(`${ex.text || "Exercise"} ${move ? "moved" : "copied"} to ${where}`, { weeks: ws });
  };
  const copyExerciseToLaterWeeks = (wi, di, exId) => {
    const ex = weeks[wi].days[di].exercises.find(e => e.id === exId);
    if (!ex) return;
    let ws = weeks, n = 0, missing = 0;
    for (let k = wi + 1; k < weeks.length; k++) {
      if (!ws[k].days[di]) { missing++; continue; }
      ws = setWeekDays(ws, k, ws[k].days.map((d, j) => j === di ? { ...d, exercises: [...d.exercises, mCloneEx(ex)] } : d));
      n++;
    }
    if (!n) { window.alert(`No later week has a day ${di + 1}.`); return; }
    commit(`Added to day ${di + 1} of ${n} later week${n === 1 ? "" : "s"}${missing ? ` (${missing} had no day ${di + 1})` : ""}`, { weeks: ws });
  };
  const pasteExercise = (wi, di) => {
    if (!mClipboard.ex) return;
    const day = weeks[wi].days[di];
    commit(`${mClipboard.ex.text || "Exercise"} pasted`, { weeks: setWeekDays(weeks, wi, weeks[wi].days.map((d, k) => k === di ? { ...day, exercises: [...day.exercises, mCloneEx(mClipboard.ex)] } : d)) });
  };

  // ── Block info ─────────────────────────────────────────────────────────
  const updateBlock = (patch) => edit(patch, "block:" + Object.keys(patch).sort().join(","));
  const onBlockImage = async (file) => {
    if (!file) return;
    setUploadingBlockImage(true);
    try {
      const url = await uploadExerciseImage(file, `block-${athlete.id}`);
      onPlanChange({ ...plan, blockImageUrl: url, blockImageFocus: plan?.blockImageFocus || "center" });
    } catch (err) {
      console.warn("Block image upload failed:", err);
      alert("Image upload failed. Please try again.");
    } finally { setUploadingBlockImage(false); }
  };
  const onExerciseImage = async (file, exId, wi, di) => {
    if (!file) return;
    setUploadingExImageId(exId);
    try {
      const url = await uploadExerciseImage(file, exId);
      updateExercise(wi, di, exId, { imageUrl: url });
    } catch (err) {
      console.warn("Exercise image upload failed:", err);
      alert("Image upload failed. Please try again.");
    } finally { setUploadingExImageId(null); }
  };

  // ── Publish ────────────────────────────────────────────────────────────
  const openPublish = () => { setPublishDraft([...published]); setShowPublish(true); };
  const togglePublishWeek = (i) => setPublishDraft(prev => prev.includes(i) ? prev.filter(x => x !== i) : [...prev, i].sort((a, b) => a - b));
  const confirmPublish = () => { onPublish(publishDraft); setShowPublish(false); };

  // ── Shared pieces ──────────────────────────────────────────────────────
  const exCount = (wk) => (wk.days || []).reduce((n, d) => n + (d.exercises || []).length, 0);
  const sharedInto = (wk, di) => (wk?.days || []).flatMap((d, odi) => odi === di ? [] : (d.exercises || []).filter(e => Array.isArray(e.sharedDays) && e.sharedDays.includes(di)).map(e => ({ ex: e, fromDi: odi })));

  const renderToast = () => undoToast && (
    <div style={{ position: "fixed", bottom: "calc(84px + env(safe-area-inset-bottom, 0px))", left: "50%", transform: "translateX(-50%)", zIndex: 600, background: C.white, borderRadius: 24, padding: "10px 8px 10px 16px", display: "flex", alignItems: "center", gap: 12, boxShadow: "0 4px 14px rgba(0,0,0,0.3)", maxWidth: "92%", boxSizing: "border-box" }}>
      <span style={{ ...mono, fontSize: 12, color: C.black, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{undoToast.msg}</span>
      {(undoToast.kind === "exercise_delete" || (undoToast.kind === "snapshot" && undoToast.payload)) ? (
        <button onClick={undo} style={{ ...mono, fontSize: 12, padding: "6px 14px", background: C.orange, border: "none", borderRadius: 16, color: "#fff", cursor: "pointer", flexShrink: 0 }}>Undo</button>
      ) : <span style={{ width: 6 }} />}
    </div>
  );

  const liveBanner = (wi) => isLiveWeek(wi) && (
    <div style={{ ...mono, fontSize: 10, color: "#2aaa5e", background: "rgba(42,170,94,0.08)", border: "1px solid rgba(42,170,94,0.3)", borderRadius: 6, padding: "7px 10px", marginBottom: 10 }}>● Live week. {first} sees edits right away.</div>
  );

  const renderSheet = () => {
    if (!sheet) return null;
    const close = () => setSheet(null);
    const run = (fn) => () => { close(); fn(); };
    const { wi, di } = sheet;
    const wk = weeks[wi];

    if (sheet.type === "week" && wk) {
      const later = weeks.length - wi - 1;
      return (
        <MSheet title={wk.label} sub={`${wk.days.length} day${wk.days.length === 1 ? "" : "s"} · ${exCount(wk)} exercises${isLiveWeek(wi) ? " · live" : ""}`} onClose={close}>
          <MAction icon="⧉" label="Duplicate week…" sub="Make 1 or more copies, as drafts" onClick={() => setSheet({ type: "dup", wi, copies: 1, where: later ? "after" : "end" })} />
          <MAction icon="↑" label="Move up" disabled={wi === 0} onClick={run(() => moveWeek(wi, -1))} />
          <MAction icon="↓" label="Move down" disabled={wi === weeks.length - 1} onClick={run(() => moveWeek(wi, 1))} />
          <MAction icon="✎" label="Rename" onClick={() => setSheet({ type: "rename", kind: "week", wi, value: wk.label })} />
          <MAction icon={isLiveWeek(wi) ? "○" : "●"} label={isLiveWeek(wi) ? `Hide from ${first}` : `Make live for ${first}`} onClick={run(() => toggleLive(wi))} />
          <MAction icon="🗑" label="Delete week" danger disabled={weeks.length <= 1} sub={weeks.length <= 1 ? "A plan needs at least one week" : undefined} onClick={run(() => deleteWeek(wi))} />
        </MSheet>
      );
    }

    if (sheet.type === "dup" && wk) {
      const n = sheet.copies;
      const later = weeks.length - wi - 1;
      return (
        <MSheet title={`Duplicate ${wk.label}`} sub="Copies start as drafts. Make them live when you're ready." onClose={close}
          footer={<div style={{ display: "flex", gap: 8 }}>
            <button onClick={close} style={mBtn(false)}>Cancel</button>
            <button onClick={run(() => duplicateWeek(wi, n, sheet.where))} style={mBtn(true)}>Add {n} cop{n === 1 ? "y" : "ies"}</button>
          </div>}>
          <div style={mLabel()}>How many copies</div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
            <button onClick={() => setSheet({ ...sheet, copies: Math.max(1, n - 1) })} style={{ ...mDots(), fontSize: 20, padding: "6px 16px" }}>−</button>
            <div style={{ ...bebas, fontSize: 26, minWidth: 30, textAlign: "center" }}>{n}</div>
            <button onClick={() => setSheet({ ...sheet, copies: Math.min(8, n + 1) })} style={{ ...mDots(), fontSize: 20, padding: "6px 16px" }}>+</button>
          </div>
          <div style={mLabel()}>Where</div>
          {[["after", `Right after ${wk.label}`, later ? `Later weeks move back by ${n}` : "Same as the end here"], ["end", "At the end of the plan", `After ${weeks[weeks.length - 1]?.label}`]].map(([k, l, s]) => (
            <button key={k} onClick={() => setSheet({ ...sheet, where: k })}
              style={{ width: "100%", textAlign: "left", marginBottom: 6, background: sheet.where === k ? "rgba(61,158,122,0.08)" : C.gray, border: `1px solid ${sheet.where === k ? C.orange : C.border}`, borderRadius: 8, padding: "11px 12px", cursor: "pointer" }}>
              <div style={{ fontSize: 14, color: C.white }}>{sheet.where === k ? "◉" : "○"} {l}</div>
              <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 2, marginLeft: 18 }}>{s}</div>
            </button>
          ))}
        </MSheet>
      );
    }

    if (sheet.type === "rename") {
      const save = () => {
        const v = (sheet.value || "").trim();
        if (!v) return;
        if (sheet.kind === "week") commit("Week renamed", { weeks: weeks.map((w, j) => j === wi ? { ...w, label: v } : w) });
        else commit("Day renamed", { weeks: weeks.map((w, j) => j !== wi ? w : { ...w, days: w.days.map((d, k) => k === di ? { ...d, label: v } : d) }) });
        close();
      };
      return (
        <MSheet title={`Rename ${sheet.kind}`} onClose={close}
          footer={<div style={{ display: "flex", gap: 8 }}><button onClick={close} style={mBtn(false)}>Cancel</button><button onClick={save} style={mBtn(true)}>Save</button></div>}>
          <input autoFocus value={sheet.value} onChange={e => setSheet({ ...sheet, value: e.target.value })} onKeyDown={e => { if (e.key === "Enter") save(); }} style={mInput()} />
        </MSheet>
      );
    }

    if (sheet.type === "day" && wk?.days[di]) {
      const d = wk.days[di];
      const later = weeks.length - wi - 1;
      return (
        <MSheet title={`${d.label}`} sub={`${wk.label} · ${d.exercises.length} exercises`} onClose={close}>
          <MAction icon="⧉" label="Duplicate day" sub="The copy goes right after it" onClick={run(() => duplicateDay(wi, di))} />
          <MAction icon="↗" label="Copy to another week…" disabled={weeks.length < 2} onClick={() => setSheet({ type: "pickWeek", wi, di, move: false })} />
          <MAction icon="→" label="Move to another week…" disabled={weeks.length < 2} onClick={() => setSheet({ type: "pickWeek", wi, di, move: true })} />
          <MAction icon="⇉" label="Copy to every later week" sub={later ? `Adds it to the end of ${later} week${later === 1 ? "" : "s"}` : "This is the last week"} disabled={!later} onClick={run(() => copyDayToLaterWeeks(wi, di))} />
          <MAction icon="⎘" label="Copy" sub="Paste it into any week, or another athlete" onClick={run(() => { setClip({ day: d }); queueUndoToast({ kind: "info", msg: `${d.label} copied` }); })} />
          <MAction icon="↑" label="Move earlier" disabled={di === 0} onClick={run(() => moveDay(wi, di, -1))} />
          <MAction icon="↓" label="Move later" disabled={di === wk.days.length - 1} onClick={run(() => moveDay(wi, di, 1))} />
          <MAction icon="✎" label="Rename" onClick={() => setSheet({ type: "rename", kind: "day", wi, di, value: d.label })} />
          <MAction icon="🗑" label="Delete day" danger disabled={wk.days.length <= 1} onClick={run(() => deleteDay(wi, di))} />
        </MSheet>
      );
    }

    if (sheet.type === "pickWeek" && wk?.days[di]) {
      return (
        <MSheet title={`${sheet.move ? "Move" : "Copy"} ${wk.days[di].label} to…`} sub="It goes at the end of that week" onClose={close}>
          {weeks.map((w, ti) => ti === wi ? null : (
            <MAction key={ti} icon={isLiveWeek(ti) ? "●" : "○"} label={w.label} sub={`${w.days.length} day${w.days.length === 1 ? "" : "s"}${isLiveWeek(ti) ? " · live" : ""}`} onClick={run(() => copyDayToWeek(wi, di, ti, sheet.move))} />
          ))}
        </MSheet>
      );
    }

    if (sheet.type === "ex") {
      const ex = wk?.days[di]?.exercises.find(e => e.id === sheet.exId);
      if (!ex) return null;
      const later = weeks.length - wi - 1;
      return (
        <MSheet title={ex.text || "Untitled exercise"} sub={`${wk.label} · ${wk.days[di].label}`} onClose={close}>
          <MAction icon="✎" label="Edit" onClick={() => setSheet({ type: "edit", wi, di, exId: ex.id })} />
          <MAction icon="⧉" label="Duplicate" onClick={run(() => duplicateExercise(wi, di, ex.id))} />
          <MAction icon="→" label="Move to another day…" onClick={() => setSheet({ type: "pickDay", wi, di, exId: ex.id, move: true })} />
          <MAction icon="↗" label="Copy to another day…" onClick={() => setSheet({ type: "pickDay", wi, di, exId: ex.id, move: false })} />
          <MAction icon="⇉" label={`Add to day ${di + 1} of every later week`} disabled={!later} sub={later ? undefined : "This is the last week"} onClick={run(() => copyExerciseToLaterWeeks(wi, di, ex.id))} />
          <MAction icon="⎘" label="Copy" sub="Paste it into any day" onClick={run(() => { setClip({ ex }); queueUndoToast({ kind: "info", msg: "Exercise copied" }); })} />
          <MAction icon="🗑" label="Delete" danger onClick={run(() => deleteExercise(wi, di, ex.id))} />
        </MSheet>
      );
    }

    if (sheet.type === "pickDay") {
      const ex = wk?.days[di]?.exercises.find(e => e.id === sheet.exId);
      if (!ex) return null;
      const order = [wi, ...weeks.map((_, k) => k).filter(k => k !== wi)];
      return (
        <MSheet title={`${sheet.move ? "Move" : "Copy"} to…`} sub={ex.text} onClose={close}>
          {order.map(ti => (
            <div key={ti} style={{ marginBottom: 8 }}>
              <div style={{ ...mLabel(), marginTop: 6 }}>{weeks[ti].label}{ti === wi ? " (this week)" : ""}{isLiveWeek(ti) ? " · live" : ""}</div>
              {weeks[ti].days.map((d, tdi) => (ti === wi && tdi === di) ? null : (
                <MAction key={tdi} icon="›" label={d.label} sub={`${d.exercises.length} exercises`} onClick={run(() => sendExercise(wi, di, ex.id, ti, tdi, sheet.move))} />
              ))}
            </div>
          ))}
        </MSheet>
      );
    }

    if (sheet.type === "edit") {
      const ex = wk?.days[di]?.exercises.find(e => e.id === sheet.exId);
      if (!ex) return null;
      const k = (f) => `ex:${ex.id}:${f}`;
      const up = (patch, f) => updateExercise(wi, di, ex.id, patch, k(f));
      const isUploadingImg = uploadingExImageId === ex.id;
      return (
        <MSheet title="Edit exercise" sub={`${wk.label} · ${wk.days[di].label}`} onClose={close}
          footer={<div style={{ display: "flex", gap: 8 }}>
            <button onClick={run(() => deleteExercise(wi, di, ex.id))} style={{ ...mBtn(false), color: "#a05555" }}>Delete</button>
            <button onClick={close} style={mBtn(true)}>Done</button>
          </div>}>
          <div style={{ marginBottom: 10 }}>
            <div style={mLabel()}>Exercise</div>
            <input value={ex.text || ""} onChange={e => up({ text: e.target.value }, "text")} placeholder="Exercise name" style={mInput()} />
          </div>
          <div style={{ marginBottom: 10 }}>
            <div style={mLabel()}>Sets / reps</div>
            <input value={ex.sets || ""} onChange={e => up({ sets: e.target.value }, "sets")} placeholder="e.g. 3x8 @ 70%" style={{ ...mInput(), color: C.orange, ...mono }} />
          </div>
          <div style={{ marginBottom: 10 }}>
            <div style={mLabel()}>Notes</div>
            <textarea value={ex.notes || ""} onChange={e => up({ notes: e.target.value }, "notes")} placeholder="Tap the mic on your keyboard to dictate. Markdown OK." rows={5}
              style={{ ...mInput(), resize: "vertical", fontFamily: "inherit", lineHeight: 1.4 }} />
          </div>
          <div style={{ marginBottom: 10 }}>
            <div style={mLabel()}>Category</div>
            <select value={ALL_CATEGORIES.includes(ex.category) ? ex.category : "Other"} onChange={e => updateExercise(wi, di, ex.id, { category: e.target.value })} style={mInput()}>
              {ALL_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div style={{ marginBottom: 10 }}>
            <div style={mLabel()}>Video URL</div>
            <input value={ex.videoUrl || ""} onChange={e => up({ videoUrl: e.target.value }, "videoUrl")} placeholder="YouTube, Google Drive, etc." style={{ ...mInput(), fontSize: 14, ...mono }} />
          </div>
          <div style={{ marginBottom: 10 }}>
            <div style={mLabel()}>Alternation (A/B weeks)</div>
            <button onClick={() => updateExercise(wi, di, ex.id, { type: ex.type === "alternating" ? undefined : "alternating" })}
              style={{ width: "100%", ...mono, fontSize: 11, padding: "10px", background: ex.type === "alternating" ? "rgba(91,127,166,0.15)" : "none", border: `1px solid ${ex.type === "alternating" ? "#5b7fa6" : C.border}`, borderRadius: 6, color: ex.type === "alternating" ? "#5b7fa6" : C.muted, cursor: "pointer" }}>
              {ex.type === "alternating" ? "✓ Alternating" : "Mark as alternating"}
            </button>
          </div>
          <div style={{ marginBottom: 4 }}>
            <div style={mLabel()}>Image</div>
            {ex.imageUrl && <img src={ex.imageUrl} alt={ex.text} style={{ width: "100%", borderRadius: 6, maxHeight: 200, objectFit: "cover", marginBottom: 8 }} />}
            <div style={{ display: "flex", gap: 8 }}>
              <label style={{ flex: 1, textAlign: "center", ...mono, fontSize: 11, padding: "10px", background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: C.muted, cursor: "pointer" }}>
                {isUploadingImg ? "Uploading…" : ex.imageUrl ? "Replace" : "Upload"}
                <input type="file" accept="image/*" style={{ display: "none" }} onChange={e => onExerciseImage(e.target.files?.[0], ex.id, wi, di)} />
              </label>
              {ex.imageUrl && <button onClick={() => updateExercise(wi, di, ex.id, { imageUrl: "" })} style={{ ...mono, fontSize: 11, padding: "10px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: "#a05555", cursor: "pointer" }}>Clear</button>}
            </div>
          </div>
        </MSheet>
      );
    }
    return null;
  };

  // ── Render: plan outline ───────────────────────────────────────────────
  if (view === "weeks") {
    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100%", background: C.black, color: C.white }}>
        <MHeader title={athlete.name} sub={`${weeks.length} week${weeks.length === 1 ? "" : "s"} · ${published.length} live`} right={athlete.id !== TEMPLATE_CREATOR_ID && (
          <button onClick={openPublish} style={{ ...mono, fontSize: 11, padding: "8px 12px", background: C.orange, border: "none", borderRadius: 6, color: "#fff", cursor: "pointer" }}>Publish ↗</button>
        )} />
        <div style={{ flex: 1, overflowY: "auto", padding: "12px 12px 90px" }}>
          {/* Block Info — collapsible */}
          <div style={{ marginBottom: 14, background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, overflow: "hidden" }}>
            <button onClick={() => setShowBlockInfo(v => !v)}
              style={{ width: "100%", textAlign: "left", background: "none", border: "none", padding: "12px 14px", color: C.white, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>Block Info</span>
                {(() => { const st = readStatus(plan, athleteProgress); const un = [st.update && !st.update.seen && "update", st.overview && !st.overview.seen && "overview"].filter(Boolean);
                  return un.length ? <span style={{ ...mono, fontSize: 9, padding: "1px 6px", borderRadius: 4, color: "#fff", background: C.purple }}>📣 unseen {un.join(" + ")}</span> : null; })()}
              </span>
              <span style={{ ...mono, fontSize: 12, color: C.muted }}>{showBlockInfo ? "▲" : "▼"}</span>
            </button>
            {showBlockInfo && (
              <div style={{ padding: "0 14px 14px", display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", gap: 8 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>START</div>
                    <input type="date" value={plan?.blockStart || ""} onChange={e => updateBlock({ blockStart: e.target.value })}
                      style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "8px 10px", color: C.white, fontSize: 12, outline: "none", colorScheme: "dark", ...mono }} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>END</div>
                    <input type="date" value={plan?.blockEnd || ""} onChange={e => updateBlock({ blockEnd: e.target.value })}
                      style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "8px 10px", color: C.white, fontSize: 12, outline: "none", colorScheme: "dark", ...mono }} />
                  </div>
                </div>
                <div>
                  <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>BLOCK OVERVIEW (athletes see this)</div>
                  <OverviewNewToggle plan={plan} athleteProgress={athleteProgress} onPatch={patch => updateBlock(patch)} name={athlete?.name?.split(" ")[0] || "athlete"} />
                  <ReadReceipt status={readStatus(plan, athleteProgress).overview} name={athlete?.name?.split(" ")[0] || "athlete"} />
                  <OverviewCreatedInput plan={plan} onPatch={patch => updateBlock(patch)} />
                  <textarea value={plan?.blockNotes || ""} onChange={e => updateBlock({ blockNotes: e.target.value })}
                    placeholder="Coaching notes for this block. Markdown OK." rows={3}
                    style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 13, outline: "none", resize: "vertical", fontFamily: "inherit" }} />
                  <OverviewArchive athlete={athlete} plan={plan} onPatch={patch => updateBlock(patch)} coachKey={coachKey} />
                </div>
                <div>
                  <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>BLOCK UPDATE (visible to athlete)</div>
                  <ReadReceipt status={readStatus(plan, athleteProgress).update} name={athlete?.name?.split(" ")[0] || "athlete"} />
                  <textarea value={plan?.blockUpdate || ""} onChange={e => updateBlock({ blockUpdate: e.target.value, blockUpdateAt: new Date().toISOString() })}
                    placeholder="Message for the athlete. Markdown OK." rows={3}
                    style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 13, outline: "none", resize: "vertical", fontFamily: "inherit" }} />
                </div>
                <div>
                  <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>BLOCK IMAGE</div>
                  {plan?.blockImageUrl && (
                    <div style={{ marginBottom: 8 }}>
                      <img src={plan.blockImageUrl} alt="Block" style={{ width: "100%", borderRadius: 6, maxHeight: 200, objectFit: "cover", objectPosition: `center ${plan.blockImageFocus || "center"}` }} />
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 8 }}>
                    <label style={{ ...mono, fontSize: 11, padding: "10px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: C.muted, cursor: "pointer", flex: 1, textAlign: "center" }}>
                      {uploadingBlockImage ? "Uploading…" : plan?.blockImageUrl ? "Replace image" : "Upload image"}
                      <input type="file" accept="image/*" style={{ display: "none" }} onChange={e => onBlockImage(e.target.files?.[0])} />
                    </label>
                    {plan?.blockImageUrl && (
                      <button onClick={async () => { try { await dbDeleteBlockImage(plan.blockImageUrl); } catch(e) {} updateBlock({ blockImageUrl: null, blockImageFocus: null }); }}
                        style={{ ...mono, fontSize: 11, padding: "10px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: "#a05555", cursor: "pointer" }}>Clear</button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>Weeks</div>
            {weeks.length > 1 && (
              <button onClick={() => setReorderWeeks(v => !v)} style={{ ...mono, fontSize: 11, padding: "6px 10px", background: reorderWeeks ? "rgba(61,158,122,0.12)" : "none", border: `1px solid ${reorderWeeks ? C.orange : C.border}`, borderRadius: 6, color: reorderWeeks ? C.orange : C.muted, cursor: "pointer" }}>{reorderWeeks ? "Done" : "Reorder"}</button>
            )}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {weeks.map((wk, wi) => (
              <div key={wi} onClick={reorderWeeks ? undefined : () => { setWeekIdx(wi); setView("days"); setReorderDays(false); }}
                style={{ background: C.gray, border: `1px solid ${isLiveWeek(wi) ? "rgba(42,170,94,0.45)" : C.border}`, borderRadius: 10, padding: "12px 12px 12px 14px", cursor: reorderWeeks ? "default" : "pointer", display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                    <span style={{ fontSize: 15, fontWeight: 600, color: C.white, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{wk.label}</span>
                    <span style={{ ...mono, fontSize: 9, padding: "2px 6px", borderRadius: 4, flexShrink: 0, color: isLiveWeek(wi) ? "#2aaa5e" : C.muted, background: isLiveWeek(wi) ? "rgba(42,170,94,0.1)" : C.gray2 }}>{isLiveWeek(wi) ? "● Live" : "Draft"}</span>
                  </div>
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    {wk.days.map((d, di) => (
                      <span key={di} style={{ ...mono, fontSize: 9, padding: "2px 6px", borderRadius: 4, background: C.gray2, color: d.exercises.length ? C.white : C.muted }}>D{di + 1} · {d.exercises.length}</span>
                    ))}
                  </div>
                </div>
                {reorderWeeks ? (
                  <>
                    <button onClick={() => moveWeek(wi, -1)} disabled={wi === 0} style={mArrow(wi === 0)}>↑</button>
                    <button onClick={() => moveWeek(wi, 1)} disabled={wi === weeks.length - 1} style={mArrow(wi === weeks.length - 1)}>↓</button>
                  </>
                ) : (
                  <button onClick={e => { e.stopPropagation(); setSheet({ type: "week", wi }); }} aria-label={`${wk.label} actions`} style={mDots()}>⋯</button>
                )}
              </div>
            ))}
          </div>
          <button onClick={addWeek} style={{ width: "100%", marginTop: 12, ...mono, fontSize: 12, padding: "14px", background: "none", border: `1px dashed ${C.border}`, borderRadius: 8, color: C.muted, cursor: "pointer" }}>+ Add Week</button>
          <div style={{ ...mono, fontSize: 10, color: C.muted, textAlign: "center", marginTop: 12 }}>Tap ⋯ on a week to duplicate, move, rename or publish it.</div>
        </div>

        {showPublish && (
          <MSheet title="Publish weeks" sub="Pick which weeks the athlete can see." onClose={() => setShowPublish(false)}
            footer={<div style={{ display: "flex", gap: 8, paddingTop: 2, borderTop: `1px solid ${C.border}` }}>
              <button onClick={() => setShowPublish(false)} style={mBtn(false)}>Cancel</button>
              <button onClick={confirmPublish} style={mBtn(true)}>Publish {publishDraft.length}</button>
            </div>}>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {weeks.map((wk, i) => {
                const isOn = publishDraft.includes(i);
                return (
                  <button key={i} onClick={() => togglePublishWeek(i)} style={{ flexShrink: 0, width: "100%", textAlign: "left", background: isOn ? "rgba(61,158,122,0.08)" : C.gray, border: `1px solid ${isOn ? "#3d9e7a" : C.border}`, borderRadius: 6, padding: "12px 14px", color: C.white, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ fontSize: 14 }}>{wk.label}</span>
                    <span style={{ ...mono, fontSize: 12, color: isOn ? "#3d9e7a" : C.muted }}>{isOn ? "✓" : "○"}</span>
                  </button>
                );
              })}
            </div>
          </MSheet>
        )}
        {renderSheet()}
        {renderToast()}
      </div>
    );
  }

  // ── Render: one week ───────────────────────────────────────────────────
  if (view === "days") {
    const wk = weeks[weekIdx];
    if (!wk) { setView("weeks"); return null; }
    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100%", background: C.black, color: C.white }}>
        <MHeader title={wk.label} sub={`${athlete.name} · week ${weekIdx + 1} of ${weeks.length}`} onBack={() => { setReorderDays(false); setView("weeks"); }}
          right={<button onClick={() => setSheet({ type: "week", wi: weekIdx })} aria-label="Week actions" style={mDots()}>⋯</button>} />
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "8px 12px", borderBottom: `1px solid ${C.border}` }}>
          <button disabled={weekIdx === 0} onClick={() => setWeekIdx(weekIdx - 1)} style={mArrow(weekIdx === 0)}>‹ {weeks[weekIdx - 1]?.label || "Prev"}</button>
          {wk.days.length > 1 && <button onClick={() => setReorderDays(v => !v)} style={{ ...mArrow(false), color: reorderDays ? C.orange : C.muted, borderColor: reorderDays ? C.orange : C.border }}>{reorderDays ? "Done" : "Reorder"}</button>}
          <button disabled={weekIdx === weeks.length - 1} onClick={() => setWeekIdx(weekIdx + 1)} style={mArrow(weekIdx === weeks.length - 1)}>{weeks[weekIdx + 1]?.label || "Next"} ›</button>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "12px 12px 90px" }}>
          {liveBanner(weekIdx)}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {wk.days.map((day, di) => {
              const shared = sharedInto(wk, di);
              return (
                <div key={di} onClick={reorderDays ? undefined : () => { setDayIdx(di); setView("day"); setReorderMode(false); }}
                  style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, padding: "12px 12px 12px 14px", cursor: reorderDays ? "default" : "pointer" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 15, fontWeight: 600, color: C.white, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{day.label}</div>
                      <div style={{ ...mono, fontSize: 10, color: C.muted }}>{day.exercises.length} exercise{day.exercises.length === 1 ? "" : "s"}{shared.length ? ` · +${shared.length} shared` : ""}</div>
                    </div>
                    {reorderDays ? (
                      <>
                        <button onClick={() => moveDay(weekIdx, di, -1)} disabled={di === 0} style={mArrow(di === 0)}>↑</button>
                        <button onClick={() => moveDay(weekIdx, di, 1)} disabled={di === wk.days.length - 1} style={mArrow(di === wk.days.length - 1)}>↓</button>
                      </>
                    ) : (
                      <button onClick={e => { e.stopPropagation(); setSheet({ type: "day", wi: weekIdx, di }); }} aria-label={`${day.label} actions`} style={mDots()}>⋯</button>
                    )}
                  </div>
                  {!reorderDays && day.exercises.length > 0 && (
                    <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 3 }}>
                      {day.exercises.map((ex, ei) => (
                        <div key={ex.id || ei} style={{ display: "flex", gap: 8, fontSize: 12, lineHeight: 1.35 }}>
                          <span style={{ color: C.white, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ex.text || "Untitled exercise"}</span>
                          {ex.sets && <span style={{ ...mono, fontSize: 10, color: C.orange, flexShrink: 0, maxWidth: "40%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ex.sets}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button onClick={() => addDay(weekIdx)} style={{ flex: 1, ...mono, fontSize: 12, padding: "14px", background: "none", border: `1px dashed ${C.border}`, borderRadius: 8, color: C.muted, cursor: "pointer" }}>+ Add Day</button>
            {mClipboard.day && <button onClick={() => pasteDay(weekIdx)} style={{ flex: 1, ...mono, fontSize: 12, padding: "14px", background: "none", border: `1px dashed ${C.orange}`, borderRadius: 8, color: C.orange, cursor: "pointer", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Paste {mClipboard.day.label}</button>}
          </div>
          <button onClick={() => setArranging(true)}
            style={{ width: "100%", marginTop: 8, ...mono, fontSize: 12, padding: "12px", background: "none", border: `1px solid ${C.border}`, borderRadius: 8, color: C.muted, cursor: "pointer" }}>⇄ Arrange days (drag exercises between days)</button>
        </div>
        {arranging && (
          <WeekArranger days={wk.days} weekIdx={weekIdx} weekLabel={wk.label} isLive={isLiveWeek(weekIdx)}
            athleteName={athlete?.name} progress={athleteProgress} mobile
            onSave={(days) => commit("Days arranged", { weeks: setWeekDays(weeks, weekIdx, days) })} onClose={() => setArranging(false)} />
        )}
        {renderSheet()}
        {renderToast()}
      </div>
    );
  }

  // ── Render: one day ────────────────────────────────────────────────────
  if (view === "day") {
    const wk = weeks[weekIdx];
    const day = wk?.days[dayIdx];
    if (!day) { setView("days"); return null; }
    const shared = sharedInto(wk, dayIdx);
    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100%", background: C.black, color: C.white }}>
        <MHeader title={day.label} sub={`${wk.label} · ${athlete.name}`} onBack={() => { setReorderMode(false); setView("days"); }}
          right={<div style={{ display: "flex", gap: 6 }}>
            {day.exercises.length >= 2 && (
              <button onClick={() => setReorderMode(v => !v)} style={{ ...mono, fontSize: 11, padding: "8px 10px", background: reorderMode ? "rgba(61,158,122,0.12)" : "none", border: `1px solid ${reorderMode ? C.orange : C.border}`, borderRadius: 6, color: reorderMode ? C.orange : C.muted, cursor: "pointer" }}>{reorderMode ? "Done" : "Reorder"}</button>
            )}
            <button onClick={() => setSheet({ type: "day", wi: weekIdx, di: dayIdx })} aria-label="Day actions" style={mDots()}>⋯</button>
          </div>} />
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "8px 12px", borderBottom: `1px solid ${C.border}` }}>
          <button disabled={dayIdx === 0} onClick={() => { setDayIdx(dayIdx - 1); setReorderMode(false); }} style={mArrow(dayIdx === 0)}>‹ {wk.days[dayIdx - 1]?.label || "Prev"}</button>
          <span style={{ ...mono, fontSize: 10, color: C.muted, alignSelf: "center" }}>day {dayIdx + 1} of {wk.days.length}</span>
          <button disabled={dayIdx === wk.days.length - 1} onClick={() => { setDayIdx(dayIdx + 1); setReorderMode(false); }} style={mArrow(dayIdx === wk.days.length - 1)}>{wk.days[dayIdx + 1]?.label || "Next"} ›</button>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "12px 12px 90px" }}>
          {liveBanner(weekIdx)}
          {!reorderMode && (
            <div style={{ marginBottom: 12 }}>
              <div style={mLabel()}>Day label</div>
              <input value={day.label} onChange={e => updateDayFields(weekIdx, dayIdx, { label: e.target.value }, `day:${weekIdx}:${dayIdx}:label`)} style={mInput()} />
            </div>
          )}

          {day.exercises.length === 0 ? (
            <div style={{ ...mono, fontSize: 11, color: C.muted, textAlign: "center", padding: "30px 0" }}>No exercises yet. Tap + Add Exercise below.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {day.exercises.map((ex, ei) => (
                <div key={ex.id || ei} onClick={reorderMode ? undefined : () => setSheet({ type: "edit", wi: weekIdx, di: dayIdx, exId: ex.id })}
                  style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "10px 8px 10px 12px", display: "flex", alignItems: "center", gap: 8, cursor: reorderMode ? "default" : "pointer" }}>
                  <span style={{ ...mono, fontSize: 10, color: C.muted, width: 16, flexShrink: 0 }}>{ei + 1}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, color: C.white, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ex.text || "Untitled exercise"}</div>
                    {(ex.sets || ex.notes) && (
                      <div style={{ display: "flex", gap: 8, marginTop: 2, minWidth: 0 }}>
                        {ex.sets && <span style={{ ...mono, fontSize: 11, color: C.orange, flexShrink: 0, maxWidth: "50%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ex.sets}</span>}
                        {ex.notes && <span style={{ fontSize: 11, color: C.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ex.notes}</span>}
                      </div>
                    )}
                    {(ex.sharedDays?.length > 0 || ex.type === "alternating" || ex.videoUrl || ex.imageUrl) && (
                      <div style={{ ...mono, fontSize: 9, color: C.purple, marginTop: 2 }}>
                        {[ex.sharedDays?.length > 0 && `also on ${ex.sharedDays.map(x => wk.days[x]?.label).filter(Boolean).join(", ")}`, ex.type === "alternating" && "A/B", ex.videoUrl && "video", ex.imageUrl && "image"].filter(Boolean).join(" · ")}
                      </div>
                    )}
                  </div>
                  {reorderMode ? (
                    <>
                      <button onClick={() => moveExercise(weekIdx, dayIdx, ei, -1)} disabled={ei === 0} style={mArrow(ei === 0)}>↑</button>
                      <button onClick={() => moveExercise(weekIdx, dayIdx, ei, 1)} disabled={ei === day.exercises.length - 1} style={mArrow(ei === day.exercises.length - 1)}>↓</button>
                    </>
                  ) : (
                    <button onClick={e => { e.stopPropagation(); setSheet({ type: "ex", wi: weekIdx, di: dayIdx, exId: ex.id }); }} aria-label="Exercise actions" style={mDots()}>⋯</button>
                  )}
                </div>
              ))}
            </div>
          )}

          {shared.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div style={mLabel()}>Also on this day ({first} picks the day)</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {shared.map(({ ex, fromDi }) => (
                  <div key={ex.id} onClick={() => { setDayIdx(fromDi); setReorderMode(false); }}
                    style={{ background: "none", border: `1px dashed ${C.purple}`, borderRadius: 8, padding: "10px 12px", cursor: "pointer" }}>
                    <div style={{ fontSize: 13, color: C.white, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ex.text || "Untitled exercise"}</div>
                    <div style={{ ...mono, fontSize: 10, color: C.purple, marginTop: 2 }}>Lives on {wk.days[fromDi]?.label}. Tap to edit it there.</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!reorderMode && mClipboard.ex && (
            <button onClick={() => pasteExercise(weekIdx, dayIdx)} style={{ width: "100%", marginTop: 10, ...mono, fontSize: 12, padding: "12px", background: "none", border: `1px dashed ${C.orange}`, borderRadius: 8, color: C.orange, cursor: "pointer", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Paste {mClipboard.ex.text || "exercise"}</button>
          )}
        </div>

        {!reorderMode && (
          <div style={{ position: "sticky", bottom: 0, padding: "10px 12px calc(10px + env(safe-area-inset-bottom, 0px))", background: C.black, borderTop: `1px solid ${C.border}` }}>
            <button onClick={() => { setDraftEx({ text: "", sets: "", category: "Strength", notes: "" }); setShowAddSheet(true); }}
              style={{ width: "100%", ...mono, fontSize: 13, padding: "14px", background: C.orange, border: "none", borderRadius: 8, color: "#fff", cursor: "pointer" }}>+ Add Exercise</button>
          </div>
        )}

        {showAddSheet && (
          <MSheet title="Add exercise" sub={`${wk.label} · ${day.label}`} onClose={() => setShowAddSheet(false)}
            footer={<div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => addExerciseFromSheet(true)} disabled={!draftEx.text.trim()} style={{ ...mBtn(false), opacity: draftEx.text.trim() ? 1 : 0.4 }}>Add another</button>
              <button onClick={() => addExerciseFromSheet(false)} disabled={!draftEx.text.trim()} style={{ ...mBtn(true), background: draftEx.text.trim() ? C.orange : C.gray3 }}>Add</button>
            </div>}>
            <div style={{ marginBottom: 10 }}>
              <div style={mLabel()}>Exercise</div>
              <input value={draftEx.text} onChange={e => setDraftEx(d => ({ ...d, text: e.target.value }))} autoFocus placeholder="Exercise name" style={mInput()} />
            </div>
            <div style={{ marginBottom: 10 }}>
              <div style={mLabel()}>Sets / reps</div>
              <input value={draftEx.sets} onChange={e => setDraftEx(d => ({ ...d, sets: e.target.value }))} placeholder="e.g. 3x8 @ 70%" style={{ ...mInput(), color: C.orange, ...mono }} />
            </div>
            <div style={{ marginBottom: 10 }}>
              <div style={mLabel()}>Notes</div>
              <textarea value={draftEx.notes} onChange={e => setDraftEx(d => ({ ...d, notes: e.target.value }))} placeholder="Tap the mic on your keyboard to dictate. Markdown OK." rows={4} style={{ ...mInput(), resize: "vertical", fontFamily: "inherit", lineHeight: 1.4 }} />
            </div>
            <div style={{ marginBottom: 4 }}>
              <div style={mLabel()}>Category</div>
              <select value={ALL_CATEGORIES.includes(draftEx.category) ? draftEx.category : "Other"} onChange={e => setDraftEx(d => ({ ...d, category: e.target.value }))} style={mInput()}>
                {ALL_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </MSheet>
        )}
        {renderSheet()}
        {renderToast()}
      </div>
    );
  }

  return null;
}

function CoachPlanEditor({ athlete, plan, onPlanChange, onPublish, templates = [], onSaveTemplate, sharedWeekIdx, setSharedWeekIdx, sharedDay, setSharedDay, athleteProgress, coachKey }) {
  const [_activeWeek, _setActiveWeek] = useState(0);
  const activeWeek = sharedWeekIdx !== undefined ? sharedWeekIdx : _activeWeek;
  const setActiveWeek = setSharedWeekIdx || _setActiveWeek;
  const [clipboard, setClipboard] = useState(null);
  const [dayClipboard, setDayClipboard] = useState(null);
  const [showPasteDraft, setShowPasteDraft] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteError, setPasteError] = useState("");
  const [editingWeekLabel, setEditingWeekLabel] = useState(null);
  const [draftWeekLabel, setDraftWeekLabel] = useState("");
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [publishDraft, setPublishDraft] = useState([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [showBlockOverview, setShowBlockOverview] = useState(false);
  const [overviewExpanded, setOverviewExpanded] = useState({});
  const [savingTemplate, setSavingTemplate] = useState(null); // {type, data} prompt for name
  const [templateWeekPick, setTemplateWeekPick] = useState([]);
  const [pinPrompt, setPinPrompt] = useState(null); // v39: { weekIdx, day } — pin + changeover-day prompt // v35: week indices included when saving a block template
  const [templateName, setTemplateName] = useState("");
  const [showWeekTemplates, setShowWeekTemplates] = useState(false);
  const [showDayTemplates, setShowDayTemplates] = useState(false);
  const [showBlockTemplates, setShowBlockTemplates] = useState(false);
  const [arranging, setArranging] = useState(false); // drag-and-drop "Arrange days" board

  const weeks = plan?.weeks || [];
  const published = plan?.published || [];

  // figure out current week number for coach context
  const currentWeekIdx = (() => {
    const ovIdx = overrideWeekIdx(plan?.currentWeekOverride, weeks.length);
    if (ovIdx != null) return ovIdx;
    if (!plan?.blockStart) return null;
    const [sy, sm, sd] = plan.blockStart.split("-").map(Number);
    const start = new Date(sy, sm - 1, sd);
    const now = new Date(); now.setHours(0,0,0,0);
    if (now < start) return null;
    return Math.min(Math.floor((now - start) / (7*24*60*60*1000)), weeks.length - 1);
  })();

  const updateWeek = (i, days) => {
    const w = weeks.map((wk, j) => j===i ? {...wk, days} : wk);
    onPlanChange({...plan, weeks: w});
  };
  const addWeek = () => {
    const newWeek = { label: `Week ${weeks.length+1}`, days: [{ label: "Day 1", exercises: [] }] };
    const w = [...weeks, newWeek];
    onPlanChange({...plan, weeks: w});
    setActiveWeek(w.length - 1);
  };
  const copyWeekForward = () => {
    const src = weeks[activeWeek];
    const newWeek = {
      label: `Week ${weeks.length+1}`,
      days: src.days.map(d => ({ ...d, exercises: d.exercises.map(e => ({...e, id: uid()})) }))
    };
    const w = [...weeks, newWeek];
    onPlanChange({...plan, weeks: w});
    setActiveWeek(w.length - 1);
  };
  const removeWeek = (i) => {
    if (weeks.length <= 1) return;
    const w = weeks.filter((_, j) => j !== i);
    const newPublished = published.filter(p => p !== i).map(p => p > i ? p - 1 : p);
    onPlanChange({...plan, weeks: w, published: newPublished});
    setActiveWeek(Math.min(activeWeek, w.length - 1));
  };
  const renameWeek = (i, l) => {
    const w = weeks.map((wk, j) => j===i ? {...wk, label: l} : wk);
    onPlanChange({...plan, weeks: w});
  };
  const moveWeek = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= weeks.length) return;
    const w = [...weeks];
    [w[i], w[j]] = [w[j], w[i]];
    // fix published indices — v33: and keep the array SORTED. Remapping
    // values without sorting left published in publish order, which the
    // athlete view rendered verbatim (weeks out of sequence).
    const newPublished = published.map(p => p === i ? j : p === j ? i : p).sort((a, b) => a - b);
    onPlanChange({...plan, weeks: w, published: newPublished});
    setActiveWeek(j);
  };
  const setWeekVolume = (i, v) => {
    const w = weeks.map((wk, j) => j===i ? {...wk, volume: v} : wk);
    onPlanChange({...plan, weeks: w});
  };
  const toggleVolumePublished = () => {
    onPlanChange({...plan, volumePublished: !plan.volumePublished});
  };

  // load templates when editor mounts or athlete changes
  const [localTemplates, setLocalTemplates] = React.useState(templates);
  React.useEffect(() => { setLocalTemplates(templates); }, [templates]);

  // v35: block templates save only the picked weeks (kept in plan order)
  const canSaveTemplate = !!savingTemplate && !!templateName.trim() && (savingTemplate.type !== "block" || templateWeekPick.length > 0);
  const commitSaveTemplate = () => {
    if (!canSaveTemplate) return;
    let data = savingTemplate.data;
    if (savingTemplate.type === "block") {
      const src = savingTemplate.data?.weeks || [];
      data = { ...savingTemplate.data, weeks: [...templateWeekPick].sort((a, b) => a - b).map(i => src[i]).filter(Boolean) };
    }
    handleSaveTemplate(templateName.trim(), savingTemplate.type, data);
    setSavingTemplate(null);
  };
  const handleSaveTemplate = async (name, type, data) => {
    if (onSaveTemplate) await onSaveTemplate(name, type, data);
  };

  const openPublish = () => {
    setPublishDraft([...published]);
    setShowPublishModal(true);
  };
  const togglePublishWeek = (i) => {
    setPublishDraft(prev => prev.includes(i) ? prev.filter(x => x !== i) : [...prev, i]);
  };
  const confirmPublish = () => {
    onPublish(publishDraft);
    setShowPublishModal(false);
  };

  const week = weeks[activeWeek];

  return (
    <div style={{ maxWidth: 700, margin: "0 auto", padding: "20px 16px" }}>
      {/* Athlete header */}
      <div style={{ marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div>
          <div style={{ ...bebas, fontSize: 26, letterSpacing: 1 }}>{athlete.name}</div>
          <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 2 }}><Badge type={athlete.type} /><span style={{ ...mono, fontSize: 10, color: C.muted }}>{athlete.level}</span></div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button onClick={() => setShowBlockOverview(v => !v)} style={{ ...mono, fontSize: 11, padding: "9px 14px", borderRadius: 7, border: `1px solid ${showBlockOverview ? C.orange : C.border}`, background: showBlockOverview ? "rgba(61,158,122,0.08)" : "none", color: showBlockOverview ? C.orange : C.muted, cursor: "pointer" }}>
            {showBlockOverview ? "▲ Collapse" : "▼ View All"}
          </button>
          <button onClick={() => { if (currentWeekIdx != null) setActiveWeek(currentWeekIdx); }}
            title={currentWeekIdx != null ? "Jump to this week" : "Select a week tab, then tap 📍 to set it as this week"}
            style={{ ...mono, fontSize: 11, padding: "9px 14px", borderRadius: 7, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: currentWeekIdx != null ? "pointer" : "default" }}>
            {currentWeekIdx != null ? `This week: ${weeks[currentWeekIdx]?.label || `Week ${currentWeekIdx + 1}`}${plan?.currentWeekOverride != null ? " 📍" : ""}${typeof plan?.currentWeekOverride?.changeoverDay === "number" ? ` · rolls over ${DAY_NAMES[plan.currentWeekOverride.changeoverDay].slice(0, 3)}` : ""}` : "This week: not set — 📍 a week"}
          </button>
          {athlete.id !== TEMPLATE_CREATOR_ID && <button onClick={openPublish} style={{ ...mono, fontSize: 11, padding: "9px 18px", borderRadius: 7, border: "none", background: C.orange, color: "#fff", cursor: "pointer", letterSpacing: 0.5, fontWeight: 500 }}>
            Publish to Athlete ↗
          </button>}
        </div>
      </div>

      {/* Full block view */}
      {showBlockOverview && (
        <div style={{ marginBottom: 20, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, overflow: "hidden" }}>
          <div style={{ padding: "12px 16px", borderBottom: `1px solid ${C.border}`, background: C.gray }}>
            <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>Full Block — {weeks.length} Week{weeks.length !== 1 ? "s" : ""}</div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <div style={{ display: "flex", gap: 0, minWidth: weeks.length * 160 }}>
              {weeks.map((wk, wi) => (
                <div key={wi} style={{ flex: 1, minWidth: 160, borderRight: wi < weeks.length - 1 ? `1px solid ${C.border}` : "none" }}>
                  <div style={{ padding: "8px 12px", background: activeWeek === wi ? "rgba(61,158,122,0.08)" : C.gray, borderBottom: `1px solid ${C.border}`, display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}
                    onClick={() => { setActiveWeek(wi); setShowBlockOverview(false); }}>
                    <div style={{ ...bebas, fontSize: 13, color: activeWeek === wi ? C.orange : C.white }}>{wk.label}</div>
                    {published.includes(wi) && <span style={{ ...mono, fontSize: 8, color: "#2aaa5e" }}>● live</span>}
                  </div>
                  {wk.days.map((day, di) => {
                    const key = `${wi}-${di}`;
                    const expanded = overviewExpanded[key];
                    return (
                      <div key={di} style={{ borderBottom: `1px solid ${C.border}` }}>
                        <div style={{ padding: "6px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer", background: C.gray }}
                          onClick={() => setOverviewExpanded(prev => ({ ...prev, [key]: !prev[key] }))}>
                          <div style={{ ...mono, fontSize: 10, color: C.muted, fontWeight: 500 }}>{day.label}</div>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span style={{ ...mono, fontSize: 10, color: C.muted }}>{day.exercises.length} ex</span>
                            <span style={{ ...mono, fontSize: 10, color: C.muted }}>{expanded ? "▲" : "▼"}</span>
                          </div>
                        </div>
                        <div style={{ padding: expanded ? "4px 0 6px" : 0, overflow: "hidden", maxHeight: expanded ? 999 : 0, transition: "max-height 0.2s" }}>
                          {day.exercises.map((ex, ei) => (
                            <div key={ei} style={{ padding: "4px 12px", borderTop: ei > 0 ? `1px solid ${C.border}` : "none" }}>
                              <div style={{ fontSize: 12, color: C.white, lineHeight: 1.3, marginBottom: 1 }}>{ex.text}</div>
                              {ex.sets && <div style={{ ...mono, fontSize: 10, color: C.orange }}>{ex.sets}</div>}
                              {ex.notes && expanded && <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 2, lineHeight: 1.4, fontStyle: "italic" }}>{ex.notes}</div>}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Block overview */}
      <div style={{ marginBottom: 20, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 8, padding: "14px 16px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
          <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted }}>Block Overview / Read Me</div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={() => { setSavingTemplate({ type: "block", data: { weeks: plan?.weeks || [], blockNotes: plan?.blockNotes || "" } }); setTemplateWeekPick((plan?.weeks || []).map((_, i) => i)); setTemplateName(""); }}
              style={{ ...mono, fontSize: 10, padding: "4px 8px", background: "none", border: `1px solid ${C.border}`, borderRadius: 4, color: C.orange, cursor: "pointer" }}
              title="Save the whole block, or pick a range of weeks, as a template">★ Save block</button>
            {localTemplates.filter(t => t.type === "block").length > 0 && (
              <button onClick={() => setShowBlockTemplates(true)}
                style={{ ...mono, fontSize: 10, padding: "4px 8px", background: "none", border: `1px dashed ${C.orange}`, borderRadius: 4, color: C.orange, cursor: "pointer" }}
                title="Load a saved block template">★ Load block</button>
            )}
            <button onClick={() => { setShowPasteDraft(true); setPasteText(""); setPasteError(""); }}
              style={{ ...mono, fontSize: 10, padding: "4px 8px", background: "none", border: `1px solid ${C.border}`, borderRadius: 4, color: C.purple, cursor: "pointer" }}
              title="Paste a structured plan draft (JSON) to generate weeks">📋 Paste draft</button>
          </div>
        </div>
        <div style={{ display: "flex", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 120 }}>
            <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>START DATE</div>
            <input type="date" value={plan?.blockStart || ""} onChange={e => onPlanChange({ ...plan, blockStart: e.target.value })}
              style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "6px 8px", color: C.white, fontSize: 12, outline: "none", colorScheme: "light dark", ...mono }} />
          </div>
          <div style={{ flex: 1, minWidth: 120 }}>
            <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>END DATE</div>
            <input type="date" value={plan?.blockEnd || ""} onChange={e => onPlanChange({ ...plan, blockEnd: e.target.value })}
              style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "6px 8px", color: C.white, fontSize: 12, outline: "none", colorScheme: "light dark", ...mono }} />
          </div>
        </div>
        <OverviewNewToggle plan={plan} athleteProgress={athleteProgress} onPatch={patch => onPlanChange({ ...plan, ...patch })} name={athlete?.name?.split(" ")[0] || "athlete"} />
        <ReadReceipt status={readStatus(plan, athleteProgress).overview} name={athlete?.name?.split(" ")[0] || "athlete"} />
        <OverviewCreatedInput plan={plan} onPatch={patch => onPlanChange({ ...plan, ...patch })} />
        <RichTextEditor value={plan?.blockNotes || ""} onChange={v => onPlanChange({ ...plan, blockNotes: v })}
          placeholder="Write notes about the goals, purpose, and context of this training block. Use **bold**, *italic*, - bullets. Athletes will see this when they tap 'Overview'."
          rows={4} />
        <OverviewArchive athlete={athlete} plan={plan} onPatch={patch => onPlanChange({ ...plan, ...patch })} coachKey={coachKey} />
        {showPasteDraft && (
          <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 800, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }} onClick={() => setShowPasteDraft(false)}>
            <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, padding: 20, width: "100%", maxWidth: 560, maxHeight: "85vh", display: "flex", flexDirection: "column" }} onClick={e => e.stopPropagation()}>
              <div style={{ ...bebas, fontSize: 18, color: C.white, marginBottom: 6 }}>Paste Plan Draft</div>
              <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 10, lineHeight: 1.6 }}>
                Paste a structured draft (JSON with a "weeks" array; optional "blockNotes"). Weeks are imported UNPUBLISHED for review. Exercise names matching your library are linked automatically — library category applies, empty sets fill from library defaults, and library descriptions merge with your notes (library text first, your note after).
              </div>
              <textarea value={pasteText} onChange={e => { setPasteText(e.target.value); setPasteError(""); }} rows={12} placeholder='{"weeks":[{"label":"Week 1","days":[{"label":"Day 1","exercises":[{"text":"Fingerboard Warmup","category":"Fingerboard / Hangboard","sets":"","notes":""}]}]}]}'
                style={{ width: "100%", boxSizing: "border-box", background: C.gray2, border: `1px solid ${pasteError ? "#e74c3c" : C.border}`, borderRadius: 6, color: C.white, fontSize: 11, fontFamily: "monospace", padding: "8px 10px", outline: "none", resize: "vertical", marginBottom: 8, flex: 1 }} />
              {pasteError && <div style={{ ...mono, fontSize: 10, color: "#e74c3c", marginBottom: 8 }}>{pasteError}</div>}
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button onClick={() => setShowPasteDraft(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", borderRadius: 6, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>Cancel</button>
                {["append", "replace"].map(mode => (
                  <button key={mode} onClick={() => {
                    let parsed;
                    try { parsed = JSON.parse(pasteText); } catch (e) { setPasteError("Not valid JSON: " + e.message); return; }
                    if (!parsed || !Array.isArray(parsed.weeks) || parsed.weeks.length === 0) { setPasteError('Draft must contain a non-empty "weeks" array.'); return; }
                    const cleanWeeks = parsed.weeks.map((w, wi) => ({
                      label: (w && w.label) || `Week ${wi + 1}`,
                      days: (Array.isArray(w?.days) ? w.days : []).map((d, di) => ({
                        label: (d && d.label) || `Day ${di + 1}`,
                        exercises: (Array.isArray(d?.exercises) ? d.exercises : []).filter(x => x && (x.text || "").trim()).map(x => {
                          // Library match by name: adopt canonical name + the
                          // library's category, and fill BLANK sets from
                          // defaults. Pasted sets win over defaults.
                          // v27: notes MERGE instead of either/or — library
                          // description first, pasted cue appended on a new
                          // line. Skips the merge if the pasted note already
                          // contains the library text (no duplication).
                          const lib = LIB_DEFAULTS[String(x.text).trim().toLowerCase()];
                          const libNotes = (lib?.notes || "").trim();
                          const cue = (x.notes || "").trim();
                          const mergedNotes = (libNotes && cue && !cue.includes(libNotes))
                            ? libNotes + "\n" + cue
                            : (cue || libNotes);
                          return {
                            id: x.id || uid(),
                            text: lib?.name || String(x.text).trim(),
                            category: lib?.category || x.category || "Other",
                            sets: x.sets || lib?.sets || "",
                            notes: mergedNotes,
                          };
                        }),
                      })),
                    }));
                    if (mode === "replace" && !window.confirm(`Replace the ENTIRE current plan with this ${cleanWeeks.length}-week draft? Existing weeks and published state are discarded.`)) return;
                    const base = mode === "replace"
                      ? { ...plan, weeks: cleanWeeks, published: [] }
                      : { ...plan, weeks: [...(plan?.weeks || []), ...cleanWeeks] };
                    if (parsed.blockNotes && (mode === "replace" || !(plan?.blockNotes || "").trim())) base.blockNotes = parsed.blockNotes;
                    onPlanChange(base);
                    setShowPasteDraft(false);
                  }} style={{ ...mono, fontSize: 11, padding: "8px 16px", borderRadius: 6, border: mode === "append" ? `1px solid ${C.orange}` : "none", background: mode === "append" ? "none" : C.orange, color: mode === "append" ? C.orange : "#fff", cursor: "pointer" }}>
                    {mode === "append" ? "Append Weeks" : "Replace Plan"}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        {/* Block image */}
        <div style={{ marginTop: 14 }}>
          <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 6 }}>Block Image</div>
          {plan?.blockImageUrl ? (
            <div>
              <div style={{ position: "relative", borderRadius: 8, overflow: "hidden", marginBottom: 8 }}>
                <img src={plan.blockImageUrl} alt="block" style={{ width: "100%", maxHeight: 180, objectFit: "cover", objectPosition: `center ${plan.blockImageFocus || "center"}`, display: "block", borderRadius: 8 }} />
                <button onClick={async () => { await dbDeleteBlockImage(plan.blockImageUrl); onPlanChange({ ...plan, blockImageUrl: null, blockImageFocus: null }); }}
                  style={{ position: "absolute", top: 8, right: 8, background: "rgba(0,0,0,0.6)", border: "none", color: "#fff", borderRadius: 4, cursor: "pointer", padding: "4px 8px", ...mono, fontSize: 10 }}>✕ Remove</button>
              </div>
              <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                <span style={{ ...mono, fontSize: 10, color: C.muted, marginRight: 4 }}>FOCUS</span>
                {["top", "center", "bottom"].map(pos => (
                  <button key={pos} onClick={() => onPlanChange({ ...plan, blockImageFocus: pos })}
                    style={{ ...mono, fontSize: 10, padding: "4px 10px", borderRadius: 4, border: `1px solid ${(plan.blockImageFocus || "center") === pos ? C.orange : C.border}`, background: (plan.blockImageFocus || "center") === pos ? "rgba(61,158,122,0.1)" : "none", color: (plan.blockImageFocus || "center") === pos ? C.orange : C.muted, cursor: "pointer" }}>{pos}</button>
                ))}
              </div>
            </div>
          ) : (
            <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", border: `1px dashed ${C.border}`, borderRadius: 8, cursor: "pointer", color: C.muted, ...mono, fontSize: 11 }}>
              {uploadingImage ? "Uploading..." : "↑ Upload image"}
              <input type="file" accept="image/*" style={{ display: "none" }} onChange={async (e) => {
                const file = e.target.files[0]; if (!file) return;
                setUploadingImage(true);
                try { const url = await dbUploadBlockImage(athlete.id, file); onPlanChange({ ...plan, blockImageUrl: url, blockImageFocus: "center" }); }
                catch(err) { alert("Upload failed: " + err.message); }
                setUploadingImage(false);
              }} />
            </label>
          )}
        </div>
      </div>

      {/* Update */}
      <div style={{ marginBottom: 20, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 8, padding: "14px 16px" }}>
        <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted, marginBottom: 8 }}>Athlete Update</div>
        <RichTextEditor value={plan?.blockUpdate || ""} onChange={v => onPlanChange({ ...plan, blockUpdate: v, blockUpdateAt: new Date().toISOString() })}
          placeholder="Write a quick update for your athlete — schedule changes, block adjustments, etc."
          rows={3} />
        <ReadReceipt status={readStatus(plan, athleteProgress).update} name={athlete?.name?.split(" ")[0] || "athlete"} />
      </div>

      {/* Week tabs */}
      <div style={{ display: "flex", gap: 6, marginBottom: 16, overflowX: "auto", paddingBottom: 4 }}>
        {weeks.map((wk, i) => {
          const isPub = published.includes(i);
          const isCurrent = currentWeekIdx === i;
          const isActive = activeWeek === i;
          return (
            <div key={i} style={{ flexShrink: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
              {editingWeekLabel === i ? (
                <input autoFocus value={draftWeekLabel} onChange={e => setDraftWeekLabel(e.target.value)}
                  onBlur={() => { if(draftWeekLabel.trim()) renameWeek(i, draftWeekLabel.trim()); setEditingWeekLabel(null); }}
                  onKeyDown={e => { if(e.key==="Enter"){if(draftWeekLabel.trim())renameWeek(i,draftWeekLabel.trim());setEditingWeekLabel(null);}if(e.key==="Escape")setEditingWeekLabel(null); }}
                  style={{ ...bebas, fontSize: 14, padding: "10px 10px 6px", borderRadius: 8, border: `1px solid ${C.orange}`, background: "rgba(61,158,122,0.1)", color: C.orange, outline: "none", textAlign: "center", width: 90 }} />
              ) : (
                <button onClick={() => setActiveWeek(i)} style={{ minWidth: 84, padding: "10px 10px 6px", borderRadius: 8, border: `2px solid ${isActive ? C.orange : isCurrent ? C.purple : C.border}`, background: isActive ? "rgba(61,158,122,0.1)" : C.gray, color: isActive ? C.orange : C.white, cursor: "pointer", textAlign: "center", position: "relative" }}>
                  {isCurrent && <div style={{ position: "absolute", top: -6, right: -4, background: C.purple, color: "#fff", ...mono, fontSize: 8, padding: "1px 5px", borderRadius: 3 }}>NOW</div>}
                  <div style={{ ...bebas, fontSize: 14 }}>{wk.label}</div>
                  <div style={{ ...mono, fontSize: 10, color: isPub ? "#2aaa5e" : C.muted, marginTop: 2 }}>{isPub ? "● live" : "○ draft"}</div>
                </button>
              )}
              {isActive && editingWeekLabel !== i && (
                <div style={{ display: "flex", gap: 3, flexWrap: "wrap", justifyContent: "center" }}>
                  <button onClick={() => {
                    // v39: pin opens a prompt to choose the changeover day.
                    const ov = plan?.currentWeekOverride;
                    setPinPrompt({ weekIdx: i, day: (ov && typeof ov === "object" && typeof ov.changeoverDay === "number") ? ov.changeoverDay : 1 });
                  }} title={currentWeekIdx === i ? (plan?.currentWeekOverride != null ? "Pinned as this week — tap to change rollover day or unpin" : "This week (from start date) — tap to pin") : "Set as this week"}
                    style={{ ...mono, fontSize: 10, padding: "2px 5px", background: currentWeekIdx === i ? "rgba(91,127,166,0.15)" : "none", border: `1px solid ${currentWeekIdx === i ? C.purple : C.border}`, borderRadius: 3, color: currentWeekIdx === i ? C.purple : C.muted, cursor: "pointer" }}>📍</button>
                  <button onClick={() => moveWeek(i, -1)} disabled={i===0} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: i===0?"#ccc":C.muted, cursor: i===0?"default":"pointer" }}>←</button>
                  <button onClick={() => moveWeek(i, 1)} disabled={i===weeks.length-1} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: i===weeks.length-1?"#ccc":C.muted, cursor: i===weeks.length-1?"default":"pointer" }}>→</button>
                  <button onClick={() => { setDraftWeekLabel(wk.label); setEditingWeekLabel(i); }} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: C.muted, cursor: "pointer" }}>✎</button>
                  <button onClick={() => { setSavingTemplate({ type: "week", data: wk }); setTemplateName(wk.label); }} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: C.orange, cursor: "pointer" }} title="Save as template">★</button>
                  {weeks.length > 1 && <button onClick={() => removeWeek(i)} style={{ ...mono, fontSize: 10, padding: "2px 5px", background: "none", border: `1px solid ${C.border}`, borderRadius: 3, color: "#a05555", cursor: "pointer" }}>✕</button>}
                </div>
              )}
            </div>
          );
        })}
        <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", gap: 4, justifyContent: "flex-start", paddingTop: 0 }}>
          <button onClick={addWeek} style={{ padding: "10px 12px", borderRadius: 8, border: `1px dashed ${C.border}`, background: "none", color: C.muted, cursor: "pointer", ...mono, fontSize: 11, whiteSpace: "nowrap" }}>+ Week</button>
          {weeks.length > 0 && <button onClick={copyWeekForward} style={{ padding: "6px 10px", borderRadius: 8, border: `1px dashed ${C.purple}`, background: "rgba(91,127,166,0.06)", color: C.purple, cursor: "pointer", ...mono, fontSize: 10, whiteSpace: "nowrap" }}>⎘ Copy week</button>}
          {localTemplates.filter(t => t.type === "week").length > 0 && <button onClick={() => setShowWeekTemplates(true)} style={{ padding: "6px 10px", borderRadius: 8, border: `1px dashed ${C.orange}`, background: "rgba(61,158,122,0.06)", color: C.orange, cursor: "pointer", ...mono, fontSize: 10, whiteSpace: "nowrap" }}>★ From template</button>}
        </div>
      </div>

      {/* Volume input for active week */}
      {week && (
        <div style={{ marginBottom: 16, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 16px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>Volume — {week.label}</div>
              <div style={{ display: "flex", gap: 4 }}>
                {[1,2,3,4,5].map(v => (
                  <button key={v} onClick={() => setWeekVolume(activeWeek, week.volume === v ? null : v)}
                    style={{ width: 32, height: 32, borderRadius: 6, border: `1px solid ${week.volume >= v ? C.orange : C.border}`, background: week.volume >= v ? C.orange : "transparent", color: week.volume >= v ? "#fff" : C.muted, cursor: "pointer", ...mono, fontSize: 12, fontWeight: 600, transition: "all 0.1s" }}>{v}</button>
                ))}
              </div>
              {week.volume && <span style={{ ...mono, fontSize: 10, color: C.muted }}>{["","Easy","Moderate","Hard","Very Hard","Peak"][week.volume]}</span>}
            </div>
            <button onClick={toggleVolumePublished}
              style={{ ...mono, fontSize: 10, padding: "5px 12px", borderRadius: 5, border: `1px solid ${plan.volumePublished ? C.orange : C.border}`, background: plan.volumePublished ? "rgba(61,158,122,0.08)" : "none", color: plan.volumePublished ? C.orange : C.muted, cursor: "pointer" }}>
              {plan.volumePublished ? "● Shared with athlete" : "○ Share graph with athlete"}
            </button>
          </div>
        </div>
      )}

      {/* Drag-and-drop board for the whole week */}
      {week && (
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
          <button onClick={() => setArranging(true)} title="Drag exercises between days"
            style={{ ...mono, fontSize: 11, padding: "7px 12px", borderRadius: 6, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>⇄ Arrange days</button>
        </div>
      )}
      {arranging && week && (
        <WeekArranger days={week.days} weekIdx={activeWeek} weekLabel={week.label} isLive={published.includes(activeWeek)}
          athleteName={athlete?.name} progress={athleteProgress} mobile={false}
          onSave={(days) => updateWeek(activeWeek, days)} onClose={() => setArranging(false)} />
      )}

      {/* Day editor for active week */}
      {week && (
        <DayEditor
          days={week.days}
          onDaysChange={(days) => updateWeek(activeWeek, days)}
          sharedDay={sharedDay} setSharedDay={setSharedDay}
          clipboard={clipboard}
          onCopy={setClipboard}
          dayClipboard={dayClipboard}
          onCopyDay={setDayClipboard}
          templates={templates}
          onSaveTemplate={(type, data, defaultName) => { setSavingTemplate({ type, data }); setTemplateName(defaultName || ""); }}
          onInsertDayTemplate={() => setShowDayTemplates(true)}
        />
      )}

      {/* v39: pin prompt — choose changeover day */}
      {pinPrompt && (() => {
        const ov = plan?.currentWeekOverride;
        const pinnedHere = ov != null && currentWeekIdx === pinPrompt.weekIdx;
        const wkLabel = weeks[pinPrompt.weekIdx]?.label || `Week ${pinPrompt.weekIdx + 1}`;
        const nextLabel = weeks[pinPrompt.weekIdx + 1]?.label;
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const firstRoll = firstChangeoverAfter(today, pinPrompt.day);
        const fmt = d => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
        const save = () => {
          onPlanChange({ ...plan, currentWeekOverride: { weekIdx: pinPrompt.weekIdx, setOnDate: localDateStr(), changeoverDay: pinPrompt.day } });
          setActiveWeek(pinPrompt.weekIdx);
          setPinPrompt(null);
        };
        return (
          <div onClick={() => setPinPrompt(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
            <div onClick={e => e.stopPropagation()} style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, width: 400, maxWidth: "100%", padding: 24, boxSizing: "border-box" }}>
              <div style={{ ...bebas, fontSize: 20, marginBottom: 4 }}>📍 Pin {wkLabel} as this week</div>
              <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 14 }}>Pick the day {athlete.name}'s week rolls over. The plan advances one week every time that day comes around.</p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4, marginBottom: 14 }}>
                {[1, 2, 3, 4, 5, 6, 0].map(d => {
                  const on = pinPrompt.day === d;
                  return (
                    <button key={d} onClick={() => setPinPrompt(p => ({ ...p, day: d }))}
                      style={{ ...mono, fontSize: 11, padding: "9px 0", borderRadius: 6, border: `1px solid ${on ? C.purple : C.border}`, background: on ? "rgba(91,127,166,0.15)" : C.gray2, color: on ? C.purple : C.white, cursor: "pointer" }}>{DAY_NAMES[d].slice(0, 3)}</button>
                  );
                })}
              </div>
              <div style={{ ...mono, fontSize: 11, color: C.white, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", marginBottom: 16, lineHeight: 1.6 }}>
                {wkLabel} starts now.<br />
                {nextLabel ? <>{nextLabel} starts {fmt(firstRoll)}, then every {DAY_NAMES[pinPrompt.day]}.</> : <>This is the last week. It stays current until you add more.</>}
              </div>
              <div style={{ display: "flex", gap: 8, justifyContent: "space-between", alignItems: "center" }}>
                {pinnedHere
                  ? <button onClick={() => { onPlanChange({ ...plan, currentWeekOverride: null }); setPinPrompt(null); }} style={{ ...mono, fontSize: 11, padding: "8px 12px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: "#a05555", cursor: "pointer" }}>Unpin</button>
                  : <span />}
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={() => setPinPrompt(null)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
                  <button onClick={save} style={{ ...mono, fontSize: 11, padding: "8px 16px", background: C.purple, border: "none", borderRadius: 5, color: "#fff", cursor: "pointer" }}>Pin</button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Save template name prompt */}
      {savingTemplate && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, width: savingTemplate.type === "block" ? 420 : 380, maxWidth: "100%", padding: 24, maxHeight: "calc(100vh - 40px)", display: "flex", flexDirection: "column", boxSizing: "border-box" }}>
            <div style={{ ...bebas, fontSize: 20, marginBottom: 4, flexShrink: 0 }}>Save as Template</div>
            <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 16, flexShrink: 0 }}>{savingTemplate.type === "block" ? "Pick the weeks to include, then name it. All weeks = the whole block." : `Give this ${savingTemplate.type} a name so you can reuse it later.`}</p>
            {/* v35: multi-week picker for block templates */}
            {savingTemplate.type === "block" && (() => {
              const allWks = savingTemplate.data?.weeks || [];
              const allOn = templateWeekPick.length === allWks.length;
              return (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8, flexShrink: 0 }}>
                    <span style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>{templateWeekPick.length} of {allWks.length} weeks</span>
                    <button onClick={() => setTemplateWeekPick(allOn ? [] : allWks.map((_, i) => i))}
                      style={{ ...mono, fontSize: 10, padding: "3px 8px", background: "none", border: `1px solid ${C.border}`, borderRadius: 4, color: C.orange, cursor: "pointer" }}>{allOn ? "Select none" : "Select all"}</button>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 5, overflowY: "auto", flex: 1, minHeight: 0, marginBottom: 14, paddingRight: 4 }}>
                    {allWks.map((wk, i) => {
                      const on = templateWeekPick.includes(i);
                      return (
                        <button key={i} onClick={() => setTemplateWeekPick(prev => on ? prev.filter(x => x !== i) : [...prev, i].sort((a, b) => a - b))}
                          style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", borderRadius: 6, border: `1px solid ${on ? C.orange : C.border}`, background: on ? "rgba(61,158,122,0.07)" : C.gray2, cursor: "pointer", textAlign: "left" }}>
                          <div style={{ width: 16, height: 16, borderRadius: 4, border: `2px solid ${on ? C.orange : C.gray3}`, background: on ? C.orange : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                            {on && <span style={{ color: "#fff", fontSize: 10, fontWeight: 700 }}>✓</span>}
                          </div>
                          <span style={{ flex: 1, fontSize: 13, color: C.white }}>{wk.label}</span>
                          <span style={{ ...mono, fontSize: 10, color: C.muted }}>{(wk.days || []).length} days</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              );
            })()}
            <input autoFocus value={templateName} onChange={e => setTemplateName(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") commitSaveTemplate(); }}
              placeholder={savingTemplate.type === "block" ? "e.g. 8-Week Power Block, Comp Prep..." : savingTemplate.type === "week" ? "e.g. Power Week, Deload..." : "e.g. Strength Day, Fitness Day..."}
              style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 14, outline: "none", marginBottom: 16, flexShrink: 0, boxSizing: "border-box" }} />
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexShrink: 0 }}>
              <button onClick={() => setSavingTemplate(null)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
              <button onClick={commitSaveTemplate}
                disabled={!canSaveTemplate}
                style={{ ...mono, fontSize: 11, padding: "8px 16px", background: canSaveTemplate ? C.orange : C.gray3, border: "none", borderRadius: 5, color: canSaveTemplate ? "#fff" : C.muted, cursor: canSaveTemplate ? "pointer" : "default" }}>{savingTemplate.type === "block" ? `Save ${templateWeekPick.length} week${templateWeekPick.length === 1 ? "" : "s"}` : "Save Template"}</button>
            </div>
          </div>
        </div>
      )}

      {/* Week template picker */}
      {showBlockTemplates && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, width: 460, maxWidth: "100%", maxHeight: "80vh", overflow: "auto", padding: 24 }}>
            <div style={{ ...bebas, fontSize: 20, marginBottom: 4 }}>Load Block Template</div>
            <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 16 }}><b>Replace plan</b> swaps out all weeks and block notes. <b>Add to end</b> keeps current weeks and appends the template's weeks after them (unpublished). Block dates, image, and published weeks are never touched.</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {localTemplates.filter(t => t.type === "block").map(t => {
                const ws = t.data?.weeks || [];
                const totalDays = ws.reduce((n, w) => n + (w.days?.length || 0), 0);
                const totalExs = ws.reduce((n, w) => n + (w.days?.reduce((m, d) => m + (d.exercises?.length || 0), 0) || 0), 0);
                return (
                  <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 10, background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 14px" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, color: C.white, marginBottom: 3 }}>{t.name}</div>
                      <div style={{ ...mono, fontSize: 10, color: C.muted }}>{ws.length} weeks · {totalDays} days · {totalExs} exercises</div>
                    </div>
                    <button onClick={() => {
                    // v35: append — existing weeks, published indices, and pin all stay valid
                    const appended = ws.map(w => ({
                      label: w.label,
                      days: (w.days || []).map(d => ({
                        label: d.label,
                        exercises: (d.exercises || []).map(e => ({ ...e, id: uid() })),
                      })),
                    }));
                    const startIdx = (plan?.weeks || []).length;
                    onPlanChange({
                      ...plan,
                      weeks: [...(plan?.weeks || []), ...appended],
                      // only fill block notes if the plan has none
                      blockNotes: (plan?.blockNotes || "").trim() ? plan.blockNotes : (t.data?.blockNotes || ""),
                    });
                    setActiveWeek(startIdx);
                    setShowBlockTemplates(false);
                  }} style={{ ...mono, fontSize: 10, padding: "6px 10px", background: "none", border: `1px solid ${C.orange}`, borderRadius: 5, color: C.orange, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 }}>Add to end</button>
                  <button onClick={() => {
                    const hasContent = (plan?.weeks || []).some(w => (w.days || []).some(d => (d.exercises || []).length > 0));
                    if (hasContent && !window.confirm(`Replace the current plan's weeks with "${t.name}"? Block dates, image, and published weeks will be preserved.`)) return;
                    // Clone with fresh exercise IDs so no two athletes share IDs
                    const newWeeks = ws.map(w => ({
                      label: w.label,
                      days: (w.days || []).map(d => ({
                        label: d.label,
                        exercises: (d.exercises || []).map(e => ({ ...e, id: uid() })),
                      })),
                    }));
                    onPlanChange({
                      ...plan,
                      weeks: newWeeks,
                      blockNotes: t.data?.blockNotes || plan?.blockNotes || "",
                      // Athlete-specific fields are NOT touched:
                      //   blockStart, blockEnd, blockImageUrl, blockImageFocus,
                      //   published, currentWeekOverride
                    });
                    setActiveWeek(0);
                    setShowBlockTemplates(false);
                  }} style={{ ...mono, fontSize: 10, padding: "6px 10px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 }}>Replace plan</button>
                  </div>
                );
              })}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
              <button onClick={() => setShowBlockTemplates(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {showWeekTemplates && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, width: 460, maxWidth: "100%", maxHeight: "80vh", overflow: "auto", padding: 24 }}>
            <div style={{ ...bebas, fontSize: 20, marginBottom: 4 }}>Insert Week Template</div>
            <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 16 }}>Select a template to add as a new week.</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {localTemplates.filter(t => t.type === "week").map(t => (
                <button key={t.id} onClick={() => {
                  const newWeek = { label: t.name, days: t.data.days.map(d => ({ ...d, exercises: d.exercises.map(e => ({ ...e, id: uid() })) })) };
                  const w = [...weeks, newWeek];
                  onPlanChange({ ...plan, weeks: w });
                  setActiveWeek(w.length - 1);
                  setShowWeekTemplates(false);
                }} style={{ textAlign: "left", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 14px", cursor: "pointer" }}>
                  <div style={{ fontSize: 13, fontWeight: 500, color: C.white, marginBottom: 3 }}>{t.name}</div>
                  <div style={{ ...mono, fontSize: 10, color: C.muted }}>{t.data.days?.length || 0} days · {t.data.days?.reduce((n, d) => n + (d.exercises?.length || 0), 0)} exercises</div>
                </button>
              ))}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
              <button onClick={() => setShowWeekTemplates(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Day template picker */}
      {showDayTemplates && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, width: 460, maxWidth: "100%", maxHeight: "80vh", overflow: "auto", padding: 24 }}>
            <div style={{ ...bebas, fontSize: 20, marginBottom: 4 }}>Insert Day Template</div>
            <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 16 }}>Select a template to add as a new day in this week.</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {localTemplates.filter(t => t.type === "day").map(t => (
                <button key={t.id} onClick={() => {
                  const newDay = { label: t.name, exercises: t.data.exercises.map(e => ({ ...e, id: uid() })) };
                  const w = weeks.map((wk, i) => i === activeWeek ? { ...wk, days: [...wk.days, newDay] } : wk);
                  onPlanChange({ ...plan, weeks: w });
                  setShowDayTemplates(false);
                }} style={{ textAlign: "left", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 14px", cursor: "pointer" }}>
                  <div style={{ fontSize: 13, fontWeight: 500, color: C.white, marginBottom: 3 }}>{t.name}</div>
                  <div style={{ ...mono, fontSize: 10, color: C.muted }}>{t.data.exercises?.length || 0} exercises</div>
                </button>
              ))}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
              <button onClick={() => setShowDayTemplates(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Publish modal */}
      {showPublishModal && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 500, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          {/* v34: capped height — header + buttons pinned, week list scrolls.
              Previously the card grew past the viewport with many weeks and
              Cancel/Publish were unreachable. */}
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 12, width: "100%", maxWidth: 420, padding: 28, maxHeight: "calc(100vh - 40px)", display: "flex", flexDirection: "column", boxSizing: "border-box" }}>
            <div style={{ ...bebas, fontSize: 24, marginBottom: 4, flexShrink: 0 }}>Publish to Athlete</div>
            <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 20, flexShrink: 0 }}>Select which weeks {athlete.name} can see. Unpublished weeks stay hidden.</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16, overflowY: "auto", flex: 1, minHeight: 0, paddingRight: 4 }}>
              {weeks.map((wk, i) => {
                const isOn = publishDraft.includes(i);
                const isCurrent = currentWeekIdx === i;
                return (
                  <button key={i} onClick={() => togglePublishWeek(i)} style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderRadius: 8, border: `1px solid ${isOn ? C.orange : C.border}`, background: isOn ? "rgba(61,158,122,0.07)" : C.gray2, cursor: "pointer", textAlign: "left" }}>
                    <div style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${isOn ? C.orange : C.gray3}`, background: isOn ? C.orange : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      {isOn && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>✓</span>}
                    </div>
                    <div style={{ flex: 1 }}>
                      <span style={{ fontSize: 13, fontWeight: 500, color: C.white }}>{wk.label}</span>
                      {isCurrent && <span style={{ ...mono, fontSize: 10, color: C.purple, marginLeft: 8 }}>current</span>}
                    </div>
                    <span style={{ ...mono, fontSize: 10, color: C.muted }}>{wk.days.length} days</span>
                  </button>
                );
              })}
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexShrink: 0, paddingTop: 12, borderTop: `1px solid ${C.border}` }}>
              <button onClick={() => setShowPublishModal(false)} style={{ ...mono, fontSize: 11, padding: "9px 16px", background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: C.muted, cursor: "pointer" }}>Cancel</button>
              <button onClick={confirmPublish} style={{ ...mono, fontSize: 11, padding: "9px 20px", background: C.orange, border: "none", borderRadius: 6, color: "#fff", cursor: "pointer" }}>Publish ({publishDraft.length} weeks)</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── TIMER MODAL ───────────────────────────────────────────────────────────────
function TimerModal({ onClose }) {
  const [workSecs, setWorkSecs] = useState(30);
  const [restSecs, setRestSecs] = useState(180);
  const [soundOn, setSoundOn] = useState(true);

  // All mutable timer state lives in a single ref — no stale closure issues
  const S = React.useRef({
    phase: "idle", // idle | countdown | work | rest
    remaining: 0,
    round: 0,
    countdown: null,
    workSecs: 30,
    restSecs: 180,
    soundOn: true,
  });
  const intervalRef = React.useRef(null);

  // Keep ref in sync with React state for display values
  const [display, setDisplay] = React.useState({ phase: "idle", remaining: 0, round: 0, countdown: null });
  const sync = () => setDisplay({ phase: S.current.phase, remaining: S.current.remaining, round: S.current.round, countdown: S.current.countdown });

  React.useEffect(() => { S.current.workSecs = workSecs; }, [workSecs]);
  React.useEffect(() => { S.current.restSecs = restSecs; }, [restSecs]);
  React.useEffect(() => { S.current.soundOn = soundOn; }, [soundOn]);

  const clear = () => { if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; } };

  // ── sound — single shared AudioContext, resumed before each use ──
  const audioCtxRef = React.useRef(null);
  const getAudioCtx = () => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
    }
    return audioCtxRef.current;
  };

  const beep = (freq, dur = 0.3, vol = 0.4) => {
    if (!S.current.soundOn) return;
    try {
      const ctx = getAudioCtx();
      const play = () => {
        const osc = ctx.createOscillator(); const gain = ctx.createGain();
        osc.connect(gain); gain.connect(ctx.destination);
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(vol, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
        osc.start(); osc.stop(ctx.currentTime + dur);
      };
      if (ctx.state === 'suspended') { ctx.resume().then(play); } else { play(); }
    } catch(e) {}
  };

  const beepWorkEnd = () => {
    if (!S.current.soundOn) return;
    try {
      const ctx = getAudioCtx();
      const play = () => {
        [880, 660, 440].forEach((freq, i) => {
          const osc = ctx.createOscillator(); const gain = ctx.createGain();
          osc.connect(gain); gain.connect(ctx.destination);
          osc.frequency.value = freq;
          const t = ctx.currentTime + i * 0.18;
          gain.gain.setValueAtTime(0.4, t); gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
          osc.start(t); osc.stop(t + 0.25);
        });
      };
      if (ctx.state === 'suspended') { ctx.resume().then(play); } else { play(); }
    } catch(e) {}
  };

  const pip = () => beep(660, 0.12, 0.3);
  const go  = () => beep(1047, 0.5, 0.5);

  // ── single tick function — reads/writes S.current only ──
  const tick = () => {
    const s = S.current;

    if (s.phase === "countdown") {
      s.countdown--;
      if (s.countdown > 0) {
        pip();
      } else {
        // countdown hit 0 — GO sound fires AND work starts simultaneously
        go();
        clear();
        s.phase = "work";
        s.round = 1;
        s.remaining = s.workSecs;
        s.countdown = null;
        sync();
        intervalRef.current = setInterval(tick, 1000);
        return;
      }
      sync();
      return;
    }

    s.remaining--;

    // 3-2-1 pips at end of BOTH work and rest
    if (s.remaining <= 3 && s.remaining > 0) {
      pip();
      s.countdown = s.remaining;
    } else {
      s.countdown = null;
    }

    if (s.remaining <= 0) {
      clear();
      s.countdown = null;
      if (s.phase === "work") {
        // work done — rest begins
        beepWorkEnd();
        s.phase = "rest";
        s.remaining = s.restSecs;
      } else {
        // rest done — GO fires AND work starts simultaneously
        go();
        s.phase = "work";
        s.round++;
        s.remaining = s.workSecs;
      }
      intervalRef.current = setInterval(tick, 1000);
    }
    sync();
  };

  const startCountdown = () => {
    clear();
    S.current.phase = "countdown";
    S.current.countdown = 5;
    S.current.round = 0;
    S.current.remaining = 0;
    pip();
    sync();
    intervalRef.current = setInterval(tick, 1000);
  };

  const stop = () => {
    clear();
    S.current = { ...S.current, phase: "idle", remaining: 0, round: 0, countdown: null };
    sync();
  };

  React.useEffect(() => () => clear(), []);

  const { phase, remaining, round, countdown } = display;

  const fmt = s => `${String(Math.floor(s/60)).padStart(2,"0")}:${String(s%60).padStart(2,"0")}`;
  const isRunning = phase !== "idle";
  const isCountdown = phase === "countdown";
  const phaseBg = phase === "work" ? C.orange : phase === "rest" ? C.purple : isCountdown ? "#333" : C.gray2;
  const phaseColor = (isRunning || isCountdown) ? "#fff" : C.white;
  const total = phase === "work" ? S.current.workSecs : phase === "rest" ? S.current.restSecs : 1;
  const progress = phase === "work" || phase === "rest" ? ((total - remaining) / total) * 100 : 0;

  const adjBtn = (style) => ({ ...mono, fontSize: 12, width: 26, height: 26, borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", ...style });
  const timeDisplay = (label, val, setVal, active) => (
    <div style={{ flex: 1, textAlign: "center" }}>
      <div style={{ ...mono, fontSize: 10, color: active ? "#fff" : C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 6, opacity: active ? 0.8 : 1 }}>{label}</div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
        {!isRunning && !isCountdown && <button style={adjBtn({})} onClick={() => setVal(v => Math.max(5, v - (v > 60 ? 30 : 5)))}>−</button>}
        <div style={{ ...bebas, fontSize: (isRunning || isCountdown) && active ? 40 : 22, color: (isRunning || isCountdown) && active ? "#fff" : (isRunning || isCountdown) ? "rgba(255,255,255,0.4)" : C.white, minWidth: 80, textAlign: "center", lineHeight: 1 }}>
          {(isRunning || isCountdown) && active ? fmt(remaining) : fmt(val)}
        </div>
        {!isRunning && !isCountdown && <button style={adjBtn({})} onClick={() => setVal(v => v + (v >= 60 ? 30 : 5))}>+</button>}
      </div>
    </div>
  );

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 600, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ width: "100%", maxWidth: 480, borderRadius: "16px 16px 0 0", overflow: "hidden", boxShadow: "0 -4px 40px rgba(0,0,0,0.2)" }}>
        {/* Progress bar */}
        <div style={{ height: 4, background: C.gray3 }}>
          <div style={{ height: "100%", width: progress + "%", background: phase === "work" ? C.orange : C.purple, transition: "width 1s linear" }} />
        </div>
        <div style={{ background: phaseBg, padding: "14px 18px calc(20px + env(safe-area-inset-bottom, 12px))", transition: "background 0.4s" }}>
          {/* Header row */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
            <div style={{ flex: 1 }}>
              <div style={{ ...bebas, fontSize: 15, letterSpacing: 1, color: phaseColor, opacity: 0.8 }}>
                {isCountdown ? "GET READY" : phase === "idle" ? "INTERVAL TIMER" : phase === "work" ? "WORK" : "REST"}
              </div>
              {/* Big countdown overlay: 5-4-3-2-1 / Round N */}
              {isCountdown && countdown !== null && (
                <div style={{ ...bebas, fontSize: 80, lineHeight: 1, color: "#fff", letterSpacing: 2 }}>
                  {countdown === 0 ? "GO!" : countdown}
                </div>
              )}
              {!isCountdown && round > 0 && countdown !== null && (
                <div style={{ ...bebas, fontSize: 80, lineHeight: 1, color: "#fff", letterSpacing: 2 }}>
                  {countdown === 0 ? "GO!" : countdown}
                </div>
              )}
              {!isCountdown && round > 0 && countdown === null && (
                <div style={{ ...bebas, fontSize: 52, lineHeight: 1, color: phaseColor, letterSpacing: 1 }}>
                  Round {round}
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {/* Sound toggle */}
              <button onClick={() => setSoundOn(s => !s)}
                style={{ background: "none", border: "none", color: soundOn ? phaseColor : "rgba(255,255,255,0.3)", cursor: "pointer", fontSize: 18, padding: "2px 4px" }}
                title={soundOn ? "Mute" : "Unmute"}>
                {soundOn ? "🔊" : "🔇"}
              </button>
              <button onClick={() => { stop(); onClose(); }} style={{ background: "none", border: "none", color: isRunning ? "rgba(255,255,255,0.6)" : C.muted, cursor: "pointer", fontSize: 20, paddingTop: 2 }}>✕</button>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 16 }}>
            {timeDisplay("Work", workSecs, setWorkSecs, phase === "work")}
            <div style={{ color: isRunning ? "rgba(255,255,255,0.3)" : C.gray3, fontSize: 20 }}>|</div>
            {timeDisplay("Rest", restSecs, setRestSecs, phase === "rest")}
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            {!isRunning && !isCountdown
              ? <button onClick={startCountdown} style={{ flex: 1, padding: "11px", borderRadius: 8, border: "none", background: C.orange, color: "#fff", cursor: "pointer", ...bebas, fontSize: 17, letterSpacing: 1 }}>START</button>
              : <>
                  <button onClick={stop} style={{ flex: 1, padding: "11px", borderRadius: 8, border: `1px solid rgba(255,255,255,0.3)`, background: "rgba(255,255,255,0.1)", color: "#fff", cursor: "pointer", ...mono, fontSize: 11 }}>Stop</button>
                  {!isCountdown && <button onClick={() => { clear(); S.current.remaining = phase === "work" ? S.current.workSecs : S.current.restSecs; S.current.countdown = null; intervalRef.current = setInterval(tick, 1000); sync(); }} style={{ flex: 1, padding: "11px", borderRadius: 8, border: "none", background: "rgba(255,255,255,0.2)", color: "#fff", cursor: "pointer", ...mono, fontSize: 11 }}>Reset</button>}
                </>
            }
          </div>
        </div>
      </div>
    </div>
  );
}

// ── ATHLETE VIEW ──────────────────────────────────────────────────────────────

// ─── Fatigue Log ─────────────────────────────────────────────────────────────
function FatigueLog({ athlete, isCoach = false, forcedView = null, autoOpenLog = null, onSaved = null }) {
  const today = localDateStr();
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [showLoadHelp, setShowLoadHelp] = useState(false);
  const [activeView, setActiveView] = useState('log');
  const effectiveView = forcedView || activeView;
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ date: today, summary: "", sleep: "", load: "", strong: "", strong_na: null, tweaks: "" });
  const [editingId, setEditingId] = useState(null);

  // Derive the form's strong-related fields from a loaded log row.
  // strong_na = true means "user picked N/A explicitly". For legacy rows that
  // predate the strong_na column, a null strong is treated as N/A (backfilled).
  const deriveStrong = (log) => {
    if (log.strong_na === true) return { strong: "", strong_na: true };
    if (log.strong != null) return { strong: log.strong, strong_na: false };
    // Legacy fallback: null strong with no explicit strong_na
    return { strong: "", strong_na: log.strong_na ?? null };
  };


  const todayLog = logs.find(l => l.date === today);

  // Auto-open form pre-filled if there's a partial log (sleep only)
  useEffect(() => {
    if (autoOpenLog && !showForm) {
      // Always fetch the latest row from DB to avoid race conditions
      // where partialDayLog was set before the DB write completed.
      const todayStr = localDateStr();
      sb.from("fatigue_logs").select("*").eq("athlete_id", athlete.id).eq("date", autoOpenLog.date || todayStr)
        .order("created_at", { ascending: false }).limit(1)
        .then(({ data: rows }) => {
          const freshRow = rows?.[0];
          const logToUse = freshRow || autoOpenLog;
          setForm({ date: logToUse.date || todayStr, summary: logToUse.summary || "", sleep: logToUse.sleep ?? "", load: logToUse.load ?? null, ...deriveStrong(logToUse), tweaks: logToUse.tweaks || "" });
          setEditingId(freshRow?.id || autoOpenLog.id || null);
          setShowForm(true);
        });
    }
  }, [autoOpenLog]);

  useEffect(() => {
    if (!athlete?.id) return;
    setLoading(true);
    sb.from("fatigue_logs").select("*").eq("athlete_id", athlete.id)
      .order("date", { ascending: false }).limit(90)
      .then(({ data }) => { setLogs(data || []); setLoading(false); });
  }, [athlete?.id]);

  const openForm = (log = null) => {
    if (log) {
      setForm({ date: log.date, summary: log.summary || "", sleep: log.sleep ?? "", load: log.load ?? "", ...deriveStrong(log), tweaks: log.tweaks || "" });
      setEditingId(log.id);
    } else {
      setForm({ date: today, summary: "", sleep: "", load: null, strong: "", strong_na: null, tweaks: "" });
      setEditingId(null);
    }
    setShowForm(true);
  };

  const savePartial = async () => {
    // Save whatever has been filled in so far, even if incomplete
    const sleepVal = parseFloat(form.sleep);
    if (isNaN(sleepVal) || sleepVal <= 0) { setShowForm(false); return; } // nothing useful to save
    try {
      const payload = {
        athlete_id: athlete.id,
        date: form.date,
        sleep: sleepVal,
        load: form.load != null && form.load !== '' ? parseInt(form.load) : null,
        strong: (form.strong !== '' && form.strong != null) ? parseInt(form.strong) : null,
        strong_na: form.strong_na === true,
        summary: form.summary,
        tweaks: form.tweaks,
      };
      if (editingId) {
        await sb.from("fatigue_logs").update(payload).eq("id", editingId);
      } else {
        await sb.from("fatigue_logs").upsert(payload, { onConflict: "athlete_id,date" });
      }
      if (onSaved) {
        const { data: rows } = await sb.from("fatigue_logs").select("*").eq("athlete_id", athlete.id).eq("date", form.date).order("created_at", { ascending: false }).limit(1);
        if (rows?.[0]) onSaved(rows[0]);
      }
    } catch(e) { console.warn("Partial save failed:", e); }
    setShowForm(false);
  };

  const save = async () => {
    console.log('[save] form=', JSON.stringify(form));
    const sleepVal = parseFloat(form.sleep);
    const loadVal = form.load;
    if (isNaN(sleepVal) || sleepVal <= 0) { alert("Please enter a sleep value."); return; }
    if (loadVal === "" || loadVal === null || loadVal === undefined) { alert("Please select a load value."); return; }
    // Require an explicit pick for Strong — either a 0/1/2 value or N/A.
    const hasNumericStrong = form.strong !== "" && form.strong !== null && form.strong !== undefined;
    if (!hasNumericStrong && form.strong_na !== true) { alert("Please pick a Strong value (0, 1, 2) or N/A."); return; }
    setSaving(true);
    try {
      const payload = { athlete_id: athlete.id, date: form.date, summary: form.summary, sleep: parseFloat(form.sleep), load: parseInt(form.load), strong: hasNumericStrong ? parseInt(form.strong) : null, strong_na: form.strong_na === true, tweaks: form.tweaks };
      const result = editingId
        ? await sb.from("fatigue_logs").update(payload).eq("id", editingId).select().single()
        : await sb.from("fatigue_logs").upsert(payload, { onConflict: "athlete_id,date" }).select().single();
      if (result.error) throw result.error;
      if (result.data) {
        const updatedLogs = [result.data, ...logs.filter(l => l.id !== result.data.id)].sort((a, b) => b.date.localeCompare(a.date));
        setLogs(updatedLogs);
        dbBackupFatigueLogs(athlete.id, updatedLogs, 'edit');
      }
      setShowForm(false);
      if (onSaved) onSaved(result.data);
    } catch(e) {
      alert("Save failed: " + e.message);
    } finally {
      setSaving(false);
    }
  };

  const withMetrics = logs.map((log, i) => {
    const slice = logs.slice(i, i + 7);
    const avgSleep = slice.reduce((s, l) => s + (l.sleep || 0), 0) / slice.length;
    const weekLoad = slice.reduce((s, l) => s + (l.load || 0), 0);
    return { ...log, avgSleep: Math.round(avgSleep * 10) / 10, weekLoad };
  });

  const loadColor = (v) => v <= 1 ? "#5b7fa6" : v === 2 ? C.orange : v === 3 ? "#e07a3a" : "#c0392b";
  const strongColor = (v) => v === 0 ? "#c0392b" : v === 1 ? C.orange : "#3d9e7a";
  const sleepColor = (v) => v >= 7.5 ? "#3d9e7a" : v >= 6 ? C.orange : "#c0392b";

  const getRecommendation = () => {
    if (withMetrics.length < 3) return null;
    const recent7 = withMetrics.slice(0, 7);
    const avgSleep = recent7.reduce((s, l) => s + (l.sleep || 0), 0) / recent7.length;
    const weekLoad = recent7.reduce((s, l) => s + (l.load || 0), 0);
    const last3 = withMetrics.slice(0, 3);
    // Strong window: last 3 calendar days. 2+ rating minimum.
    const strongLogs = last3.filter(l => l.strong != null);
    const hasEnoughStrong = strongLogs.length >= 2;
    const avgStrong = hasEnoughStrong ? strongLogs.reduce((s, l) => s + l.strong, 0) / strongLogs.length : null;
    const last3Loads = last3.map(l => l.load ?? 0);
    const last2Loads = withMetrics.slice(0, 2).map(l => l.load ?? 0);
    // Adjacent load=2+ days → Rest (hard override)
    const adjacentHardDays = last2Loads.length === 2 && last2Loads[0] >= 2 && last2Loads[1] >= 2;
    // fourStrongDays: 4 most-recent numeric strong ratings all = 2. Rest
    // days don't break the streak. Bounded to within recent7.
    const recentStrongTrainingRatings = recent7.filter(l => l.strong != null && (l.load ?? 0) > 0).slice(0, 5).map(l => l.strong);
    const fourStrongDays = recentStrongTrainingRatings.length === 5 && recentStrongTrainingRatings.every(s => s === 2);
    // Capacity includes volume tier multiplier (fix: previously this
    // version divided by avgSleep alone, ignoring the tier).
    const volumeCoeff = getVolumeMultiplier(athlete);
    const capacity = avgSleep * volumeCoeff;
    const overLoadCap = weekLoad > capacity;
    const lowSleep = avgSleep < 6.5;
    // strong=0 = weak, strong=1 = standard, strong=2 = notably good. So
    // "below normal" means avg < 1.0.
    const lowStrong = avgStrong !== null && avgStrong < 1.0;
    const redCount = [fourStrongDays, lowSleep, lowStrong].filter(Boolean).length;
    const yellowCount = 0;
    const lastNightSleep = withMetrics[0]?.sleep ?? null;
    const sleptUnder6 = lastNightSleep !== null && lastNightSleep < 6;

    let label, color, bg, reasons;
    if (sleptUnder6) {
      label = "Rest"; color = "#c0392b"; bg = "rgba(192,57,43,0.08)";
      reasons = ["Last night's sleep was under 6 hours — no training today."];
    } else if (adjacentHardDays) {
      label = "Rest"; color = "#c0392b"; bg = "rgba(192,57,43,0.08)";
      reasons = ["Two hard sessions back to back — full recovery needed."];
    } else if (overLoadCap) {
      label = "Rest"; color = "#c0392b"; bg = "rgba(192,57,43,0.08)";
      reasons = ["Weekly load (" + weekLoad + ") is at or above your tier allowance (" + capacity.toFixed(1) + "). Rest until it drops."];
    } else if (redCount >= 2) {
      label = "Rest"; color = "#c0392b"; bg = "rgba(192,57,43,0.08)";
      reasons = [
        fourStrongDays && "4 consecutive peak days — connective tissue needs rest",
        lowSleep && ("Sleep avg is low (" + avgSleep.toFixed(1) + "h)"),
        lowStrong && "Consistently feeling below normal",
      ].filter(Boolean);
    } else if (redCount === 1 || yellowCount >= 1) {
      label = "Train Light"; color = C.orange; bg = "rgba(224,122,58,0.08)";
      reasons = [
        lowSleep && ("Sleep avg below ideal (" + avgSleep.toFixed(1) + "h)"),
      ].filter(Boolean);
    } else {
      label = "Train"; color = "#3d9e7a"; bg = "rgba(61,158,122,0.08)";
      reasons = [
        "Sleep avg " + avgSleep.toFixed(1) + "h",
        "Weekly load " + weekLoad,
        avgStrong !== null ? ("Feeling " + (avgStrong >= 1.5 ? "notably good" : "normal")) : null,
      ].filter(Boolean);
    }
    return { label, color, bg, reasons };
  };

  const renderCalendar = () => {
    if (!logs.length) return <div style={{ ...mono, fontSize: 12, color: C.muted, padding: 24, textAlign: "center" }}>No entries yet.</div>;

    // Group logs by year-month
    const byMonth = {};
    logs.forEach(log => {
      const ym = log.date.slice(0, 7);
      if (!byMonth[ym]) byMonth[ym] = {};
      byMonth[ym][log.date] = log;
    });
    const minMonth = "0000-00"; // show all months
    const months = Object.keys(byMonth).filter(m => m >= minMonth).sort();

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        {months.map(ym => {
          const [y, m] = ym.split("-").map(Number);
          const monthName = new Date(y, m-1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
          const firstDay = new Date(y, m-1, 1).getDay();
          const daysInMonth = new Date(y, m, 0).getDate();
          const cells = [];
          // empty cells before first day
          for (let i = 0; i < firstDay; i++) cells.push(null);
          for (let d = 1; d <= daysInMonth; d++) cells.push(d);

          return (
            <div key={ym}>
              <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>{monthName}</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
                {["S","M","T","W","T","F","S"].map((d,i) => (
                  <div key={i} style={{ ...mono, fontSize: 10, color: C.muted, textAlign: "center", paddingBottom: 4 }}>{d}</div>
                ))}
                {cells.map((d, i) => {
                  if (!d) return <div key={i} />;
                  const dateStr = `${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
                  const log = byMonth[ym][dateStr];
                  const isToday = dateStr === today;
                  let icon = null, bg = "transparent", border = "transparent";
                  if (log) {
                    const load = log.load ?? 0;
                    if (load === 0) { icon = "🛌"; bg = "rgba(255,255,255,0.04)"; }
                    else { icon = "🚂"; bg = "rgba(61,158,122,0.12)"; }
                  }
                  if (isToday) border = C.orange;
                  return (
                    <div key={i} style={{ aspectRatio: "1", borderRadius: 6, background: bg, border: `1px solid ${border}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 1 }}>
                      <div style={{ ...mono, fontSize: 10, color: isToday ? C.orange : log ? C.white : C.muted }}>{d}</div>
                      {icon && <div style={{ fontSize: 18, lineHeight: 1 }}>{icon}</div>}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderChart = () => {
    // logs is newest-first; reverse to chronological, take last 30
    const recent = [...withMetrics].reverse().slice(0, 30);
    if (!recent.length) return <div style={{ ...mono, fontSize: 12, color: C.muted, padding: 24, textAlign: "center" }}>No data yet.</div>;
    const chartH = 72;
    const barW = Math.max(6, Math.floor(260 / recent.length) - 2);
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ background: "rgba(91,127,166,0.08)", border: `1px solid rgba(91,127,166,0.25)`, borderRadius: 8, padding: "10px 14px" }}>
          <span style={{ ...mono, fontSize: 10, color: C.purple, textTransform: "uppercase", letterSpacing: 1 }}>Prototype</span>
          <p style={{ ...mono, fontSize: 11, color: C.muted, margin: "4px 0 0" }}>This chart is a work in progress. We're actively developing how to best interpret and present this data.</p>
        </div>
        {[{ key: "sleep", label: "Sleep", max: 10, color: "#5b7fa6" }, { key: "load", label: "Load", max: 4, color: C.orange }, { key: "strong", label: "Strong", max: 3, color: "#3d9e7a" }].map(({ key, label, max, color }) => (
          <div key={key}>
            <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>{label}</div>
            <div style={{ display: "flex", gap: 2, alignItems: "flex-end", overflowX: "auto", paddingBottom: 4 }}>
              {recent.map((log, i) => (
                <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
                  <div style={{ ...mono, fontSize: 8, color }}>{log[key] ?? 0}</div>
                  <div style={{ width: barW, height: chartH, display: "flex", alignItems: "flex-end" }}>
                    <div style={{ width: "100%", height: `${Math.max(3, ((log[key] ?? 0) / max) * 100)}%`, background: color, borderRadius: "2px 2px 0 0" }} />
                  </div>
                  <div style={{ ...mono, fontSize: 7, color: C.muted, writingMode: "vertical-rl", transform: "rotate(180deg)", height: 26, overflow: "hidden" }}>{log.date.slice(5)}</div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const LogRow = ({ log }) => {
    const d = new Date(log.date + "T12:00:00");
    const dayLabel = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    const isToday = log.date === today;
    return (
      <div style={{ background: C.gray2, border: `1px solid ${isToday ? C.orange : C.border}`, borderRadius: 10, padding: "14px 16px", marginBottom: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ ...mono, fontSize: 13, color: isToday ? C.orange : "#111111", fontWeight: 600 }}>{dayLabel}</span>
            {isToday && <span style={{ ...mono, fontSize: 8, color: C.orange, background: "rgba(61,158,122,0.12)", padding: "1px 6px", borderRadius: 3 }}>TODAY</span>}
          </div>
          {true && (
            <button onMouseDown={e => { e.preventDefault(); openForm(log); }}
              style={{ ...mono, fontSize: 10, padding: "2px 7px", borderRadius: 4, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>edit</button>
          )}
        </div>
        {log.summary && <div style={{ fontSize: 13, color: C.white, marginBottom: 8 }}>{log.summary}</div>}
        {isToday && log.sleep != null && (log.load == null || log.strong == null) && (
          <div style={{ ...mono, fontSize: 11, color: C.orange, marginBottom: 8 }}>You logged your sleep already — tap edit to log the rest.</div>
        )}
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-start" }}>
          {[["SLEEP", (log.sleep ?? "—") + (log.sleep != null ? "h" : ""), sleepColor(log.sleep)], ["LOAD", log.load ?? "—", loadColor(log.load)], ["STRONG", log.strong ?? "—", strongColor(log.strong)]].map(([lbl, val, col]) => (
            <div key={lbl}>
              <div style={{ ...mono, fontSize: 10, color: C.muted }}>{lbl}</div>
              <div style={{ ...mono, fontSize: 18, color: col, lineHeight: 1.2 }}>{val}</div>
            </div>
          ))}
          {log.tweaks && (
            <div style={{ flex: 1, minWidth: 100 }}>
              <div style={{ ...mono, fontSize: 10, color: "#c0392b" }}>TWEAKS</div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{log.tweaks}</div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const inp = { background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 14px", color: C.white, fontSize: 14, outline: "none", width: "100%", boxSizing: "border-box" };
  const Hint = ({ text }) => <div style={{ fontSize: 12, color: C.muted, marginTop: 6, lineHeight: 1.6 }}>{text}</div>;
  const Lbl = ({ text }) => <div style={{ ...bebas, fontSize: 13, color: C.white, letterSpacing: 1, marginBottom: 8 }}>{text}</div>;
  const ScaleBtn = ({ val, current, color, onPick }) => (
    <button onMouseDown={e => { e.preventDefault(); onPick(val); }}
      style={{ ...mono, fontSize: 15, width: 52, height: 52, borderRadius: 8, border: `1px solid ${current === val ? color : C.border}`, background: current === val ? color + "22" : "transparent", color: current === val ? color : C.muted, cursor: "pointer", fontWeight: current === val ? 700 : 400, transition: "all 0.1s" }}>
      {val}
    </button>
  );

  return (
    <div style={{ paddingTop: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div />
        <div style={{ display: "flex", gap: 8 }}>
          {!isCoach && !forcedView && (
            <div style={{ display: "flex", background: C.gray2, borderRadius: 6, padding: 2, gap: 2 }}>
              {[["log","Log"],["chart","Chart"],["calendar","Cal"]].map(([v,l]) => (
                <button key={v} onMouseDown={e => { e.preventDefault(); setActiveView(v); }}
                  style={{ ...mono, fontSize: 10, padding: "5px 10px", borderRadius: 4, border: "none", background: activeView===v ? C.gray : "transparent", color: activeView===v ? C.orange : C.muted, cursor: "pointer" }}>{l}</button>
              ))}
            </div>
          )}
          {!isCoach && !showForm && (
            <>
              {todayLog && (
                <button onMouseDown={e => { e.preventDefault(); openForm(todayLog); }}
                  style={{ ...mono, fontSize: 10, padding: "6px 12px", borderRadius: 5, border: `1px solid ${C.orange}`, background: "none", color: C.orange, cursor: "pointer" }}>
                  Edit Today
                </button>
              )}
              <button onMouseDown={e => { e.preventDefault(); openForm(null); }}
                style={{ ...mono, fontSize: 10, padding: "6px 14px", borderRadius: 5, border: "none", background: C.orange, color: "#fff", cursor: "pointer" }}>
                {todayLog ? "+ Log Past Day" : "+ Log Today"}
              </button>
            </>
          )}
        </div>
      </div>

      {showForm && (
        <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 12, padding: "20px 20px", marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
            <div style={{ ...bebas, fontSize: 18, color: C.orange, letterSpacing: 1 }}>TODAY'S CHECK-IN</div>
            <button onMouseDown={e => { e.preventDefault(); savePartial(); }} style={{ background: "none", border: "none", color: C.muted, fontSize: 22, cursor: "pointer", lineHeight: 1 }}>✕</button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
            <div>
              <Lbl text="Date" />
              <input type="date" value={form.date} max={today}
                onChange={e => setForm(f => ({ ...f, date: e.target.value }))}
                style={{ ...inp, width: "auto", boxSizing: "border-box", colorScheme: "dark" }} />
            </div>
            <div>
              <Lbl text="What did you do today?" />
              <input value={form.summary} onChange={e => setForm(f => ({ ...f, summary: e.target.value }))} placeholder="What did you do today?" style={{ ...inp, boxSizing: "border-box" }} />
            </div>
            <div>
              <Lbl text="Sleep" />
              <input value={form.sleep} onChange={e => setForm(f => ({ ...f, sleep: e.target.value }))} placeholder="Hours" type="number" step="0.5" min="0" max="14" style={{ ...inp, width: 100, boxSizing: "border-box" }} />
              <Hint text="Take hours asleep, subtract 0.5 for bad sleep, subtract 1 for really bad. Don't overthink it." />
            </div>
            <div>
              <Lbl text="Load" />
              <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
                {[0,1,2,3,4].map(v => <ScaleBtn key={v} val={v} current={form.load} color={loadColor(v)} onPick={v => setForm(f => ({ ...f, load: v }))} />)}
              </div>
              <button onMouseDown={e => { e.preventDefault(); setShowLoadHelp(v => !v); }}
                style={{ ...mono, fontSize: 11, padding: "5px 12px", borderRadius: 5, border: `1px solid ${showLoadHelp ? C.orange : C.border}`, background: showLoadHelp ? "rgba(61,158,122,0.08)" : "none", color: showLoadHelp ? C.orange : C.muted, cursor: "pointer", marginTop: 4 }}>
                {showLoadHelp ? "Hide" : "How do I choose?"}
              </button>
              {showLoadHelp && (
                <div style={{ marginTop: 10, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 14 }}>
                  <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.6 }}>Use your judgment. Not necessarily just climbing.</div>
                  {[
                    { n: 0, color: "#5b7fa6", text: "Rest. Nothing strenuous." },
                    { n: 1, color: C.orange, text: "Light session. You ended well before you got tired. A super short sesh, long walk, low volume fingerboard. Etc." },
                    { n: 2, color: C.orange, text: "Standard session. You climbed hard but didn't go to the death. A run or mountain bike ride counts, too." },
                    { n: 3, color: "#e07a3a", text: "You pushed past tired. Ex: Enduro after bouldering, a big run or hike. A bit sore. (Note: choose this if your climbing session was particularly fingery)." },
                    { n: 4, color: "#c0392b", text: "Big day out. Mega approach, lots of pitches. Huge day in the gym. A killer hike or marathon-type mission. Beat." },
                  ].map(({ n, color, text }) => (
                    <div key={n} style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
                      <div style={{ ...mono, fontSize: 18, fontWeight: 700, color, minWidth: 20, lineHeight: 1.3 }}>{n}</div>
                      <div style={{ fontSize: 13, color: C.white, lineHeight: 1.6 }}>{text}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <Lbl text="Strong?" />
              <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
                {[0,1,2].map(v => <ScaleBtn key={v} val={v} current={form.strong} color={strongColor(v)} onPick={v => setForm(f => ({ ...f, strong: v, strong_na: false }))} />)}
                <button onMouseDown={e => { e.preventDefault(); setForm(f => ({ ...f, strong: "", strong_na: true })); }}
                  style={{ ...mono, fontSize: 12, padding: "0 14px", height: 52, borderRadius: 8, border: `1px solid ${form.strong_na === true ? C.white : C.border}`, background: form.strong_na === true ? "rgba(255,255,255,0.08)" : "transparent", color: form.strong_na === true ? C.white : C.muted, cursor: "pointer" }}>N/A</button>
              </div>
              <Hint text="0 = felt bad  ·  1 = standard day  ·  2 = felt great  ·  N/A = rest day" />
            </div>
            <div>
              <Lbl text="Any tweaks?" />
              <input value={form.tweaks} onChange={e => setForm(f => ({ ...f, tweaks: e.target.value }))} placeholder="Anything bugging you? (optional)" style={{ ...inp, boxSizing: "border-box" }} />
            </div>
            <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
              <button onClick={() => save()} disabled={saving}
                style={{ flex: 1, ...mono, fontSize: 13, padding: "14px", borderRadius: 8, border: "none", background: C.orange, color: "#fff", cursor: "pointer", fontWeight: 600 }}>
                {saving ? "Saving..." : "Save"}
              </button>
              <button onMouseDown={e => { e.preventDefault(); setShowForm(false); }}
                style={{ ...mono, fontSize: 13, padding: "14px 20px", borderRadius: 8, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 24 }}>Loading...</div>
      ) : effectiveView === 'chart' && !isCoach ? (
        <>{renderChart()}</>
      ) : effectiveView === 'calendar' && !isCoach ? (
        <>{renderCalendar()}</>
      ) : (
        <div>
          {withMetrics.length === 0 && !showForm && (
            <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 32 }}>No entries yet. Tap "+ Log Today" to start.</div>
          )}
          {withMetrics.map(log => <LogRow key={log.id} log={log} />)}
        </div>
      )}
    </div>
  );
}

function AthleteView({ messages, onOpenMessages, athlete, plan: rawPlan, progress, onProgressChange, onOverflowChange, onEditExercise, onLogout, sharedWeekIdx, setSharedWeekIdx, sharedDay, setSharedDay, darkMode, onToggleDark, unreadReplies = [], onReplySeen, previewMode = false }) {
  // v41: ignore stale shared-day indices (own day / out of range) at read
  const plan = React.useMemo(() => {
    if (!rawPlan?.weeks) return rawPlan;
    let changed = false;
    const weeks = rawPlan.weeks.map(wk => { const days = sanitizeDaysShared(wk?.days); if (days === wk?.days) return wk; changed = true; return { ...wk, days }; });
    return changed ? { ...rawPlan, weeks } : rawPlan;
  }, [rawPlan]);
  const OVF = "overflow";

  // figure out which week to default to
  // v33 BUGFIX: plan.published holds week indices in PUBLISH/REMAP order, not
  // week order — moving a week left remapped the values but left the array
  // unsorted, so athlete tabs rendered out of sequence (e.g. Deload before
  // Week 5). Sort at the source: fixes tab order, the publishedIndices[0]
  // "earliest week" fallbacks below, and heals already-stored unsorted data.
  const publishedIndices = [...(plan?.published || [])].sort((a, b) => a - b);
  const publishedWeeks = publishedIndices.map(i => plan.weeks[i]).filter(Boolean);

  const currentWeekIdx = (() => {
    if (publishedIndices.length === 0) return null;
    // Coach override takes precedence over the date-based computation.
    // New shape: { weekIdx, setOnDate } — anchor that self-progresses by week.
    // Legacy shape: plain integer — treated as static.
    const weeksLen = plan?.weeks?.length ?? 1;
    const overrideWeek = overrideWeekIdx(plan?.currentWeekOverride, weeksLen);
    if (overrideWeek != null) {
      // If the override week is published, use it directly.
      // If not, use the highest published week that doesn't exceed it.
      if (publishedIndices.includes(overrideWeek)) return overrideWeek;
      const below = publishedIndices.filter(i => i <= overrideWeek);
      if (below.length > 0) return Math.max(...below);
      return publishedIndices[0];
    }
    if (!plan?.blockStart) return publishedIndices[0];
    const [sy, sm, sd] = plan.blockStart.split("-").map(Number);
    const start = new Date(sy, sm - 1, sd);
    const now = new Date(); now.setHours(0,0,0,0);
    if (now < start) return publishedIndices[0];
    const weekNum = Math.floor((now - start) / (7*24*60*60*1000));
    return publishedIndices.reduce((best, idx) => Math.abs(idx - weekNum) < Math.abs(best - weekNum) ? idx : best, publishedIndices[0]);
  })();

  const [_activeWeekIdx, _setActiveWeekIdx] = useState(currentWeekIdx ?? publishedIndices[0] ?? 0);
  const [_activeDay, _setActiveDay] = useState(0);
  // v46 BUGFIX: the coach's "Athlete" preview shares its week/day index with
  // the coach editor, and that index is NOT reset when the coach picks another
  // athlete. Coming from someone on Week 3 to an athlete with one published
  // week pointed at a week that doesn't exist — blank screen,
  // and no week tabs to click out of it (tabs only render for 2+ weeks).
  // The athlete view now only ever shows a PUBLISHED week; anything else falls
  // back to this week. Same guard for a day index past the week's last day.
  const _rawWeekIdx = sharedWeekIdx !== undefined ? sharedWeekIdx : _activeWeekIdx;
  const activeWeekIdx = publishedIndices.includes(_rawWeekIdx) ? _rawWeekIdx : (currentWeekIdx ?? publishedIndices[0] ?? _rawWeekIdx);
  const setActiveWeekIdx = setSharedWeekIdx || _setActiveWeekIdx;
  const _rawDay = sharedDay !== undefined ? sharedDay : _activeDay;
  const _daysInWeek = plan?.weeks?.[activeWeekIdx]?.days?.length ?? 0;
  const activeDay = (_rawDay === "overflow" || (typeof _rawDay === "number" && _rawDay >= 0 && _rawDay < _daysInWeek)) ? _rawDay : 0;
  const setActiveDay = setSharedDay || _setActiveDay;
  const [showOverview, setShowOverview] = useState(false);
  const [showUpdate, setShowUpdate] = useState(false);
  const [showTimer, setShowTimer] = useState(false);

  const week = plan?.weeks?.[activeWeekIdx];
  const days = week?.days || [];

  // Feature flags — declared before any early returns so they're always in scope
  const hasPlan = athlete?.has_plan !== false;
  const hasRecoverBuddy = !!athlete?.has_recoverbuddy;
  const isRecoverBuddy = hasRecoverBuddy;
  const showRecoverBuddyWordmark = hasRecoverBuddy && !hasPlan;

  // BUGFIX: this used to be `if (...) return (<NoPlanScreen/>)` here — an early
  // return placed BEFORE ~30 more hooks (useState/useEffect/useCallback) declared
  // further down this component. That's a Rules-of-Hooks violation: React error
  // #310 ("Rendered more hooks than during the previous render"). It only blew up
  // when `plan` was still undefined on AthleteView's very first render (before the
  // Supabase fetch resolves) and then became defined on the next render — a race
  // that's far more likely on a cold PWA launch than in an already-warm Safari tab.
  // Fix: never skip hook calls conditionally — compute a flag and branch at the
  // JSX return instead (see `showNoPlanScreen` used at the bottom of this function).
  const showNoPlanScreen = (!plan || publishedIndices.length === 0) && !hasRecoverBuddy;

  // Feature flags declared above — see above.
  const progKey = (wIdx, dIdx) => `w${wIdx}_d${dIdx}`;
  const sharedKey = (exId) => `shared_${exId}`;
  // v43: "I'll complete this on another day" works from EVERY day a multi-day
  // exercise appears on (was home-day only). Stored per day on the shared
  // progress entry: ep.deferredFrom = [dayIdx, ...]. Legacy ep.deferToOtherDay
  // means "deferred from its home day".
  const isDeferredOn = (ex, dayIdx, homeDay) => {
    const ep = (progress[sharedKey(ex.id)] || {})[ex.id] || {};
    return (Array.isArray(ep.deferredFrom) && ep.deferredFrom.includes(dayIdx)) || (!!ep.deferToOtherDay && dayIdx === homeDay);
  };
  const overflow = progress[OVF] || [];
  const overflowIds = new Set(overflow.map(e => e.id));
  const isOvf = activeDay === OVF;
  const currentDay = !isOvf ? days[activeDay] : null;

  // also inject shared exercises from other days into current day view
  const sharedFromOtherDays = !isOvf ? days.reduce((acc, d, dIdx) => {
    if (dIdx === activeDay) return acc;
    d.exercises.forEach(ex => {
      if (ex.sharedDays && ex.sharedDays.includes(activeDay) && !overflowIds.has(ex.id)) {
        acc.push({ ...ex, _isShared: true, _sourceDay: dIdx, _deferredHere: isDeferredOn(ex, activeDay, dIdx) });
      }
    });
    return acc;
  }, []) : [];

  const deferredExs = !isOvf && currentDay
    ? [
        ...currentDay.exercises.filter(e => !overflowIds.has(e.id) && (e.sharedDays?.length) && isDeferredOn(e, activeDay, activeDay)),
        ...sharedFromOtherDays.filter(e => e._deferredHere),
      ]
    : [];

  const baseExs = currentDay
    ? currentDay.exercises.filter(e => !overflowIds.has(e.id) && !((e.sharedDays?.length) && isDeferredOn(e, activeDay, activeDay)))
    : overflow;

  // merge shared exercises at their designated positions
  const visibleExs = !isOvf ? (() => {
    const result = [...baseExs];
    sharedFromOtherDays.filter(ex => !ex._deferredHere).forEach(ex => {
      const pos = ex.sharedDayPositions?.[activeDay] ?? result.length;
      const clampedPos = Math.min(Math.max(0, pos), result.length);
      result.splice(clampedPos, 0, ex);
    });
    return result;
  })() : overflow;

  const pk = isOvf ? OVF + "_checks" : progKey(activeWeekIdx, activeDay);
  const dayProg = progress[pk] || {};

  // get progress for an exercise — shared ones use their own key
  const getEp = (ex) => {
    if (ex.sharedDays?.length || ex._isShared) return (progress[sharedKey(ex.id)] || {})[ex.id] || {};
    // v41: exercise whose only shared day was invalid — fall back to progress
    // saved under the shared key so past checks/notes aren't lost.
    return dayProg[ex.id] || (ex._wasShared ? (progress[sharedKey(ex.id)] || {})[ex.id] : null) || {};
  };

  const doneCount = visibleExs.filter(e => getEp(e).checked).length;
  const totalCount = visibleExs.length;

  const handleToggle = (ex) => {
    if (ex.sharedDays?.length || ex._isShared) {
      const ep = (progress[sharedKey(ex.id)] || {})[ex.id] || {};
      onProgressChange(sharedKey(ex.id), ex.id, { ...ep, checked: !ep.checked });
    } else {
      const ep = getEp(ex);
      onProgressChange(pk, ex.id, { ...ep, checked: !ep.checked });
    }
  };
  const handleNote = (ex, val, selectedOption, defer) => {
    const isSharedEx = (ex.sharedDays?.length || ex._isShared);
    const key = isSharedEx ? sharedKey(ex.id) : pk;
    const ep = isSharedEx ? ((progress[sharedKey(ex.id)] || {})[ex.id] || {}) : getEp(ex);
    const update = { ...ep, note: val };
    if (selectedOption !== undefined) update.selectedOption = selectedOption;
    if (defer !== undefined && isSharedEx) {
      const home = ex._isShared ? ex._sourceDay : activeDay;
      let from = Array.isArray(ep.deferredFrom) ? [...ep.deferredFrom] : [];
      if (ep.deferToOtherDay && !from.includes(home)) from.push(home); // migrate legacy
      from = from.includes(activeDay) ? from.filter(d => d !== activeDay) : [...from, activeDay];
      update.deferredFrom = from;
      update.deferToOtherDay = false;
    }
    // Shared keys carry no week/day — pass the day being viewed so the note
    // reaches the coach inbox with real context.
    onProgressChange(key, ex.id, update, isSharedEx ? pk : null);
  };

  const [athleteTab, setAthleteTab] = useState("plan");
  const [showSleepPrompt, setShowSleepPrompt] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  // Toggles for the "Why?" explanation links on the banner.
  const [showWhyToday, setShowWhyToday] = useState(false);
  const [showWhyTomorrow, setShowWhyTomorrow] = useState(false);
  const [showVolumeModal, setShowVolumeModal] = useState(false);
  const [tierUpBanner, setTierUpBanner] = useState(false);
  const [showForecast, setShowForecast] = useState(false);
  const [pyramidLogs, setPyramidLogs] = useState([]);
  const [pyramidCycle, setPyramidCycle] = useState(1);
  const [pyramidLoading, setPyramidLoading] = useState(false);
  const [showPyramidLog, setShowPyramidLog] = useState(null); // { grade, slotIndex, existing }
  const [pyramidForm, setPyramidForm] = useState({ date: localDateStr(), notes: "" });
  const [pyramidSaving, setPyramidSaving] = useState(false);
  const [viewingPyramidSlot, setViewingPyramidSlot] = useState(null);
  const [showLoadTooltip, setShowLoadTooltip] = useState(false);
  const [partialDayLog, setPartialDayLog] = useState(null);
  const [volumeModalTab, setVolumeModalTab] = useState('log');
  const [showVolumeInfo, setShowVolumeInfo] = useState(false);
  const [showAthleteInfo, setShowAthleteInfo] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false); // inline home-page overview card, starts collapsed
  // v38: coach Update. Previously the update only lived behind a tap on the
  // athlete's name, the pop-up modal was never opened, and "seen" was never
  // saved (NEW badge stuck forever). Now: pops up once per new update, then
  // stays on the home page as a toggleable card. Seen-state is saved in
  // progress._meta.updateSeen = { key, at }. Coach preview never marks seen.
  const [updateOpen, setUpdateOpen] = useState(false);
  // v46: no more pop-up. Unread Update / Overview sit OPEN above the first
  // exercise (every day, every session) until the athlete taps Got it.
  const rs = readStatus(plan, progress);
  const updateKey = rs.update?.key || null;
  let isUpdateNew = !!rs.update && !rs.update.seen;
  let isOverviewNew = !!rs.overview && !rs.overview.seen;
  // v47: Got it hides the card immediately on this device, even in your
  // preview (where it deliberately records nothing) or if the save is slow.
  const [dismissedUpdateKey, setDismissedUpdateKey] = useState(null);
  if (dismissedUpdateKey && dismissedUpdateKey === updateKey) isUpdateNew = false;
  const markUpdateSeen = () => {
    if (!updateKey) return;
    setDismissedUpdateKey(updateKey);
    if (previewMode || !isUpdateNew) return;
    onProgressChange("_meta", "updateSeen", { key: updateKey, at: new Date().toISOString() });
  };
  const [dismissedOverviewKey, setDismissedOverviewKey] = useState(null);
  if (dismissedOverviewKey && dismissedOverviewKey === rs.overview?.key) isOverviewNew = false;
  const markOverviewSeen = () => {
    if (!rs.overview) return;
    setDismissedOverviewKey(rs.overview.key);
    if (previewMode || !isOverviewNew) return;
    onProgressChange("_meta", "overviewSeen", { key: rs.overview.key, at: new Date().toISOString() });
  };
  const closeUpdateModal = () => { setShowUpdate(false); markUpdateSeen(); };
  const [highlightExId, setHighlightExId] = useState(null); // banner tap -> scroll to + glow the reply's exercise card

  // v28: replies the athlete can actually navigate to (published weeks).
  // Replies on unpublished weeks stay unread — the coach's "Not seen yet"
  // receipt stays honest instead of lying.
  const visibleUnreadReplies = unreadReplies.filter(r => publishedIndices.includes(r.plan_week));
  // v49: message threads by exercise (undefined until messages have loaded)
  const msgByEx = React.useMemo(() => {
    if (!Array.isArray(messages)) return null;
    const out = {};
    (groupMessages(messages)[athlete?.id]?.threads ? Object.entries(groupMessages(messages)[athlete.id].threads) : []).forEach(([exId, list]) => {
      const coachMsgs = list.filter(m => m.author === "coach");
      out[exId] = { count: list.length, lastCoach: coachMsgs[coachMsgs.length - 1] || null, unread: unreadFor(list, "athlete").length };
    });
    return out;
  }, [messages, athlete?.id]);
  const unreadFromCoach = Array.isArray(messages) ? sortMsgs(unreadFor(messages.filter(m => m.athlete_id === athlete?.id), "athlete")) : [];
  // Mark a reply read when its week/day is actually on screen.
  useEffect(() => {
    if (!onReplySeen) return;
    unreadReplies
      .filter(r => r.plan_week === activeWeekIdx && r.plan_day === activeDay)
      .forEach(r => onReplySeen(r));
  }, [activeWeekIdx, activeDay, unreadReplies]);
  useEffect(() => {
    if (!highlightExId) return;
    const t1 = setTimeout(() => {
      document.getElementById("excard-" + highlightExId)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 150); // let the target week/day render first
    const t2 = setTimeout(() => setHighlightExId(null), 3500);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [highlightExId]);
  const [sleepPromptValue, setSleepPromptValue] = useState("");
  const [sleepPromptSaving, setSleepPromptSaving] = useState(false);
  // Catch-up prompt: appears once per session when 3+ consecutive recent
  // calendar days are unlogged. catchupDays is an array of 7 entries
  // (yesterday going back 7 days), most-recent first, each shaped:
  //   { date, logged: bool, load: 0|1|2|null, editable: bool, existing: row|null }
  const [catchupDays, setCatchupDays] = useState(null);
  const [catchupSaving, setCatchupSaving] = useState(false);
  const [catchupDismissed, setCatchupDismissed] = useState(false);
  // Athlete-provided average sleep for the past week. Optional. When set,
  // overrides the 7-hour default on days they commit via Log.
  const [catchupSleep, setCatchupSleep] = useState("");
  // "cold_start" when the athlete has zero fatigue_logs rows ever;
  // "regular" when they have a 3+ day unlogged streak ending near today.
  const [catchupKind, setCatchupKind] = useState(null);

  // Survey state — fires once for RecoverBuddy athletes who haven't yet
  // answered the onboarding questions. Detected by checking if any of the
  // survey fields are missing.
  const needsSurvey = hasRecoverBuddy && !athlete?.age && !athlete?.weekly_frequency;
  const needsIntroFirst = hasRecoverBuddy && athlete?.seen_intro === false;
  // Intro fires first; survey fires after intro is dismissed (if needed)
  const [surveyOpen, setSurveyOpen] = useState(needsSurvey && !needsIntroFirst);
  const [surveyAnswers, setSurveyAnswers] = useState({
    age: "",
    peak_grade_v_ever: "N/A", peak_grade_yds_ever: "N/A",
    peak_grade_v_recent: "N/A", peak_grade_yds_recent: "N/A",
    typical_grade_v: "N/A", typical_grade_yds: "N/A",
    weekly_frequency: "",
  });
  const [surveySaving, setSurveySaving] = useState(false);
  // Intro explainer modal. Auto-shows on first login (when has_recoverbuddy
  // is true, survey is done, seen_intro is false). Also reopenable via the
  // "How does RecoverBuddy work?" button on the Welcome card.
  const INTRO_TEXT_1 = "RecoverBuddy uses your sleep and strength logs to issue you a training allowance. As you train throughout the week, you use up that allowance. As you rest, you earn it back.";
  const INTRO_TEXT_2 = "RecoverBuddy will adapt to how you're feeling, suggesting more or less training based on how things are going. In the short term, this means consistent, good sessions. In the long term, this means you'll be able to ramp up to higher volume without rushing into it. Log every day for the best results.";
  const INTRO_TEXT_3 = "Recover, buddy!!";
  const needsIntro = hasRecoverBuddy && athlete?.seen_intro === false;
  const [introOpen, setIntroOpen] = useState(needsIntro);
  const dismissIntro = async () => {
    setIntroOpen(false);
    if (athlete?.seen_intro === false) {
      const { error } = await sb.from("athletes").update({ seen_intro: true }).eq("id", athlete.id);
      if (error) console.warn("[intro] failed to mark seen:", error);
    }
    // Open survey after intro if still needed
    if (needsSurvey) setSurveyOpen(true);
  };

  // Feedback form state (RecoverBuddy only). Permanent on page, no dismiss.
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackSaving, setFeedbackSaving] = useState(false);
  const [feedbackJustSent, setFeedbackJustSent] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const submitFeedback = async () => {
    const msg = feedbackText.trim();
    if (!msg) return;
    setFeedbackSaving(true);
    const { error } = await sb.from("feedback").insert({ athlete_id: athlete.id, message: msg });
    setFeedbackSaving(false);
    if (error) { console.warn("[feedback] error:", error); alert("Sorry, that didn't go through. Try again?"); return; }
    setFeedbackText("");
    setFeedbackJustSent(true);
    setTimeout(() => { setFeedbackJustSent(false); setShowFeedback(false); }, 1800);
  };
  const submitSurvey = async () => {
    if (!surveyAnswers.age || !surveyAnswers.weekly_frequency) {
      alert("Please fill in age and training frequency."); return;
    }
    setSurveySaving(true);
    const payload = {
      age: parseInt(surveyAnswers.age),
      peak_grade_v_ever: surveyAnswers.peak_grade_v_ever,
      peak_grade_yds_ever: surveyAnswers.peak_grade_yds_ever,
      peak_grade_v_recent: surveyAnswers.peak_grade_v_recent,
      peak_grade_yds_recent: surveyAnswers.peak_grade_yds_recent,
      typical_grade_v: surveyAnswers.typical_grade_v,
      typical_grade_yds: surveyAnswers.typical_grade_yds,
      weekly_frequency: parseInt(surveyAnswers.weekly_frequency),
    };
    console.log("[survey] submitting for athlete id:", athlete?.id, "payload:", payload);
    const { data, error, status, statusText } = await sb.from("athletes")
      .update(payload).eq("id", athlete.id).select();
    console.log("[survey] response:", { data, error, status, statusText });
    if (error) {
      console.warn("[survey] save error:", error);
      alert("Save failed: " + (error.message || "unknown error"));
      setSurveySaving(false);
      return;
    }
    if (!data || data.length === 0) {
      console.warn("[survey] update returned no rows — athlete id may not match anything in the table");
      alert("Save returned no matching row. Athlete id: " + athlete?.id);
      setSurveySaving(false);
      return;
    }
    console.log("[survey] saved successfully:", data);
    setSurveySaving(false);
    setSurveyOpen(false);
  };

  // Show sleep prompt if today's sleep not yet logged
  useEffect(() => {
    if (!athlete?.id) return;
    const todayStr = localDateStr();
    // Only show sleep prompt for test users (Jasper + Patrick)
    if (!hasRecoverBuddy) return;
    // Ask the DB directly whether ANY row for today has a non-null sleep value.
    // This is robust to duplicate rows for the same athlete+date — without this
    // filter, the prompt could fire on a different device if the most-recently-
    // created row happened to have sleep=null even though another row for the
    // same day already had sleep logged.
    // Skip sleep prompt on first ever login (no logs yet)
    sb.from("fatigue_logs").select("id", { count: "exact", head: true }).eq("athlete_id", athlete.id)
      .then(({ count }) => {
        if ((count ?? 0) === 0) return; // brand new user — skip sleep prompt
        sb.from("fatigue_logs").select("id").eq("athlete_id", athlete.id).eq("date", todayStr).not("sleep", "is", null).limit(1)
          .then(({ data: rows, error }) => {
            if (error) { console.warn("[sleepPrompt] query error:", error); return; }
            if (!rows || rows.length === 0) setShowSleepPrompt(true);
          });
      });
  }, [athlete?.id]);

  // Catch-up prompt detection. Fires once per session (until dismissed or
  // submitted) if the athlete has 3+ consecutive recent unlogged days.
  // Currently gated to the same test users as the sleep prompt.
  useEffect(() => {
    if (!athlete?.id) return;
    if (catchupDismissed) return;
    if (catchupDays) return; // already shown
    if (surveyOpen) return; // wait until survey is dismissed first
    if (introOpen) return;  // wait until intro is dismissed first
    // RecoverBuddy users always see the catch-up prompt. Other athletes
    // are gated to the test allowlist for now.
    if (!hasRecoverBuddy) return;
    const todayStr = localDateStr();
    // First: check if athlete has ANY fatigue_logs rows ever. If not, this is
    // a cold-start athlete and the prompt fires with first-time copy.
    sb.from("fatigue_logs").select("id", { count: "exact", head: true }).eq("athlete_id", athlete.id)
      .then(({ count, error }) => {
        if (error) { console.warn("[catchup] count error:", error); return; }
        const isColdStart = (count ?? 0) === 0;
        if (isColdStart) {
          console.log("[catchup] cold-start athlete: building first-time prompt");
          // Build the 7-day calendar with all days tappable, none logged.
          const [ty, tm, td] = todayStr.split("-").map(Number);
          const dt = new Date(ty, tm - 1, td);
          dt.setDate(dt.getDate() - 1);
          const cal = [];
          for (let i = 0; i < 7; i++) {
            const ds = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
            cal.push({ date: ds, logged: false, load: 0, editable: true, existing: null });
            dt.setDate(dt.getDate() - 1);
          }
          setCatchupKind("cold_start");
          setCatchupDays(cal);
          return;
        }
        // Otherwise: regular catch-up flow. Fetch recent rows to detect streak.
        sb.from("fatigue_logs").select("date,load,sleep,strong,strong_na").eq("athlete_id", athlete.id)
          .gte("date", (() => {
            const [y, m, d] = todayStr.split("-").map(Number);
            const dt2 = new Date(y, m - 1, d); dt2.setDate(dt2.getDate() - 14);
            return `${dt2.getFullYear()}-${String(dt2.getMonth() + 1).padStart(2, "0")}-${String(dt2.getDate()).padStart(2, "0")}`;
          })())
          .then(({ data, error: e2 }) => {
            if (e2) { console.warn("[catchup] query error:", e2); return; }
            const logged = new Set((data || []).map(r => r.date));
            const byDate = {};
            (data || []).forEach(r => { byDate[r.date] = r; });
            const [ty, tm, td] = todayStr.split("-").map(Number);
            // Count ANY unlogged days in the last 7 days (not just a consecutive streak
            // ending at yesterday — this catches gaps buried behind a logged day)
            let anyUnlogged = 0;
            const dt = new Date(ty, tm - 1, td);
            dt.setDate(dt.getDate() - 1); // start at yesterday
            for (let i = 0; i < 7; i++) {
              const ds = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
              if (!logged.has(ds)) anyUnlogged++;
              dt.setDate(dt.getDate() - 1);
            }
            console.log("[catchup] unlogged days in last 7:", anyUnlogged);
            if (anyUnlogged < 1) return;
            const cal = [];
            const dt2 = new Date(ty, tm - 1, td);
            dt2.setDate(dt2.getDate() - 1);
            for (let i = 0; i < 7; i++) {
              const ds = `${dt2.getFullYear()}-${String(dt2.getMonth() + 1).padStart(2, "0")}-${String(dt2.getDate()).padStart(2, "0")}`;
              const existing = byDate[ds] || null;
              cal.push({
                date: ds,
                logged: !!existing,
                load: existing ? (existing.load ?? 0) : 0,
                editable: !existing,
                existing,
              });
              dt2.setDate(dt2.getDate() - 1);
            }
            setCatchupKind("regular");
            setCatchupDays(cal);
          });
      });
  }, [athlete?.id, catchupDismissed, catchupDays, surveyOpen, introOpen]);

  const cycleCatchupDay = (idx) => {
    setCatchupDays(prev => {
      if (!prev) return prev;
      const next = [...prev];
      const cur = next[idx];
      if (!cur.editable) return prev;
      // Cycle Rest (0) → Train (2) → Light (1) → Rest (0)
      const cycle = { 0: 2, 2: 1, 1: 0 };
      next[idx] = { ...cur, load: cycle[cur.load] ?? 0 };
      return next;
    });
  };

  const submitCatchup = async () => {
    if (!catchupDays) return;
    setCatchupSaving(true);
    const sleepVal = parseFloat(catchupSleep);
    // For regular catch-up, default to athlete's real 7-day avg sleep
    // rather than asking — they've already been logging
    const realAvgSleep = (() => {
      const real = fatigueLogs.filter(l => l.sleep != null && l.sleep > 0).slice(0, 7);
      return real.length > 0 ? real.reduce((s, l) => s + l.sleep, 0) / real.length : 7;
    })();
    const sleepHours = catchupKind === "regular"
      ? Math.round(realAvgSleep * 2) / 2  // round to nearest 0.5
      : (!isNaN(sleepVal) && sleepVal > 0 && sleepVal <= 14) ? sleepVal : 7;
    // Commit ALL editable days — including Rest (load=0). Untapped means
    // "confirmed rest day," not "skip writing a row." Cleaner data model
    // and prevents the catch-up prompt from re-firing for the same days.
    const rows = catchupDays
      .filter(d => d.editable)
      .map(d => ({ athlete_id: athlete.id, date: d.date, sleep: sleepHours, load: d.load, strong: null, strong_na: true }));
    if (rows.length > 0) {
      const { error } = await sb.from("fatigue_logs").upsert(rows, { onConflict: "athlete_id,date" });
      if (error) console.warn("[catchup] upsert error:", error);
    }
    // Save self-reported avg sleep to athlete profile
    if (!isNaN(sleepVal) && sleepVal > 0 && sleepVal <= 14) {
      await sb.from("athletes").update({ avg_sleep_reported: sleepVal }).eq("id", athlete.id);
    }
    setCatchupSaving(false);
    setCatchupDays(null);
    setCatchupKind(null);
    setCatchupDismissed(true);
    await recomputeFatigue();
  };

  const dismissCatchup = () => {
    setCatchupDays(null);
    setCatchupKind(null);
    setCatchupDismissed(true);
  };

  const submitSleepPrompt = async () => {
    const val = parseFloat(sleepPromptValue);
    if (isNaN(val) || val <= 0) return;
    setSleepPromptSaving(true);
    const todayStr = localDateStr();
    // Use limit(1) instead of maybeSingle() so duplicates don't cause an error
    const { data: rows } = await sb.from("fatigue_logs").select("id").eq("athlete_id", athlete.id).eq("date", todayStr).order("created_at", { ascending: false }).limit(1);
    const existing = rows?.[0];
    if (existing) {
      await sb.from("fatigue_logs").update({ sleep: val }).eq("id", existing.id);
    } else {
      await sb.from("fatigue_logs").insert({ athlete_id: athlete.id, date: todayStr, sleep: val });
    }
    setSleepPromptSaving(false);
    setShowSleepPrompt(false);
    // Pre-populate partialDayLog with the saved sleep value.
    // Run recomputeFatigue first, then set partialDayLog so it isn't cleared.
    const todayStrAfter = localDateStr();
    await recomputeFatigue();
    const { data: savedRow } = await sb.from("fatigue_logs").select("*").eq("athlete_id", athlete.id).eq("date", todayStrAfter).order("created_at", { ascending: false }).limit(1);
    if (savedRow?.[0]) {
      setPartialDayLog({ ...savedRow[0], sleep: val });
    } else {
      setPartialDayLog({ date: todayStrAfter, sleep: val });
    }
  };

  // Compute recommendation for banner using fatigue logs stored in state
  const [fatigueRec, setFatigueRec] = useState(null);
  const [fatigueLogs, setFatigueLogs] = useState([]);

  // Fetch + recompute the banner. Called on mount AND directly from save
  // callbacks — no dep-array indirection, so it doesn't depend on React's
  // re-render cycle to fire. Accepts an optional `seedRow` (the row that was
  // just saved) which is merged into the fetched logs to defend against
  // any read-after-write replica lag from Supabase.
  const recomputeFatigue = useCallback(async (seedRow = null) => {
    if (!athlete?.id) return;
    console.log("[recomputeFatigue] fetching...", seedRow ? "with seed" : "");
    const { data, error } = await sb.from("fatigue_logs").select("*").eq("athlete_id", athlete.id)
      .order("date", { ascending: false }).limit(90);
    if (error) { console.warn("[recomputeFatigue] fetch error:", error); return; }
    let logs = data || [];
    if (seedRow) {
      // Merge the just-saved row in case the fetch came back without it yet.
      logs = [seedRow, ...logs.filter(l => l.id !== seedRow.id)].sort((a, b) => b.date.localeCompare(a.date));
    }
    setFatigueLogs(logs);

    const todayStrCheck = localDateStr();
    const todayEntryCheck = logs.find(l => l.date === todayStrCheck);
    if (todayEntryCheck && todayEntryCheck.sleep != null && (todayEntryCheck.load == null || (todayEntryCheck.strong == null && todayEntryCheck.strong_na !== true))) {
      setPartialDayLog(todayEntryCheck);
    } else {
      // Clear partialDayLog if today's row is now complete (or missing entirely)
      setPartialDayLog(null);
    }
    const todayStr = localDateStr();

    // Per-athlete volume tier multiplier. Higher = bigger weekly load allowance.
    const volumeCoeff = getVolumeMultiplier(athlete);

    // ── buildCalendarWindow ────────────────────────────────────────────────
    // Returns an array of `days` entries ending at `anchorDate` (inclusive),
    // most-recent first. Real logs are used where present; missing days are
    // filled with synthetic rest (sleep=7, load=0, strong=null, strong_na=true).
    // The synthetic flag is _synthetic so downstream code can tell them apart.
    const buildCalendarWindow = (allLogs, anchorDate, days) => {
      const byDate = {};
      allLogs.forEach(l => { byDate[l.date] = l; });
      const out = [];
      const [ay, am, ad] = anchorDate.split("-").map(Number);
      const anchor = new Date(ay, am - 1, ad);
      for (let i = 0; i < days; i++) {
        const d = new Date(anchor);
        d.setDate(d.getDate() - i);
        const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        if (byDate[ds]) out.push(byDate[ds]);
        else out.push({ date: ds, sleep: 7, load: 0, strong: null, strong_na: true, _synthetic: true });
      }
      return out;
    };

    // ── computeRec ─────────────────────────────────────────────────────────
    // Takes a calendar-aligned window (most-recent first). All math runs on
    // this; synthetic rest days fill unlogged gaps so the windowing is always
    // 7 actual calendar days regardless of logging compliance.
    // allLogs14: real logs only (no synthetic) from last 14 days, for fiveStrongDays.
    const allLogs14 = logs.filter(l => {
      const [ly, lm, ld] = l.date.split("-").map(Number);
      const [ty2, tm2, td2] = todayStr.split("-").map(Number);
      const logDate = new Date(ly, lm - 1, ld);
      const todayDate = new Date(ty2, tm2 - 1, td2);
      const diff = (todayDate - logDate) / (1000 * 60 * 60 * 24);
      return diff >= 0 && diff < 14;
    });
    const computeRec = (windowLogs) => {
      if (windowLogs.length < 3) return null;
      const REST = { label: "Rest", color: "#c0392b", bg: "rgba(192,57,43,0.08)" };
      const LIGHT = { label: "Train Light", color: C.orange, bg: "rgba(224,122,58,0.08)" };
      const LIGHT_OR_REST = { label: "Train Light or Rest", color: C.orange, bg: "rgba(224,122,58,0.08)" };
      const TRAIN = { label: "Train", color: "#3d9e7a", bg: "rgba(61,158,122,0.08)" };

      // windowLogs[0] is TODAY (synthetic rest until logged) — it contributes
      // nothing to load while unlogged. "Prior" days (yesterday onward) start
      // at index 1. Override checks that used to read index 0 now read index 1.
      const prior = windowLogs.slice(1);   // yesterday, day-before, ...

      // Load >= 3 yesterday → hard Rest.
      if ((prior[0]?.load ?? 0) >= 3) return REST;

      // Cumulative load >= 4 across consecutive non-rest days walking back
      // from yesterday → hard Rest. A rest day (load 0) breaks the streak.
      // Replaces the old "three consecutive load=1" rule. Examples:
      //   [2,2,...]   -> 4 -> Rest
      //   [1,1,2,...] -> 4 -> Rest
      //   [1,1,1,...] -> 3 -> no fire (from this rule)
      //   [2,0,2,...] -> hits rest at day 2, sum 2 -> no fire
      let cumLoad = 0;
      for (let i = 0; i < prior.length; i++) {
        const ld = prior[i]?.load ?? 0;
        if (ld === 0) break;          // rest day interrupts the streak
        cumLoad += ld;
        if (cumLoad >= 4) break;
      }
      const overCumLoad = cumLoad >= 4;

      const recent7 = windowLogs.slice(0, 7);
      const last3 = windowLogs.slice(0, 3);
      const avgSleep = recent7.reduce((s,l) => s+(l.sleep||0),0)/recent7.length;
      const weekLoad = recent7.reduce((s,l) => s+(l.load||0),0);

      const strongLogs = last3.filter(l => l.strong != null);
      const hasEnoughStrong = strongLogs.length >= 2;
      const avgStrong = hasEnoughStrong ? strongLogs.reduce((s,l)=>s+l.strong,0)/strongLogs.length : null;

      // Most-recent numeric strong rating (on a training day). If it's 0:
      //   - last night sleep < 8h → Rest
      //   - last night sleep >= 8h → Train Light
      // Two consecutive training-day strong=0 → Rest regardless of sleep.
      // Recency guard: strong=0 only fires if the most recent training day
      // is within 2 positions of yesterday (at most 1 rest day since last session).
      const recentEnoughTraining = (() => {
        for (let i = 0; i < Math.min(2, prior.length); i++) {
          if ((prior[i]?.load ?? 0) > 0 && prior[i]?.strong != null) return prior[i];
        }
        return null;
      })();
      const mostRecentStrong = recentEnoughTraining ? recentEnoughTraining.strong : null;
      const recentStrongZero = mostRecentStrong === 0;
      const priorTraining = prior.filter(l => (l.load ?? 0) > 0 && l.strong != null);
      const twoConsecStrongZero = priorTraining.length >= 2 && priorTraining[0].strong === 0 && priorTraining[1].strong === 0;

      // fiveStrongDays: 5 most-recent TRAINING day (load>0) strong ratings all = 2,
      // within last 14 calendar days. Rest days are skipped when counting.
      const allLogs14Training = allLogs14.filter(l => (l.load ?? 0) > 0 && l.strong != null);
      const fiveStrongTrainingRatings = allLogs14Training.slice(0, 5).map(l => l.strong);
      const fiveStrongDays = fiveStrongTrainingRatings.length === 5 && fiveStrongTrainingRatings.every(s => s === 2);
      // Legacy alias used by redCount and combo keys below
      const fourStrongDays = fiveStrongDays;

      // Two most-recent numeric ratings both = 2 (for the sleep-softened path).
      const recentStrongRatings = recent7.filter(l => l.strong != null).slice(0, 5).map(l => l.strong);
      const twoStrongTwos = recentStrongRatings.length >= 2 && recentStrongRatings[0] === 2 && recentStrongRatings[1] === 2;

      const capacity = avgSleep * volumeCoeff;
      const overLoadCap = weekLoad > capacity;
      const lowSleep = avgSleep < 6.5;
      const lowStrong = avgStrong !== null && avgStrong < 1.0;
      const redCount = [fourStrongDays, lowSleep, lowStrong].filter(Boolean).length;

      // lastNightSleep: sleep logged TODAY (this morning) takes priority over
      // yesterday's row, since the sleep prompt saves to today's date.
      const lastNightSleep = (windowLogs[0]?.sleep != null && !windowLogs[0]?._synthetic)
        ? windowLogs[0].sleep
        : prior[0]?.sleep ?? null;
      const sleptUnder6 = lastNightSleep !== null && lastNightSleep < 6;

      // Two adjacent load>=2 days (yesterday + day-before). Normally Rest, but
      // softened to "Train Light or Rest" when the athlete is well-slept and
      // has been feeling strong: 7-day avg sleep > 8h AND last night >= 8h AND
      // the two most-recent strong ratings are both 2.
      const priorLoads = prior.slice(0, 2).map(l => l.load ?? 0);
      const twoAdjacentHard = priorLoads.length === 2 && priorLoads[0] >= 2 && priorLoads[1] >= 2;
      const wellSlept = avgSleep > 8 && (lastNightSleep !== null && lastNightSleep >= 8);

      // Determine reasonKey for plain-English explanation lookup.
      const tag = (rec, key) => ({ ...rec, reasonKey: key });
      // ── Decision order ──────────────────────────────────────────────────
      if (sleptUnder6) return tag(REST, "sleptUnder6");
      // fiveStrongDays: force Rest + flag for tier-up
      if (fiveStrongDays) return tag({ ...REST, tierUp: true }, "fiveStrongDays");
      // strong=0: Rest if sleep < 8h, Train Light if sleep >= 8h, unless two in a row
      if (twoConsecStrongZero) return tag(REST, "recentStrongZero");
      if (recentStrongZero) {
        if (lastNightSleep !== null && lastNightSleep >= 8) return tag(LIGHT, "recentStrongZero");
        return tag(REST, "recentStrongZero");
      }
      if (overCumLoad) return tag(REST, "overCumLoad");
      if (twoAdjacentHard) {
        if (wellSlept && twoStrongTwos) return tag(LIGHT_OR_REST, "twoAdjacentHardSoftened");
        return tag(REST, "twoAdjacentHard");
      }
      if (overLoadCap) return tag(REST, "overLoadCap");
      if (redCount >= 2) {
        // Two or three reds — pick the specific combo key.
        if (lowSleep && lowStrong && fourStrongDays) return tag(REST, "reds_all_three");
        if (lowSleep && lowStrong) return tag(REST, "reds_lowSleep_lowStrong");
        if (lowSleep && fourStrongDays) return tag(REST, "reds_lowSleep_fourStrongDays");
        if (lowStrong && fourStrongDays) return tag(REST, "reds_lowStrong_fourStrongDays");
        return tag(REST, "reds_lowSleep_lowStrong"); // fallback
      }
      if (redCount >= 1) {
        if (lowSleep) return tag(LIGHT, "lowSleep_only");
        if (lowStrong) return tag(LIGHT, "lowStrong_only");
        if (fourStrongDays) return tag(LIGHT, "fourStrongDays_only");
        return tag(LIGHT, "lowSleep_only"); // fallback
      }
      return tag(TRAIN, "none");
    };

    // Today's rec is computed against the 7 calendar days ENDING YESTERDAY.
    // (Today is excluded so logging today doesn't shift today's rec.)
    const yesterday = (() => {
      const [y, m, d] = todayStr.split("-").map(Number);
      const dt = new Date(y, m - 1, d);
      dt.setDate(dt.getDate() - 1);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    })();
    // Window anchors on TODAY (today at index 0, synthetic-rest until logged).
    // This rolls the same weekday from a week ago off the back of the window.
    const todayWindow = buildCalendarWindow(logs, todayStr, 7);
    const todayRec = computeRec(todayWindow);
    if (!todayRec) { setFatigueRec(null); return; }

    // ── Auto tier-up on fiveStrongDays ─────────────────────────────────────
    if (todayRec.tierUp && athlete?.id) {
      const currentTierId = athlete.volume_tier || DEFAULT_VOLUME_TIER;
      const currentIdx = VOLUME_TIERS.findIndex(t => t.id === currentTierId);
      if (currentIdx >= 0 && currentIdx < VOLUME_TIERS.length - 1) {
        const newTierId = VOLUME_TIERS[currentIdx + 1].id;
        // Only fire once: check if we already bumped for this exact streak.
        // Guard: the most recent 5 training logs must still all be strong=2
        // and the athlete's stored tier must still be the old tier.
        // Guard: only bump if the athlete is still at the current tier
        const alreadyBumped = athlete.volume_tier !== currentTierId;
        if (!alreadyBumped) {
          console.log("[autoTierUp] bumping from", currentTierId, "to", newTierId);
          await sb.from("athletes").update({ volume_tier: newTierId }).eq("id", athlete.id);
          setTierUpBanner(true);
        }
      }
    }

    // Tomorrow's rec is computed against 7 calendar days ENDING TODAY.
    // Normally only meaningful once today is fully logged — but the forecast
    // intervention below can override this to show "Rest" even when today
    // isn't logged yet.
    const todayLogged = logs.some(l => l.date === todayStr && l.load != null && l.sleep != null && (l.strong != null || l.strong_na === true));
    const tomorrowStr = (() => {
      const [yy, mm, dd] = todayStr.split("-").map(Number);
      const dt = new Date(yy, mm - 1, dd); dt.setDate(dt.getDate() + 1);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    })();
    const tomorrowWindow = buildCalendarWindow(logs, tomorrowStr, 7);
    const tomorrowRec = todayLogged ? computeRec(tomorrowWindow) : null;
    let tomorrow = tomorrowRec ? { label: tomorrowRec.label, color: tomorrowRec.color, reasonKey: tomorrowRec.reasonKey } : null;

    // ── Train Light loop forecast ──────────────────────────────────────────
    // If today's rec is Train Light and the model predicts the next two
    // days would ALSO be Train Light (assuming the athlete trains light on
    // each), force tomorrow's recommendation to Rest. This breaks the loop
    // before the athlete settles into a mediocrity rut.
    if (todayRec.label === "Train Light") {
      // Step 1: simulate tomorrow's rec, assuming today was light (load=1, sleep=7, strong_na).
      const simToday = { date: todayStr, sleep: 7, load: 1, strong: null, strong_na: true, _simulated: true };
      const todayExisting = logs.find(l => l.date === todayStr);
      const logsWithSimToday = todayExisting ? logs : [simToday, ...logs];
      const simTomorrowWindow = buildCalendarWindow(logsWithSimToday, todayStr, 7);
      const simTomorrowRec = computeRec(simTomorrowWindow);

      if (simTomorrowRec && simTomorrowRec.label === "Train Light") {
        // Step 2: simulate the day-after-tomorrow rec, assuming tomorrow is also light.
        const [ty, tm, td] = todayStr.split("-").map(Number);
        const dt = new Date(ty, tm - 1, td); dt.setDate(dt.getDate() + 1);
        const tomorrowStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
        const simTomorrow = { date: tomorrowStr, sleep: 7, load: 1, strong: null, strong_na: true, _simulated: true };
        const logsWithBothSim = [simTomorrow, ...logsWithSimToday];
        const simDayAfterWindow = buildCalendarWindow(logsWithBothSim, tomorrowStr, 7);
        const simDayAfterRec = computeRec(simDayAfterWindow);

        if (simDayAfterRec && simDayAfterRec.label === "Train Light") {
          // Three Train Light recs forecast: today's rec stays Train Light
          // but is relabeled to "Train Light or Rest" so the athlete knows
          // taking rest today is a valid alternative. Tomorrow is overridden
          // to Rest to plan the recovery.
          todayRec.label = "Train Light or Rest";
          tomorrow = { label: "Rest", color: "#c0392b" };
          console.log("[recomputeFatigue] forecast intervention: relabeling today → Train Light or Rest, tomorrow → Rest");
        }
      }
    }

    // If today is fully logged, swap today's banner from a recommendation
    // to a past-tense status reflecting what the athlete actually did.
    // Neutral white color — informational, not prescriptive.
    let displayLabel = todayRec.label;
    let displayColor = todayRec.color;
    let displayBg = todayRec.bg;
    if (todayLogged) {
      const todayLog = logs.find(l => l.date === todayStr);
      const l = todayLog?.load ?? 0;
      const pastTense = l === 0 ? "Rested" : l === 1 ? "Trained Light" : "Trained";
      displayLabel = pastTense;
      displayColor = C.white;
      displayBg = C.gray;
    }

    // Dashboard stats — rolling 7-day window ending today (so today's data
    // is included once it's logged). Uses the same calendar-window logic as
    // the rec computation so synthetic rest fills unlogged gaps.
    const dashWindow = buildCalendarWindow(logs, todayStr, 7);
    const dashSleep = dashWindow.reduce((s, l) => s + (l.sleep || 0), 0) / dashWindow.length;
    const dashLoad = dashWindow.reduce((s, l) => s + (l.load || 0), 0);
    const dashStrongRatings = dashWindow.filter(l => l.strong != null).map(l => l.strong);
    let dashStrongLabel = "—";
    if (dashStrongRatings.length > 0) {
      const avg = dashStrongRatings.reduce((s, v) => s + v, 0) / dashStrongRatings.length;
      if (avg < 1) dashStrongLabel = "Fatigued";
      else if (avg === 1) dashStrongLabel = "Normal";
      else if (avg < 2) dashStrongLabel = "Pretty Good";
      else dashStrongLabel = "Great";
    }
    const dashCapacity = dashSleep * volumeCoeff;
    const dashLoadPct = dashCapacity > 0 ? Math.round((dashLoad / dashCapacity) * 100) : 0;
    const dashboard = {
      sleep: dashSleep,
      load: dashLoad,
      loadPct: dashLoadPct,
      strongLabel: dashStrongLabel,
    };

    console.log("[recomputeFatigue] today:", todayRec.label, "display:", displayLabel, "tomorrow:", tomorrow?.label, "todayLogged:", todayLogged, "coeff:", volumeCoeff);
    setFatigueRec({ label: displayLabel, color: displayColor, bg: displayBg, tomorrow, todayLogged, dashboard, reasonKey: todayRec.reasonKey, tomorrowReasonKey: tomorrowRec?.reasonKey });
  }, [athlete?.id, athlete?.volume_tier, athlete?.typical_grade_v]);

  useEffect(() => {
    if (hasRecoverBuddy) recomputeFatigue();
  }, [recomputeFatigue, hasRecoverBuddy]);

  // Fetch pyramid logs
  useEffect(() => {
    if (!athlete?.is_dev || !athlete?.id) return;
    setPyramidLoading(true);
    sb.from("pyramid_logs").select("*").eq("athlete_id", athlete.id)
      .order("pyramid_cycle", { ascending: false })
      .then(({ data, error }) => {
        if (error) { console.warn("[pyramid] fetch error:", error); setPyramidLoading(false); return; }
        const allLogs = data || [];
        // Find current cycle (highest)
        const maxCycle = allLogs.length > 0 ? Math.max(...allLogs.map(l => l.pyramid_cycle)) : 1;
        const cycleLogs = allLogs.filter(l => l.pyramid_cycle === maxCycle);
        setPyramidCycle(maxCycle);
        setPyramidLogs(cycleLogs);
        setPyramidLoading(false);
      });
  }, [athlete?.id, athlete?.is_dev]);


  return showNoPlanScreen ? (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", background: C.black }}>
      <div style={{ background: C.gray, borderBottom: `1px solid ${C.border}`, padding: "0 20px", height: 56, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ ...bebas, fontSize: 20, letterSpacing: 2, color: C.white }}>ROCK POINT <span style={{ color: C.orange }}>COACHING</span></div>
        <button onClick={onLogout} style={{ ...mono, fontSize: 10, padding: "6px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>Log out</button>
      </div>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, color: C.muted, padding: 24 }}>
        <div style={{ fontSize: 48, opacity: 0.3 }}>🧗</div>
        <p style={{ ...mono, fontSize: 13 }}>No plan assigned yet.</p>
        <p style={{ ...mono, fontSize: 11, opacity: 0.6 }}>Check back after your next session.</p>
      </div>
    </div>
  ) : (
    <div style={{ minHeight: "100vh", background: C.black, display: "flex", flexDirection: "column" }}>
      <div style={{ background: C.gray, borderBottom: `1px solid ${C.border}`, padding: "0 20px", height: 56, display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
        <div style={{ ...bebas, fontSize: 20, letterSpacing: 2 }}>
          {showRecoverBuddyWordmark
            ? <>🌙 RECOVER<span style={{ color: C.orange }}>BUDDY</span></>
            : <>ROCK POINT <span style={{ color: C.orange }}>COACHING</span></>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {onOpenMessages && (
            <div style={{ position: "relative" }}>
              <button type="button" onClick={() => onOpenMessages(null)} title="Messages" style={{ ...mono, fontSize: 12, padding: "5px 10px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer", touchAction: "manipulation" }}>💬</button>
              {unreadFromCoach.length > 0 && <span style={{ position: "absolute", top: -5, right: -5, background: "#c0392b", color: "#fff", borderRadius: 8, minWidth: 16, height: 16, padding: "0 3px", boxSizing: "border-box", fontSize: 9, display: "flex", alignItems: "center", justifyContent: "center", ...mono, pointerEvents: "none" }}>{unreadFromCoach.length}</span>}
            </div>
          )}
          <button onClick={onLogout} style={{ ...mono, fontSize: 10, padding: "6px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>Log out</button>
        </div>
      </div>
      <div style={{ height: 2, background: `linear-gradient(90deg, ${C.orange}, ${C.purple}, transparent)`, flexShrink: 0 }} />

      {/* Volume Element modal */}
      {hasRecoverBuddy && showVolumeModal && ReactDOM.createPortal(
        <div style={{ position: "fixed", inset: 0, zIndex: 9998, display: "flex", flexDirection: "column", justifyContent: "flex-end" }} onClick={() => setShowVolumeModal(false)}>
          <div style={{ background: C.black, borderRadius: "16px 16px 0 0", maxHeight: "92vh", display: "flex", flexDirection: "column", border: `1px solid ${C.border}`, maxWidth: 680, width: "100%", margin: "0 auto" }} onClick={e => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "center", padding: "12px 0 4px" }}>
              <div style={{ width: 36, height: 4, borderRadius: 2, background: C.border }} />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", padding: "4px 20px 12px" }}>
              <button onClick={() => setShowVolumeModal(false)} style={{ background: "none", border: "none", color: C.muted, fontSize: 22, cursor: "pointer", lineHeight: 1 }}>✕</button>
            </div>

            <div style={{ flex: 1, overflowY: "auto", padding: "16px 20px", WebkitOverflowScrolling: "touch" }}>
              <FatigueLog athlete={athlete} isCoach={false} forcedView={volumeModalTab} autoOpenLog={partialDayLog} onSaved={(savedRow) => { setPartialDayLog(null); recomputeFatigue(savedRow); }} />
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Sleep prompt modal */}
      {introOpen && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.85)", zIndex: 860, display: "flex", alignItems: "center", justifyContent: "center", padding: 20, overflowY: "auto" }}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 14, padding: 28, width: "100%", maxWidth: 460 }}>
            <div style={{ ...bebas, fontSize: 32, letterSpacing: 1, marginBottom: 14 }}>Welcome to <span style={{ color: C.orange }}>RecoverBuddy</span></div>
            <div style={{ fontSize: 14, color: C.white, lineHeight: 1.65, marginBottom: 22 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: C.white, lineHeight: 1.6, marginBottom: 20 }}>
                RecoverBuddy is a climbing log that tells you whether to train or rest today. It also makes a recommendation for tomorrow, and for the next 7 days to get your training load just right.
              </div>
              <div style={{ marginBottom: 20 }}>{INTRO_TEXT_1}</div>
              <div style={{ marginBottom: 20 }}>{INTRO_TEXT_2}</div>
              <div style={{ fontStyle: "italic" }}>{INTRO_TEXT_3}</div>
            </div>
            <button onClick={dismissIntro}
              style={{ width: "100%", ...mono, fontSize: 12, padding: "14px", borderRadius: 8, border: "none", background: C.orange, color: "#fff", cursor: "pointer", fontWeight: 600 }}>
              Got it
            </button>
          </div>
        </div>
      )}

      {surveyOpen && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.85)", zIndex: 850, display: "flex", alignItems: "center", justifyContent: "center", padding: 20, overflowY: "auto" }}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 14, padding: 28, width: "100%", maxWidth: 460, marginTop: 40, marginBottom: 40 }}>
            <div style={{ ...bebas, fontSize: 32, letterSpacing: 1, marginBottom: 8 }}>A few quick questions</div>
            <div style={{ fontSize: 16, color: C.muted, marginBottom: 24, lineHeight: 1.5 }}>
              So we can start making good recommendations.
            </div>
            {/* Age */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ ...mono, fontSize: 16, color: C.white, fontWeight: 500, marginBottom: 6 }}>AGE</div>
              <input type="number" min="10" max="90" value={surveyAnswers.age} onChange={e => setSurveyAnswers(p => ({ ...p, age: e.target.value }))}
                placeholder="34"
                style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 14, outline: "none" }} />
            </div>
            {/* All-time hardest send — V scale only */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ ...mono, fontSize: 16, color: C.white, fontWeight: 500, marginBottom: 6 }}>ALL-TIME HARDEST SEND</div>
              <select value={surveyAnswers.peak_grade_v_ever} onChange={e => setSurveyAnswers(p => ({ ...p, peak_grade_v_ever: e.target.value }))}
                style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 13, outline: "none" }}>
                {V_GRADES.map(g => <option key={g} value={g}>{g}</option>)}
              </select>
            </div>
            {/* Typical day — V scale only */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ ...mono, fontSize: 16, color: C.white, fontWeight: 500, marginBottom: 3 }}>ON AN AVERAGE DAY, YOU CAN SEND</div>
              <div style={{ fontSize: 13, color: C.muted, fontStyle: "italic", marginBottom: 6, lineHeight: 1.5 }}>Be realistic, there's no one to impress here :)</div>
              <div style={{ display: "flex", gap: 8 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 3 }}>Boulder (V scale)</div>
                  <select value={surveyAnswers.typical_grade_v} onChange={e => setSurveyAnswers(p => ({ ...p, typical_grade_v: e.target.value }))}
                    style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 13, outline: "none" }}>
                    {V_GRADES.map(g => <option key={g} value={g}>{g}</option>)}
                  </select>
                </div>

              </div>
            </div>
            {/* Frequency */}
            <div style={{ marginBottom: 22 }}>
              <div style={{ ...mono, fontSize: 16, color: C.white, fontWeight: 500, marginBottom: 6 }}>HOW MANY TIMES PER WEEK DO YOU TRAIN?</div>
              <select value={surveyAnswers.weekly_frequency} onChange={e => setSurveyAnswers(p => ({ ...p, weekly_frequency: e.target.value }))}
                style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 14, outline: "none" }}>
                <option value="">Choose...</option>
                {FREQ_OPTIONS.map(n => <option key={n} value={n}>{n}x per week</option>)}
              </select>
            </div>
            <button onClick={submitSurvey} disabled={surveySaving}
              style={{ width: "100%", ...mono, fontSize: 12, padding: "14px", borderRadius: 8, border: "none", background: C.orange, color: "#fff", cursor: surveySaving ? "default" : "pointer", fontWeight: 600 }}>
              {surveySaving ? "Saving..." : "Continue"}
            </button>
          </div>
        </div>
      )}

      {catchupDays && !showSleepPrompt && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.85)", zIndex: 800, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 14, padding: 24, width: "100%", maxWidth: 420 }}>
            <div style={{ ...bebas, fontSize: 22, letterSpacing: 1, marginBottom: 6 }}>
              {catchupKind === "regular" ? "We noticed you missed a couple days recently." : "Welcome!"}
            </div>
            <div style={{ fontSize: 13, color: C.muted, marginBottom: 16, lineHeight: 1.5 }}>
              {catchupKind === "regular"
                ? "Tap those days below to log so we can make the right recommendation."
                : "Help us log (approximately) what you did the last 7 days. Doesn't have to be perfect, just do your best."}
            </div>
            <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>Last 7 days</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6, marginBottom: 16 }}>
              {[...catchupDays].reverse().map((d, ri) => {
                // ri is reversed index — we render oldest → newest left to right
                const realIdx = catchupDays.length - 1 - ri;
                const [yy, mm, dd] = d.date.split("-").map(Number);
                const dayOfWeek = new Date(yy, mm - 1, dd).toLocaleDateString("en-US", { weekday: "short" });
                const icon = d.load === 0 ? "🛌" : d.load === 1 ? "🚂" : "🚂";
                const sublabel = d.load === 1 ? "Light" : "";
                const isGrayed = !d.editable;
                return (
                  <button key={d.date}
                    onClick={() => cycleCatchupDay(realIdx)}
                    disabled={isGrayed}
                    style={{
                      aspectRatio: "1",
                      borderRadius: 8,
                      background: isGrayed ? "rgba(255,255,255,0.04)" : d.load === 0 ? C.gray2 : "rgba(61,158,122,0.15)",
                      border: `1px solid ${isGrayed ? C.border : d.load === 0 ? C.border : "#3d9e7a"}`,
                      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 1,
                      cursor: isGrayed ? "default" : "pointer",
                      opacity: isGrayed ? 0.45 : 1,
                      padding: 2,
                    }}>
                    <div style={{ ...mono, fontSize: 8, color: C.muted }}>{dayOfWeek}</div>
                    <div style={{ fontSize: 16, lineHeight: 1 }}>{icon}</div>
                    {sublabel && <div style={{ ...mono, fontSize: 7, color: C.orange, lineHeight: 1 }}>{sublabel}</div>}
                  </button>
                );
              })}
            </div>
            <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 16, lineHeight: 1.6 }}>
              Tap to cycle: 🛌 Rest → 🚂 Train → 🚂 Light. Grayed-out days are already logged.
            </div>
            {catchupKind !== "regular" && (
              <div style={{ marginBottom: 16, paddingTop: 14, borderTop: `1px solid ${C.border}` }}>
                <div style={{ fontSize: 13, color: C.white, fontWeight: 500, marginBottom: 4, lineHeight: 1.4 }}>On average, how many hours of sleep do you get a night?</div>
                <div style={{ fontSize: 11, color: C.muted, fontStyle: "italic", marginBottom: 8, lineHeight: 1.5 }}>Be realistic, no judgment here.</div>
                <input type="number" step="0.5" min="0" max="14" value={catchupSleep}
                  onChange={e => setCatchupSleep(e.target.value)}
                  placeholder="e.g. 7.5"
                  style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 14, outline: "none", boxSizing: "border-box" }} />
              </div>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={dismissCatchup}
                style={{ flex: 1, ...mono, fontSize: 11, padding: "12px", borderRadius: 8, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>
                Skip for now
              </button>
              <button onClick={submitCatchup} disabled={catchupSaving}
                style={{ flex: 2, ...mono, fontSize: 11, padding: "12px", borderRadius: 8, border: "none", background: C.orange, color: "#fff", cursor: catchupSaving ? "default" : "pointer" }}>
                {catchupSaving ? "Saving..." : "Log"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showSleepPrompt && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.85)", zIndex: 800, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 14, padding: 28, width: "100%", maxWidth: 340 }}>
            <div style={{ ...bebas, fontSize: 22, letterSpacing: 1, marginBottom: 4 }}>Good morning 👋</div>
            <div style={{ fontSize: 14, color: C.muted, marginBottom: 20, lineHeight: 1.5 }}>How did you sleep last night?</div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>Hours</div>
            <input type="number" step="0.5" min="0" max="14" value={sleepPromptValue}
              onChange={e => setSleepPromptValue(e.target.value)}
              placeholder="e.g. 7.5"
              autoFocus
              style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 14px", color: C.white, fontSize: 16, outline: "none", marginBottom: 6, boxSizing: "border-box" }} />
            <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 20, lineHeight: 1.5 }}>Take the hours you spent asleep, subtract 0.5 if it was bad sleep, subtract 1 if it was really bad. This is pretty subjective, so don't worry too much about nailing it.</div>
            <button onClick={submitSleepPrompt} disabled={!sleepPromptValue || sleepPromptSaving}
              style={{ width: "100%", ...mono, fontSize: 12, padding: "14px", borderRadius: 8, border: "none", background: sleepPromptValue ? C.orange : C.border, color: "#fff", cursor: sleepPromptValue ? "pointer" : "default", marginBottom: 10 }}>
              {sleepPromptSaving ? "Saving..." : "Log Sleep"}
            </button>
            <button onClick={() => setShowSleepPrompt(false)}
              style={{ width: "100%", ...mono, fontSize: 11, padding: "10px", borderRadius: 8, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>
              Skip for now
            </button>
          </div>
        </div>
      )}

      <>
      <div style={{ flex: 1, padding: "20px 16px", maxWidth: 640, margin: "0 auto", width: "100%" }}>
        {/* All RecoverBuddy UI — gated on hasRecoverBuddy */}
        {hasRecoverBuddy && <>
        {/* Tier-up dismissable banner */}
        {tierUpBanner && (
          <div style={{ background: "rgba(61,158,122,0.1)", border: `1px solid ${C.orange}`, borderRadius: 10, padding: "14px 16px", marginBottom: 16, display: "flex", alignItems: "flex-start", gap: 12 }}>
            <div style={{ flex: 1, fontSize: 13, color: C.white, lineHeight: 1.55 }}>
              Heads up, you've been having consistently strong sessions at your current volume, so we'll start recommending more training sessions.
            </div>
            <button onClick={() => setTierUpBanner(false)} style={{ background: "none", border: "none", color: C.muted, fontSize: 18, cursor: "pointer", lineHeight: 1, flexShrink: 0 }}>✕</button>
          </div>
        )}

        {/* Date + recommendation banner */}
        {(() => {
          const now = new Date();
          const dateLabel = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
          // Compute recommendation from progress/fatigue data if available
          const fLogs = fatigueRec;
          if (!fLogs) return (
            <div onClick={() => setShowVolumeModal(true)} style={{ marginBottom: 16, background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, padding: "14px 16px", cursor: "pointer" }}>
              <div style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 6 }}>{dateLabel}</div>
            </div>
          );
          const { label, color, bg } = fLogs;
          const isLightLabel = label === "Train Light" || label === "Train Light or Rest";
          const subtitle = isLightLabel ? "Pick just 2 exercises to complete, not a full day." : null;
          const todayReason = fLogs.reasonKey && !fLogs.todayLogged ? REASON_TEXT[fLogs.reasonKey] : null;
          const tomorrowReason = fLogs.tomorrow?.reasonKey ? REASON_TEXT[fLogs.tomorrow.reasonKey] : null;
          const recIcon = (lbl) => (lbl === "Rest" || lbl === "Rested") ? "🛌" : "🚂";
          return (
            <div onClick={() => setShowVolumeModal(true)} style={{ background: bg, border: `1px solid ${color}`, borderRadius: 10, padding: "14px 16px", marginBottom: 16, cursor: "pointer" }}>
              {/* Title row: date + recommendation */}
              <div style={{ ...bebas, fontSize: 22, color, letterSpacing: 1, marginBottom: 4 }}>
                {dateLabel}: {recIcon(label)} {label}
              </div>
              {/* Subtitle for Train Light variants */}
              {isLightLabel && (
                <div style={{ fontSize: 13, color: C.muted, marginBottom: 10, lineHeight: 1.5 }}>
                  "Train Light" means pick two exercises to complete, rather than a whole day of training. You can finish the day another time.
                </div>
              )}
              {/* Why? toggle for today's rec */}
              {todayReason && (
                <div style={{ marginBottom: 10 }}>
                  <button onClick={e => { e.stopPropagation(); setShowWhyToday(v => !v); }}
                    style={{ ...mono, fontSize: 11, padding: "4px 10px", background: "none", border: `1px solid ${color}55`, borderRadius: 4, color, cursor: "pointer" }}>
                    {showWhyToday ? "Hide" : "Why?"}
                  </button>
                  {showWhyToday && (
                    <div style={{ marginTop: 8, fontSize: 13, color: C.white, lineHeight: 1.55, padding: "10px 12px", background: `${color}10`, borderRadius: 6, borderLeft: `2px solid ${color}` }}>
                      {todayReason}
                    </div>
                  )}
                </div>
              )}
              {/* Divider */}
              <div style={{ borderTop: `1px solid ${color}22`, paddingTop: 10, marginTop: isLightLabel ? 0 : 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
                  <div style={{ ...mono, fontSize: 12, color: C.muted, fontWeight: 600 }}>Tomorrow:</div>
                  {fLogs.tomorrow
                    ? <>
                        <div style={{ fontSize: 15, color: fLogs.tomorrow.color, fontWeight: 700 }}>{recIcon(fLogs.tomorrow.label)} {fLogs.tomorrow.label}</div>
                        {tomorrowReason && (
                          <button onClick={e => { e.stopPropagation(); setShowWhyTomorrow(v => !v); }}
                            style={{ ...mono, fontSize: 11, padding: "4px 12px", background: "none", border: `1px solid ${fLogs.tomorrow.color}55`, borderRadius: 4, color: fLogs.tomorrow.color, cursor: "pointer" }}>
                            {showWhyTomorrow ? "Hide" : "Why?"}
                          </button>
                        )}
                        <div style={{ ...mono, fontSize: 10, color: C.muted, width: "100%" }}>May change based on tonight's sleep</div>
                      </>
                    : <div style={{ fontSize: 13, color: C.muted }}>TBD — log today first</div>
                  }
                </div>
                {tomorrowReason && showWhyTomorrow && (
                  <div style={{ marginBottom: 10, fontSize: 13, color: C.white, lineHeight: 1.55, padding: "10px 12px", background: `${fLogs.tomorrow.color}10`, borderRadius: 6, borderLeft: `2px solid ${fLogs.tomorrow.color}` }}>
                    {tomorrowReason}
                  </div>
                )}

                {/* 7-day stat dashboard */}
                {fLogs.dashboard && (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, paddingTop: 10, borderTop: `1px solid ${color}22` }}>
                    <div>
                      <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 2 }}>Sleep</div>
                      <div style={{ fontSize: 14, color: C.white, fontWeight: 500 }}>{fLogs.dashboard.sleep.toFixed(1)}h</div>
                    </div>
                    <div style={{ position: "relative", gridColumn: "1 / -1" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                        <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>Training Load</div>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <div style={{ ...mono, fontSize: 11, color: C.white, fontWeight: 600 }}>{fLogs.dashboard.loadPct}%</div>
                          <button onClick={e => { e.stopPropagation(); setShowLoadTooltip(v => !v); }}
                            style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 11, lineHeight: 1, padding: 0 }}>ⓘ</button>
                        </div>
                      </div>
                      {/* Segmented bar */}
                      {(() => {
                        const pct = fLogs.dashboard.loadPct;
                        // Bar is 120 units wide: 0-60 = blue (50%), 60-100 = green (33%), 100-120 = red (17%)
                        // Marker position maps pct → bar position
                        const markerPos = pct <= 60
                          ? (pct / 60) * 50        // 0-60% → 0-50% of bar
                          : pct <= 100
                          ? 50 + ((pct - 60) / 40) * 33   // 60-100% → 50-83% of bar
                          : Math.min(50 + 33 + ((pct - 100) / 40) * 17, 99); // 100%+ → 83-100%
                        return (
                          <div>
                            <div style={{ position: "relative", height: 10, borderRadius: 5, overflow: "hidden", display: "flex" }}>
                              <div style={{ width: "50%", background: "#3b6cb7" }} />
                              <div style={{ width: "33%", background: "#2aaa5e" }} />
                              <div style={{ width: "17%", background: "#c0392b" }} />
                              {/* Marker */}
                              <div style={{ position: "absolute", left: `${markerPos}%`, top: -2, width: 3, height: 14, background: C.white, borderRadius: 2, transform: "translateX(-50%)", boxShadow: "0 0 4px rgba(0,0,0,0.5)" }} />
                              <div style={{ position: "absolute", left: `${markerPos}%`, top: 14, transform: "translateX(-50%)", width: 0, height: 0, borderLeft: "5px solid transparent", borderRight: "5px solid transparent", borderBottom: `6px solid ${C.white}` }} />
                            </div>
                            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
                              <div style={{ ...mono, fontSize: 8, color: "#3b6cb7", width: "50%" }}>Undertrained</div>
                              <div style={{ ...mono, fontSize: 8, color: "#2aaa5e", width: "33%", textAlign: "center" }}>Optimal</div>
                              <div style={{ ...mono, fontSize: 8, color: "#c0392b", width: "17%", textAlign: "right" }}>Overtrained</div>
                            </div>
                          </div>
                        );
                      })()}
                      {showLoadTooltip && (
                        <div onClick={e => e.stopPropagation()} style={{ position: "absolute", bottom: "calc(100% + 8px)", left: 0, width: 260, background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "10px 12px", zIndex: 100, boxShadow: "0 4px 16px rgba(0,0,0,0.3)" }}>
                          <div style={{ fontSize: 12, color: C.white, lineHeight: 1.6 }}>Your weekly training load over the last 7 days. Aim for the green zone. Training and/or poor sleep increase it, resting and good sleep decrease it.</div>
                          <button onClick={() => setShowLoadTooltip(false)} style={{ ...mono, fontSize: 10, color: C.muted, background: "none", border: "none", cursor: "pointer", marginTop: 6, padding: 0 }}>Dismiss</button>
                        </div>
                      )}
                    </div>
                    <div>
                      <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 2 }}>Strength</div>
                      <div style={{ fontSize: 14, color: C.white, fontWeight: 500 }}>{fLogs.dashboard.strongLabel}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* 7-day forecast — only render once fatigueRec is available so today's assumed load is correct */}
        {fatigueLogs.length > 0 && fatigueRec && (() => {
          // All-time avg sleep from real logs
          const realLogs = fatigueLogs.filter(l => l.sleep != null && l.sleep > 0);
          const allTimeAvgSleep = realLogs.length > 0
            ? realLogs.reduce((s, l) => s + l.sleep, 0) / realLogs.length
            : 7;
          const volCoeff = getVolumeMultiplier(athlete);
          const cap = allTimeAvgSleep * volCoeff;

          // Seed window: last 6 real days (today at index 0 as synthetic-rest,
          // prior 6 days from actual logs via buildCalendarWindow).
          // We re-implement a lightweight version here since buildCalendarWindow
          // is only available inside recomputeFatigue's closure.
          const todayStr2 = localDateStr();
          const buildWindow = (allLogs, anchorDate, nDays) => {
            const byDate = {};
            allLogs.forEach(l => { byDate[l.date] = l; });
            const out = [];
            const [ay, am, ad] = anchorDate.split("-").map(Number);
            const anchor = new Date(ay, am - 1, ad);
            for (let i = 0; i < nDays; i++) {
              const d = new Date(anchor); d.setDate(d.getDate() - i);
              const ds = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
              out.push(byDate[ds] || { date: ds, sleep: allTimeAvgSleep, load: 0, strong: null, strong_na: true, _synthetic: true });
            }
            return out;
          };

          // Lightweight overLoadCap check using strict >
          const forecastOverCap = (window7) => {
            const wl = window7.reduce((s, l) => s + (l.load || 0), 0);
            return wl > cap;
          };
          const forecastCumLoad = (prior) => {
            let cl = 0;
            for (let i = 0; i < prior.length; i++) {
              const ld = prior[i]?.load ?? 0;
              if (ld === 0) break;
              cl += ld;
              if (cl >= 4) break;
            }
            return cl;
          };

          // Simulate 7 days starting today
          // historicalLogs: real past logs feeding the initial window
          const simHistory = [...fatigueLogs]; // real logs, newest-first
          const forecastDays = [];

          for (let offset = 0; offset < 7; offset++) {
            const [ty2, tm2, td2] = todayStr2.split("-").map(Number);
            const dt = new Date(ty2, tm2 - 1, td2); dt.setDate(dt.getDate() + offset);
            const dateStr = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
            const dayOfWeek = dt.toLocaleDateString("en-US", { weekday: "short" });

            // Build a combined log array: simulated days so far + real history
            // For offset > 0, forecastDays already has today's actual/assumed load
            // so prior days correctly see today's training when computing tomorrow's window.
            const combinedLogs = [...forecastDays.map(fd => ({
              date: fd.date, sleep: allTimeAvgSleep, load: fd.load, strong: fd.load > 0 ? 1 : null, strong_na: fd.load === 0
            })).reverse(), ...simHistory];

            // Window for this day: today=index0, prior days from combined
            const window7 = buildWindow(combinedLogs, dateStr, 7);
            // For rec purposes: if offset=0, treat as synthetic-rest (we haven't logged yet).
            // For offset>0, use the actual simulated load from forecastDays (which includes
            // today's assumed load), so tomorrow correctly sees today's training.
            const recWindow = offset === 0
              ? [{ ...window7[0], load: 0, strong: null, strong_na: true }, ...window7.slice(1)]
              : window7;
            const prior7 = recWindow.slice(1);

            // For today (offset=0):
            //   - Already logged → use actual load
            //   - Not logged → assume the athlete follows today's rec
            const actualTodayLog = offset === 0 ? simHistory.find(l => l.date === dateStr && l.load != null) : null;

            // Infer assumed load from fatigueRec when not yet logged
            const todayRecLabel = fatigueRec?.label;
            const assumedTodayLoad = offset === 0 && !actualTodayLog
              ? (todayRecLabel === "Train" ? 2 : todayRecLabel === "Train Light" || todayRecLabel === "Train Light or Rest" ? 1 : 0)
              : null;

            // Try load=2 (Train), then load=1 (Light), then load=0 (Rest)
            let chosenLoad = 0;
            let chosenLabel = "Rest";
            if (actualTodayLog) {
              chosenLoad = actualTodayLog.load;
              chosenLabel = chosenLoad === 0 ? "Rest" : chosenLoad === 1 ? "Train Light" : "Train";
            } else if (assumedTodayLoad !== null) {
              chosenLoad = assumedTodayLoad;
              chosenLabel = chosenLoad === 0 ? "Rest" : chosenLoad === 1 ? "Train Light" : "Train";
            } else for (const tryLoad of [2, 1, 0]) {
              if (tryLoad === 0) { chosenLoad = 0; chosenLabel = "Rest"; break; }
              // Simulate window with this load at index 0
              const simWindow = [{ date: dateStr, sleep: allTimeAvgSleep, load: tryLoad, strong: 1, strong_na: false }, ...recWindow.slice(1)];
              const simWeekLoad = simWindow.reduce((s, l) => s + (l.load || 0), 0);
              // Check: would adding this load exceed capacity?
              if (simWeekLoad > cap) continue;
              // Check cumulative load (using prior, not including today)
              const cl = forecastCumLoad(prior7);
              if (cl >= 4) continue;
              // Check two adjacent load>=2
              const p0 = prior7[0]?.load ?? 0;
              const p1 = prior7[1]?.load ?? 0;
              if (tryLoad >= 2 && p0 >= 2 && p1 >= 2) continue;
              if (tryLoad >= 2 && p0 >= 3) continue;
              chosenLoad = tryLoad;
              chosenLabel = tryLoad === 2 ? "Train" : "Train Light";
              break;
            }

            forecastDays.push({ date: dateStr, dayOfWeek, load: chosenLoad, label: chosenLabel });
          }

          return (
            <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, padding: "16px", marginBottom: 16 }}>
              <div style={{ ...bebas, fontSize: 16, letterSpacing: 1, marginBottom: 12, color: C.white }}>7-Day Forecast</div>
              <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 4, marginBottom: 10, WebkitOverflowScrolling: "touch" }}>
                {forecastDays.map((fd, i) => {
                  const isToday = i === 0;
                  const isTomorrow = i === 1;
                  const icon = fd.load === 0 ? "🛌" : "🚂";
                  const isLight = fd.label === "Train Light";
                  const topLabel = isToday ? "Today" : isTomorrow ? "Tomorrow" : null;
                  return (
                    <div key={i} style={{
                      flexShrink: 0,
                      width: 72,
                      height: 80,
                      borderRadius: 8,
                      background: fd.load === 0 ? "rgba(255,255,255,0.04)" : "rgba(61,158,122,0.15)",
                      border: `1px solid ${isToday ? C.orange : fd.load === 0 ? C.border : "rgba(61,158,122,0.4)"}`,
                      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2, padding: 4
                    }}>
                      {topLabel && <div style={{ ...mono, fontSize: 8, color: isToday ? C.orange : C.muted, lineHeight: 1 }}>{topLabel}</div>}
                      <div style={{ ...mono, fontSize: 9, color: isToday ? C.orange : C.muted }}>{fd.dayOfWeek}</div>
                      <div style={{ fontSize: 20, lineHeight: 1 }}>{icon}</div>
                      {isLight && <div style={{ ...mono, fontSize: 8, color: C.black, lineHeight: 1 }}>Light</div>}
                    </div>
                  );
                })}
              </div>
              <div style={{ ...mono, fontSize: 10, color: C.muted, lineHeight: 1.6 }}>
                Based on your sleep, strength, and cumulative training load. Subject to change based on your actual logs.
              </div>
            </div>
          );
        })()}

        {/* Big action button */}
        {(() => {
          const isLogged = !!fatigueRec?.todayLogged;
          return (
            <button onClick={() => {
                if (isLogged) { setPartialDayLog(null); }
                else { const todayStr = localDateStr(); setPartialDayLog({ date: todayStr }); }
                setShowVolumeModal(true);
              }}
              style={{ width: "100%", ...mono, fontSize: 14, padding: "16px", borderRadius: 10, border: "none", background: C.orange, color: "#fff", cursor: "pointer", marginBottom: 8, letterSpacing: 0.5, fontWeight: 500 }}>
              {isLogged ? "View/Edit Logs" : "+ Log Today"}
            </button>
          );
        })()}

        {/* Log every day message */}
        {hasRecoverBuddy && (
          <div style={{ fontSize: 14, color: "#111111", lineHeight: 1.6, marginBottom: 16, fontWeight: 500 }}>Log every day so RecoverBuddy can work its magic. 🪄</div>
        )}

        {/* Feedback modal */}
        {showFeedback && ReactDOM.createPortal(
          <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", zIndex: 9999, display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={() => setShowFeedback(false)}>
            <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: "12px 12px 0 0", padding: "24px 20px calc(24px + env(safe-area-inset-bottom, 0px))", width: "100%", maxWidth: 480 }} onClick={e => e.stopPropagation()}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <div style={{ ...bebas, fontSize: 20, letterSpacing: 1 }}>Feedback</div>
                <button onClick={() => setShowFeedback(false)} style={{ background: "none", border: "none", color: C.muted, fontSize: 22, cursor: "pointer", lineHeight: 1 }}>✕</button>
              </div>
              <div style={{ fontSize: 13, color: C.muted, marginBottom: 12, lineHeight: 1.5 }}>Thoughts, bugs, feature requests — I'll implement it ASAP.</div>
              <textarea value={feedbackText} onChange={e => setFeedbackText(e.target.value)}
                placeholder="What's on your mind?"
                rows={4} autoFocus
                style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 13, outline: "none", resize: "none", fontFamily: "inherit", boxSizing: "border-box", marginBottom: 12 }} />
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                {feedbackJustSent
                  ? <div style={{ ...mono, fontSize: 11, color: "#3d9e7a" }}>✓ Sent — thank you!</div>
                  : <div />}
                <button onClick={() => { submitFeedback(); }} disabled={feedbackSaving || !feedbackText.trim()}
                  style={{ ...mono, fontSize: 12, padding: "10px 22px", borderRadius: 6, border: "none", background: feedbackText.trim() ? C.orange : C.gray3, color: "#fff", cursor: (feedbackSaving || !feedbackText.trim()) ? "default" : "pointer", fontWeight: 500 }}>
                  {feedbackSaving ? "Sending..." : "Send"}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
        {/* Bottom row of utility buttons */}
        {hasRecoverBuddy && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            {fatigueLogs.length > 0 && (
              <button onClick={() => setShowCalendar(true)}
                style={{ ...mono, fontSize: 10, padding: "6px 14px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>
                📅 View Train/Rest History
              </button>
            )}
            <button onClick={() => setIntroOpen(true)}
              style={{ ...mono, fontSize: 10, padding: "6px 14px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>
              How does RecoverBuddy work?
            </button>
            <button onClick={() => setShowFeedback(true)}
              style={{ ...mono, fontSize: 10, padding: "6px 14px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>
              💬 Feedback
            </button>
          </div>
        )}

        {showCalendar && fatigueLogs.length > 0 && ReactDOM.createPortal(
          <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,0.92)", zIndex: 9999, display: "flex", flexDirection: "column", WebkitOverflowScrolling: "touch" }} onClick={() => setShowCalendar(false)}>
            <div style={{ background: C.black, flex: 1, overflowY: "auto", padding: "20px 16px", maxWidth: 480, margin: "0 auto", width: "100%", WebkitOverflowScrolling: "touch" }} onClick={e => e.stopPropagation()}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
                <div style={{ ...bebas, fontSize: 20, letterSpacing: 1 }}>CALENDAR VIEW</div>
                <button onClick={() => setShowCalendar(false)} style={{ background: "none", border: "none", color: C.muted, fontSize: 24, cursor: "pointer", lineHeight: 1 }}>✕</button>
              </div>
              {(() => {
          const todayStr = localDateStr();
          const byMonth = {};
          fatigueLogs.forEach(log => {
            const ym = log.date.slice(0, 7);
            if (!byMonth[ym]) byMonth[ym] = {};
            byMonth[ym][log.date] = log;
          });
          const minMonth = "0000-00"; // show all months
          const months = Object.keys(byMonth).filter(m => m >= minMonth).sort();
          return (
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
                {months.map(ym => {
                  const [y, m] = ym.split("-").map(Number);
                  const monthName = new Date(y, m-1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
                  const firstDay = new Date(y, m-1, 1).getDay();
                  const daysInMonth = new Date(y, m, 0).getDate();
                  const cells = [];
                  for (let i = 0; i < firstDay; i++) cells.push(null);
                  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
                  return (
                    <div key={ym}>
                      <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>{monthName}</div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
                        {["S","M","T","W","T","F","S"].map((d,i) => (
                          <div key={i} style={{ ...mono, fontSize: 10, color: C.muted, textAlign: "center", paddingBottom: 4 }}>{d}</div>
                        ))}
                        {cells.map((d, i) => {
                          if (!d) return <div key={i} />;
                          const dateStr = `${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
                          const log = byMonth[ym][dateStr];
                          const isToday = dateStr === todayStr;
                          let icon = null, bg = "transparent", border = "transparent";
                          if (log) {
                            const load = log.load ?? 0;
                            icon = load === 0 ? "🛌" : "🚂";
                            bg = load === 0 ? "rgba(255,255,255,0.04)" : "rgba(61,158,122,0.15)";
                          }
                          if (isToday) border = C.orange;
                          return (
                            <div key={i} style={{ aspectRatio: "1", borderRadius: 6, background: bg, border: `1px solid ${border}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 1 }}>
                              <div style={{ ...mono, fontSize: 8, color: isToday ? C.orange : log ? C.white : C.muted, lineHeight: 1 }}>{d}</div>
                              {icon && <div style={{ fontSize: 18, lineHeight: 1 }}>{icon}</div>}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
              {(() => {
                const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 30);
                const cutoffStr = cutoff.toISOString().slice(0, 10);
                const last30 = fatigueLogs.filter(l => l.date >= cutoffStr);
                const trainCount = last30.filter(l => (l.load ?? 0) > 0).length;
                const restCount = last30.filter(l => (l.load ?? 0) === 0).length;
                const total = trainCount + restCount;
                const trainPct = total > 0 ? Math.round(trainCount / total * 100) : 0;
                const restPct = total > 0 ? 100 - trainPct : 0;
                return (
                  <div style={{ display: "flex", gap: 16, marginTop: 14, paddingTop: 12, borderTop: `1px solid ${C.border}` }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ fontSize: 14 }}>🚂</span>
                      <div>
                        <div style={{ ...mono, fontSize: 14, color: "#3d9e7a" }}>{trainCount}</div>
                        <div style={{ ...mono, fontSize: 10, color: C.muted }}>{trainPct}% train · last 30 days</div>
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ fontSize: 14 }}>🛌</span>
                      <div>
                        <div style={{ ...mono, fontSize: 14, color: C.muted }}>{restCount}</div>
                        <div style={{ ...mono, fontSize: 10, color: C.muted }}>{restPct}% rest</div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          );
          })()}
            </div>
          </div>,
          document.body
        )}


        {/* Bouldering Pyramid — dev only */}
        {athlete?.is_dev && (() => {
          // Compute pyramid structure from typical_grade_v
          const typicalGrade = athlete?.typical_grade_v;
          const gradeIdx = V_GRADES.indexOf(typicalGrade);
          if (!typicalGrade || typicalGrade === 'N/A' || gradeIdx < 1) return null;

          // Top grade = typical + 1, then 3 rows below
          // Row 0 (top): 1 slot at gradeIdx+1
          // Row 1: 2 slots at gradeIdx
          // Row 2: 4 slots at gradeIdx-1
          // Row 3: 8 slots at gradeIdx-2
          const rows = [];
          for (let r = 0; r < 4; r++) {
            const gIdx = gradeIdx + 1 - r;
            if (gIdx < 1) break;
            rows.push({ grade: V_GRADES[gIdx], count: Math.pow(2, r) });
          }
          const totalSlots = rows.reduce((s, r) => s + r.count, 0);

          // Map logs to slots — each row gets its count filled in order
          const logsByGrade = {};
          pyramidLogs.forEach(l => { (logsByGrade[l.grade] = logsByGrade[l.grade] || []).push(l); });

          const isComplete = rows.every(row => (logsByGrade[row.grade] || []).length >= row.count);

          const logSlot = async () => {
            if (!showPyramidLog) return;
            setPyramidSaving(true);
            await sb.from("pyramid_logs").insert({
              athlete_id: athlete.id,
              grade: showPyramidLog.grade,
              logged_at: pyramidForm.date,
              notes: pyramidForm.notes || null,
              pyramid_cycle: pyramidCycle,
            });
            // Refetch
            const { data } = await sb.from("pyramid_logs").select("*").eq("athlete_id", athlete.id)
              .eq("pyramid_cycle", pyramidCycle);
            const newLogs = data || [];
            setPyramidLogs(newLogs);
            // Check if now complete — if so bump cycle
            const newLogsByGrade = {};
            newLogs.forEach(l => { (newLogsByGrade[l.grade] = newLogsByGrade[l.grade] || []).push(l); });
            const nowComplete = rows.every(row => (newLogsByGrade[row.grade] || []).length >= row.count);
            if (nowComplete) {
              const newCycle = pyramidCycle + 1;
              setPyramidCycle(newCycle);
              setPyramidLogs([]);
            }
            setPyramidSaving(false);
            setShowPyramidLog(null);
            setPyramidForm({ date: localDateStr(), notes: "" });
          };

          return (
            <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 12, padding: "18px 16px", marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                <div style={{ ...bebas, fontSize: 20, color: C.white, letterSpacing: 1 }}>Bouldering Pyramid</div>
                {pyramidCycle > 1 && <div style={{ ...mono, fontSize: 10, color: C.muted }}>Cycle {pyramidCycle}</div>}
              </div>
              <div style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 16, lineHeight: 1.5 }}>
                Fill every slot to complete the pyramid. Tap a slot to log a boulder.
              </div>
              {pyramidLoading ? (
                <div style={{ ...mono, fontSize: 11, color: C.muted, textAlign: "center", padding: 16 }}>Loading...</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "center" }}>
                  {rows.map((row, ri) => {
                    const filled = (logsByGrade[row.grade] || []);
                    return (
                      <div key={ri} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, width: "100%" }}>
                        <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>{row.grade}</div>
                        <div style={{ display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap" }}>
                          {Array.from({ length: row.count }).map((_, si) => {
                            const log = filled[si];
                            const isFilled = !!log;
                            return (
                              <button key={si}
                                onClick={() => isFilled
                                  ? setViewingPyramidSlot(log)
                                  : (setShowPyramidLog({ grade: row.grade, slotIndex: si }), setPyramidForm({ date: localDateStr(), notes: "" }))
                                }
                                style={{
                                  width: Math.min(64, Math.floor(320 / row.count) - 6),
                                  height: 44,
                                  borderRadius: 8,
                                  border: `2px solid ${isFilled ? '#2aaa5e' : C.border}`,
                                  background: isFilled ? 'rgba(61,158,122,0.15)' : C.gray2,
                                  cursor: 'pointer',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                                  transition: 'all 0.15s',
                                }}>
                                {isFilled
                                  ? <span style={{ color: '#2aaa5e', fontSize: 18 }}>✓</span>
                                  : <span style={{ color: C.gray3, fontSize: 18 }}>+</span>
                                }
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {isComplete && (
                <div style={{ marginTop: 14, textAlign: "center", padding: "12px", background: "rgba(61,158,122,0.1)", borderRadius: 8, border: "1px solid rgba(61,158,122,0.3)" }}>
                  <div style={{ ...bebas, fontSize: 20, color: '#2aaa5e' }}>Pyramid Complete! 🎉</div>
                  <div style={{ ...mono, fontSize: 11, color: C.muted, marginTop: 4 }}>Starting cycle {pyramidCycle + 1}...</div>
                </div>
              )}

              {/* Log slot modal */}
              {showPyramidLog && ReactDOM.createPortal(
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 9999, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
                  onClick={() => setShowPyramidLog(null)}>
                  <div style={{ background: C.gray, borderRadius: '12px 12px 0 0', width: '100%', maxWidth: 480, padding: '24px 20px calc(24px + env(safe-area-inset-bottom, 0px))' }}
                    onClick={e => e.stopPropagation()}>
                    <div style={{ ...bebas, fontSize: 22, marginBottom: 4, color: C.white }}>Log {showPyramidLog.grade}</div>
                    <div style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 16 }}>Must be a {showPyramidLog.grade} boulder.</div>
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>DATE</div>
                      <input type="date" value={pyramidForm.date} max={localDateStr()}
                        onChange={e => setPyramidForm(f => ({ ...f, date: e.target.value }))}
                        style={{ width: '100%', background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: '10px 12px', color: C.white, fontSize: 14, outline: 'none', colorScheme: 'dark', boxSizing: 'border-box' }} />
                    </div>
                    <div style={{ marginBottom: 20 }}>
                      <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>NOTES (optional)</div>
                      <textarea value={pyramidForm.notes} onChange={e => setPyramidForm(f => ({ ...f, notes: e.target.value }))}
                        placeholder="Boulder name, gym, style..."
                        rows={3}
                        style={{ width: '100%', background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: '10px 12px', color: C.white, fontSize: 13, outline: 'none', resize: 'none', fontFamily: 'inherit', boxSizing: 'border-box' }} />
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button onClick={() => setShowPyramidLog(null)}
                        style={{ flex: 1, ...mono, fontSize: 12, padding: '12px', borderRadius: 8, border: `1px solid ${C.border}`, background: 'none', color: C.muted, cursor: 'pointer' }}>Cancel</button>
                      <button onClick={logSlot} disabled={pyramidSaving}
                        style={{ flex: 2, ...mono, fontSize: 12, padding: '12px', borderRadius: 8, border: 'none', background: C.orange, color: '#fff', cursor: pyramidSaving ? 'default' : 'pointer' }}>
                        {pyramidSaving ? 'Saving...' : 'Log Boulder'}
                      </button>
                    </div>
                  </div>
                </div>,
                document.body
              )}

              {/* View filled slot */}
              {viewingPyramidSlot && ReactDOM.createPortal(
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
                  onClick={() => setViewingPyramidSlot(null)}>
                  <div style={{ background: C.gray, borderRadius: 12, width: '100%', maxWidth: 360, padding: 24 }}
                    onClick={e => e.stopPropagation()}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                      <div style={{ ...bebas, fontSize: 22, color: '#2aaa5e' }}>✓ {viewingPyramidSlot.grade}</div>
                      <button onClick={() => setViewingPyramidSlot(null)} style={{ background: 'none', border: 'none', color: C.muted, fontSize: 22, cursor: 'pointer', lineHeight: 1 }}>✕</button>
                    </div>
                    <div style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 8 }}>
                      {new Date(viewingPyramidSlot.logged_at + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
                    </div>
                    {viewingPyramidSlot.notes && (
                      <div style={{ fontSize: 13, color: C.white, lineHeight: 1.6, marginTop: 8 }}>{viewingPyramidSlot.notes}</div>
                    )}
                  </div>
                </div>,
                document.body
              )}
            </div>
          );
        })()}

        </>}

        {hasPlan && plan && publishedIndices.length > 0 && <>
        {/* Athlete name — tappable, opens overview/update modal */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div onClick={() => setShowAthleteInfo(true)}
              style={{ ...bebas, fontSize: 30, letterSpacing: 1, cursor: "pointer", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, padding: "4px 10px", display: "inline-block" }}>
              {athlete.name}
              {plan.blockUpdate && (() => {
                const isNew = isUpdateNew;
                return isNew ? <span style={{ background: C.purple, color: "#fff", ...mono, fontSize: 8, padding: "1px 5px", borderRadius: 3, letterSpacing: 0.5, marginLeft: 8, verticalAlign: "middle" }}>NEW</span> : null;
              })()}
            </div>
            <WeekBadge plan={plan} />
          </div>
        </div>

        {/* v38: Update from Coach — always on the home page while an update exists */}
        {updateKey && (
          <div style={{ marginBottom: 12 }}>
            <button onClick={() => { setUpdateOpen(v => !v); markUpdateSeen(); }}
              style={{
                width: "100%",
                background: updateOpen ? C.gray2 : (isUpdateNew ? "rgba(91,127,166,0.10)" : C.gray),
                border: `1px solid ${isUpdateNew ? C.purple : C.border}`,
                borderRadius: updateOpen ? "10px 10px 0 0" : 10,
                padding: "14px 18px", cursor: "pointer",
                display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
              }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ ...bebas, fontSize: 17, letterSpacing: 1, color: C.white }}>📣 Update from Coach</span>
                {isUpdateNew && <span style={{ background: C.purple, color: "#fff", ...mono, fontSize: 8, padding: "1px 5px", borderRadius: 3, letterSpacing: 0.5 }}>NEW</span>}
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {plan.blockUpdateAt && <span style={{ ...mono, fontSize: 10, color: C.muted }}>{fmtCommentTime(plan.blockUpdateAt).split(" · ")[0]}</span>}
                <span style={{ ...mono, fontSize: 13, color: C.muted }}>{updateOpen ? "▲" : "▼"}</span>
              </span>
            </button>
            {updateOpen && (
              <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderTop: "none", borderRadius: "0 0 10px 10px", padding: "14px 16px 16px" }}>
                <div style={{ fontSize: 14, color: C.white, lineHeight: 1.6 }}>{renderMarkdown(plan.blockUpdate, C.white)}</div>
              </div>
            )}
          </div>
        )}

        {/* Plan Overview — an unmistakable button on the home page. Starts
            collapsed; tapping expands the overview (image + notes) below it.
            v50: "Must read!" call to action + created date. While the
            overview is unread it can't be collapsed again: the athlete has to
            scroll to the end and tap Got it. Opening it no longer counts as read. */}
        {(plan.blockNotes || plan.blockImageUrl) && (() => {
          const lockedOpen = overviewOpen && isOverviewNew;
          const created = fmtOverviewCreated(plan);
          return (
          <div style={{ marginBottom: 16 }}>
            <button onClick={() => { if (lockedOpen) return; setOverviewOpen(v => !v); }}
              style={{
                width: "100%",
                background: overviewOpen ? C.gray2 : C.gray,
                border: isOverviewNew ? `1.5px solid ${C.orange}` : `1px solid ${C.border}`,
                borderRadius: overviewOpen ? "10px 10px 0 0" : 10,
                padding: "14px 18px",
                cursor: lockedOpen ? "default" : "pointer",
                display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
                textAlign: "left",
              }}>
              <span style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ ...bebas, fontSize: 17, letterSpacing: 1, color: C.white }}>📋 Plan Overview</span>
                  {isOverviewNew && <span style={{ background: C.purple, color: "#fff", ...mono, fontSize: 8, padding: "1px 5px", borderRadius: 3, letterSpacing: 0.5 }}>NEW</span>}
                </span>
                <span style={{ ...mono, fontSize: 11, fontWeight: 700, color: C.orange, lineHeight: 1.4 }}>Must read! Click here to read your plan.</span>
                {created && <span style={{ ...mono, fontSize: 10, color: C.muted }}>Created {created}</span>}
              </span>
              {!lockedOpen && <span style={{ ...mono, fontSize: 13, color: C.muted }}>{overviewOpen ? "▲" : "▼"}</span>}
            </button>
            {overviewOpen && (
              <div style={{ background: C.gray, border: isOverviewNew ? `1.5px solid ${C.orange}` : `1px solid ${C.border}`, borderTop: "none", borderRadius: "0 0 10px 10px", overflow: "hidden" }}>
                {plan.blockImageUrl && (
                  <img src={plan.blockImageUrl} alt="Plan overview"
                    onClick={() => window.open(plan.blockImageUrl, "_blank")}
                    style={{ width: "100%", maxHeight: 200, objectFit: "cover", objectPosition: `center ${plan.blockImageFocus || "center"}`, display: "block", cursor: "pointer" }} />
                )}
                {(plan.blockNotes || isOverviewNew) && (
                  <div style={{ padding: "14px 16px 16px" }}>
                    {plan.blockNotes && <div style={{ fontSize: 14, color: C.white, lineHeight: 1.6 }}>{renderMarkdown(plan.blockNotes, C.white)}</div>}
                    {isOverviewNew && <ScrollGatedGotIt color={C.orange} previewMode={previewMode} onGotIt={() => { markOverviewSeen(); setOverviewOpen(false); }} />}
                  </div>
                )}
              </div>
            )}
          </div>
          );
        })()}

        {/* New-reply banner — replies would otherwise be easy to miss.
            v28: shows only replies on published weeks (reachable ones), and
            navigates without marking read — a reply is marked read when its
            week/day is actually viewed (see effect above), one at a time.
            Old behavior marked ALL replies read on first tap. */}
        {/* v49: unread coach messages → open the conversation */}
        {msgByEx && unreadFromCoach.length > 0 && onOpenMessages && (
          <button type="button" onClick={() => onOpenMessages(unreadFromCoach[0].exercise_id || null)} style={{ width: "100%", marginBottom: 16, background: "rgba(61,158,122,0.12)", border: `1.5px solid ${C.orange}`, borderRadius: 10, padding: "13px 16px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", textAlign: "left", touchAction: "manipulation" }}>
            <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 18 }}>💬</span>
              <span>
                <span style={{ display: "block", fontSize: 14, fontWeight: 600, color: C.white }}>{unreadFromCoach.length === 1 ? "New message from your coach" : `${unreadFromCoach.length} new messages from your coach`}</span>
                <span style={{ ...mono, display: "block", fontSize: 10, color: C.muted, marginTop: 2 }}>Tap to read and reply</span>
              </span>
            </span>
            <span style={{ ...mono, fontSize: 13, color: C.orange }}>→</span>
          </button>
        )}
        {!msgByEx && visibleUnreadReplies.length > 0 && (
          <button onClick={() => {
            const r = visibleUnreadReplies[0];
            setActiveWeekIdx(r.plan_week); setActiveDay(r.plan_day);
            setHighlightExId(r.exercise_id); // scroll to + glow the card even if already on that day
          }} style={{ width: "100%", marginBottom: 16, background: "rgba(61,158,122,0.12)", border: `1.5px solid ${C.orange}`, borderRadius: 10, padding: "13px 16px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, textAlign: "left" }}>
            <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 18 }}>💬</span>
              <span>
                <span style={{ display: "block", fontSize: 14, fontWeight: 600, color: C.white }}>{visibleUnreadReplies.length === 1 ? "New reply from your coach" : `${visibleUnreadReplies.length} new replies from your coach`}</span>
                <span style={{ ...mono, display: "block", fontSize: 10, color: C.muted, marginTop: 2 }}>Tap to view</span>
              </span>
            </span>
            <span style={{ ...mono, fontSize: 13, color: C.orange }}>→</span>
          </button>
        )}

        {/* Athlete info modal */}
        {showAthleteInfo && ReactDOM.createPortal(
          <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.88)", zIndex: 9997, display: "flex", flexDirection: "column", justifyContent: "flex-end" }} onClick={() => { setShowAthleteInfo(false); if (plan.blockUpdate) markUpdateSeen(); }}>
            <div style={{ background: C.black, borderRadius: "16px 16px 0 0", maxHeight: "85vh", display: "flex", flexDirection: "column", border: `1px solid ${C.border}`, maxWidth: 420, width: "100%", margin: "0 auto" }} onClick={e => e.stopPropagation()}>
              <div style={{ display: "flex", justifyContent: "center", padding: "12px 0 4px" }}>
                <div style={{ width: 36, height: 4, borderRadius: 2, background: C.border }} />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 20px 16px" }}>
                <div style={{ ...bebas, fontSize: 20, letterSpacing: 1 }}>{athlete.name}</div>
                <button onClick={() => { setShowAthleteInfo(false); if (plan.blockUpdate) markUpdateSeen(); }} style={{ background: "none", border: "none", color: C.muted, fontSize: 22, cursor: "pointer" }}>✕</button>
              </div>
              <div style={{ flex: 1, overflowY: "auto", padding: "0 20px 24px" }}>
                {plan.blockUpdate && (
                  <div style={{ marginBottom: 24 }}>
                    <div style={{ ...mono, fontSize: 10, color: C.purple, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>Update from Coach</div>
                    <div style={{ fontSize: 14, color: C.white, lineHeight: 1.6 }}>{renderMarkdown(plan.blockUpdate, C.white)}</div>
                  </div>
                )}
                {plan.blockNotes && (
                  <div style={{ marginBottom: 24 }}>
                    <div style={{ ...mono, fontSize: 10, color: C.orange, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>Block Overview</div>
                    <div style={{ fontSize: 14, color: C.muted, lineHeight: 1.6 }}>{renderMarkdown(plan.blockNotes, C.muted)}</div>
                  </div>
                )}
                {plan.blockImageUrl && <img src={plan.blockImageUrl} alt="Overview" style={{ width: "100%", borderRadius: 8, marginBottom: 24 }} />}
                {plan.volumePublished && plan.weeks && plan.weeks.some(wk => wk.volume) && (() => {
                  const MAX_VOL = 5;
                  const graphHeight = 72;
                  const allWeeks = plan.weeks;
                  return (
                    <div style={{ marginBottom: 24 }}>
                      <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>Training Load</div>
                      <div style={{ ...mono, fontSize: 11, color: C.muted, lineHeight: 1.6, marginBottom: 12, fontStyle: "italic" }}>
                        Your training arc for this block. Use it to plan your rest.
                      </div>
                      <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: graphHeight + 20 }}>
                        {allWeeks.map((wk, i) => {
                          const vol = wk.volume || 0;
                          const barH = vol ? (vol / MAX_VOL) * graphHeight : 0;
                          const isCurrent = currentWeekIdx === i;
                          const isPublished = publishedIndices.includes(i);
                          const barColor = vol <= 2 ? "rgba(91,127,166,0.7)" : vol === 5 ? "#e07a3a" : C.orange;
                          return (
                            <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, height: "100%", justifyContent: "flex-end", opacity: isPublished ? 1 : 0.3 }}>
                              {vol > 0 && <div style={{ ...mono, fontSize: 10, color: isCurrent ? C.purple : C.muted }}>{vol}</div>}
                              <div style={{ width: "100%", height: barH, background: isCurrent ? C.purple : barColor, borderRadius: "3px 3px 0 0", outline: isCurrent ? `2px solid ${C.purple}` : "none", outlineOffset: 2 }} />
                              <div style={{ ...mono, fontSize: 8, color: isCurrent ? C.purple : C.muted, textAlign: "center", lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", maxWidth: "100%" }}>{String(wk.label || `Week ${i + 1}`).replace("Week ","W")}</div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
                {!plan.blockUpdate && !plan.blockNotes && !plan.blockImageUrl && !(plan.volumePublished && plan.weeks?.some(wk => wk.volume)) && (
                  <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 24 }}>Nothing here yet.</div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Week selector (if multiple published weeks) */}
        {publishedIndices.length > 1 && (
          <div style={{ display: "flex", gap: 6, marginBottom: 14, overflowX: "auto", paddingBottom: 2 }}>
            {publishedIndices.map(i => {
              const wk = plan.weeks[i];
              const isActive = activeWeekIdx === i;
              const isCurrent = currentWeekIdx === i;
              return (
                <button key={i} onClick={() => { setActiveWeekIdx(i); setActiveDay(0); }} style={{ flexShrink: 0, padding: "8px 14px", borderRadius: 7, border: `1px solid ${isActive ? C.orange : isCurrent ? C.purple : C.border}`, background: isActive ? "rgba(61,158,122,0.1)" : C.gray, color: isActive ? C.orange : C.white, cursor: "pointer" }}>
                  <div style={{ ...bebas, fontSize: 14 }}>{wk?.label}</div>
                  {isCurrent && <div style={{ ...mono, fontSize: 10, color: C.purple }}>this week</div>}
                </button>
              );
            })}
          </div>
        )}



        {showOverview && (() => {
          const modalBg = darkMode ? "#1a1a1a" : "#ffffff";
          const modalText = darkMode ? "#f0efed" : "#111111";
          const modalBorder = darkMode ? "#2e2e2e" : "#e0e0de";
          const modalMuted = "#888884";
          return (
            <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
              <div style={{ background: modalBg, border: `1px solid ${modalBorder}`, borderRadius: 12, width: "100%", maxWidth: 520, maxHeight: "80vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
                <div style={{ padding: "20px 24px 16px", borderBottom: `1px solid ${modalBorder}`, display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0, background: modalBg }}>
                  <div>
                    <div style={{ ...bebas, fontSize: 22, letterSpacing: 1, color: modalText }}>Training Block Overview</div>
                    <div style={{ ...mono, fontSize: 10, color: modalMuted, marginTop: 2 }}>{athlete.name}</div>
                  </div>
                  <button onClick={() => setShowOverview(false)} style={{ background: "none", border: "none", color: modalMuted, cursor: "pointer", fontSize: 20 }}>✕</button>
                </div>
                <div style={{ flex: 1, overflowY: "auto", background: modalBg }}>
                  {plan.blockImageUrl && (
                    <div style={{ cursor: "pointer" }} onClick={() => window.open(plan.blockImageUrl, "_blank")}>
                      <img src={plan.blockImageUrl} alt="block" style={{ width: "100%", maxHeight: 260, objectFit: "cover", objectPosition: `center ${plan.blockImageFocus || "center"}`, display: "block" }} />
                    </div>
                  )}
                  <div style={{ padding: "20px 24px", fontSize: 13, color: modalText, background: modalBg }}>
                    {renderMarkdown(plan.blockNotes, modalText)}
                  </div>
                </div>
                <div style={{ padding: "14px 24px", borderTop: `1px solid ${modalBorder}`, flexShrink: 0, background: modalBg }}>
                  <button onClick={() => setShowOverview(false)} style={{ ...mono, fontSize: 11, padding: "8px 18px", borderRadius: 6, border: "none", background: C.orange, color: "#fff", cursor: "pointer" }}>Got it</button>
                </div>
              </div>
            </div>
          );
        })()}

        {showUpdate && (() => {
          const modalBg = darkMode ? "#1a1a1a" : "#ffffff";
          const modalText = darkMode ? "#f0efed" : "#111111";
          const modalBorder = darkMode ? "#2e2e2e" : "#e0e0de";
          const modalMuted = "#888884";
          return (
            <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
              <div style={{ background: modalBg, border: `1px solid ${modalBorder}`, borderRadius: 12, width: "100%", maxWidth: 520, maxHeight: "80vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
                <div style={{ padding: "20px 24px 16px", borderBottom: `1px solid ${modalBorder}`, display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0, background: modalBg }}>
                  <div>
                    <div style={{ ...bebas, fontSize: 22, letterSpacing: 1, color: modalText }}>📣 Update from Coach</div>
                    <div style={{ ...mono, fontSize: 10, color: modalMuted, marginTop: 2 }}>{athlete.name}</div>
                  </div>
                  <button onClick={closeUpdateModal} style={{ background: "none", border: "none", color: modalMuted, cursor: "pointer", fontSize: 20 }}>✕</button>
                </div>
                <div style={{ flex: 1, overflowY: "auto", background: modalBg }}>
                  <div style={{ padding: "20px 24px", fontSize: 13, color: modalText, background: modalBg }}>
                    {renderMarkdown(plan.blockUpdate, modalText)}
                  </div>
                </div>
                <div style={{ padding: "14px 24px", borderTop: `1px solid ${modalBorder}`, flexShrink: 0, background: modalBg }}>
                  <button onClick={closeUpdateModal} style={{ ...mono, fontSize: 11, padding: "8px 18px", borderRadius: 6, border: "none", background: C.orange, color: "#fff", cursor: "pointer" }}>Got it</button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Day tabs */}
        <div style={{ display: "flex", gap: 6, marginBottom: 6, overflowX: "auto", paddingBottom: 4 }}>
          {days.map((d, i) => {
            const pk2 = progKey(activeWeekIdx, i);
            const dp = progress[pk2] || {};
            const vis = d.exercises.filter(e => !overflowIds.has(e.id) && !(e.sharedDays?.length && isDeferredOn(e, i, i)));
            // also count shared exercises from other days
            const sharedVis = days.reduce((acc, od, odi) => {
              if (odi === i) return acc;
              od.exercises.forEach(ex => { if (ex.sharedDays && ex.sharedDays.includes(i) && !overflowIds.has(ex.id) && !isDeferredOn(ex, i, odi)) acc.push(ex); });
              return acc;
            }, []);
            const allVis = [...vis, ...sharedVis];
            // .length matters: an exercise with sharedDays []  (multi-day toggled
            // on then off) stores checks under the DAY key like any normal
            // exercise — a bare truthiness test misread it from the shared key.
            const done = allVis.filter(e => (e.sharedDays?.length ? (progress[`shared_${e.id}`] || {}) : dp)[e.id]?.checked || (e._wasShared && !dp[e.id] && (progress[`shared_${e.id}`] || {})[e.id]?.checked)).length;
            const total = allVis.length;
            const isActive = activeDay === i;
            const allDone = done === total && total > 0;
            return (
              <button key={i} onClick={() => setActiveDay(i)} style={{ flexShrink: 0, minWidth: 80, padding: "10px 12px", borderRadius: 8, border: `1px solid ${isActive ? C.orange : C.border}`, background: isActive ? "rgba(61,158,122,0.1)" : C.gray, color: isActive ? C.orange : C.white, cursor: "pointer", textAlign: "center" }}>
                <div style={{ ...bebas, fontSize: 15 }}>{d.label}</div>
                <div style={{ ...mono, fontSize: 10, color: allDone ? "#2aaa5e" : C.muted, marginTop: 2 }}>{allDone ? "✓ done" : `${done}/${total}`}</div>
              </button>
            );
          })}
          <button onClick={() => setActiveDay(OVF)} style={{ flexShrink: 0, minWidth: 80, padding: "10px 12px", borderRadius: 8, border: `1px solid ${isOvf ? "#4a7aab" : overflow.length > 0 ? "rgba(91,127,166,0.5)" : C.border}`, background: isOvf ? "rgba(91,127,166,0.1)" : overflow.length > 0 ? "rgba(91,127,166,0.05)" : C.gray, color: isOvf ? "#4a7aab" : overflow.length > 0 ? "#4a7aab" : C.muted, cursor: "pointer", textAlign: "center" }}>
            <div style={{ ...bebas, fontSize: 15 }}>Skip</div>
            <div style={{ ...mono, fontSize: 10, color: "inherit", marginTop: 2 }}>{overflow.length > 0 ? overflow.length : "empty"}</div>
          </button>
        </div>

        {totalCount > 0 && (
          <div style={{ background: C.gray3, borderRadius: 4, height: 4, marginBottom: 20, overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${(doneCount / totalCount) * 100}%`, background: doneCount === totalCount ? "#2aaa5e" : isOvf ? C.purple : C.orange, borderRadius: 4, transition: "width 0.3s" }} />
          </div>
        )}

        {isOvf && overflow.length === 0 && (
          <div style={{ textAlign: "center", padding: "48px 0", color: C.muted }}>
            <div style={{ fontSize: 36, marginBottom: 10, opacity: 0.3 }}>📭</div>
            <p style={{ ...mono, fontSize: 12 }}>Nothing skipped yet.</p>
          </div>
        )}

        {/* v46: unread Update / Overview, open, right above the first exercise */}
        {!isOvf && (isUpdateNew || isOverviewNew) && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
            {isUpdateNew && (
              <div style={{ background: "rgba(91,127,166,0.10)", border: `1.5px solid ${C.purple}`, borderRadius: 10, padding: "14px 16px" }}>
                <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
                  <span style={{ ...bebas, fontSize: 18, letterSpacing: 1, color: C.white }}>📣 Update from Coach</span>
                  {plan.blockUpdateAt && <span style={{ ...mono, fontSize: 10, color: C.muted, whiteSpace: "nowrap" }}>{fmtCommentTime(plan.blockUpdateAt).split(" · ")[0]}</span>}
                </div>
                <div style={{ fontSize: 14, color: C.white, lineHeight: 1.6 }}>{renderMarkdown(plan.blockUpdate, C.white)}</div>
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                  {previewMode && <span style={{ ...mono, fontSize: 10, color: C.muted, alignSelf: "center", marginRight: "auto" }}>Preview — tapping won't mark it read for the athlete</span>}
                  <button type="button" onClick={markUpdateSeen} style={{ ...mono, fontSize: 12, padding: "9px 18px", borderRadius: 7, border: "none", background: C.purple, color: "#fff", cursor: "pointer", position: "relative", zIndex: 1, touchAction: "manipulation" }}>Got it ✓</button>
                </div>
              </div>
            )}
            {isOverviewNew && (
              <div style={{ background: C.gray, border: `1.5px solid ${C.orange}`, borderRadius: 10, overflow: "hidden" }}>
                {plan.blockImageUrl && (
                  <img src={plan.blockImageUrl} alt="" style={{ width: "100%", maxHeight: 200, objectFit: "cover", objectPosition: `center ${plan.blockImageFocus || "center"}`, display: "block" }} />
                )}
                <div style={{ padding: "14px 16px" }}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, marginBottom: 2 }}>
                    <span style={{ ...bebas, fontSize: 18, letterSpacing: 1, color: C.white }}>📋 Plan Overview</span>
                    {fmtOverviewCreated(plan) && <span style={{ ...mono, fontSize: 10, color: C.muted, whiteSpace: "nowrap" }}>Created {fmtOverviewCreated(plan)}</span>}
                  </div>
                  <div style={{ ...mono, fontSize: 11, fontWeight: 700, color: C.orange, marginBottom: 8 }}>Must read! Read through to the end, then tap Got it.</div>
                  {plan.blockNotes && <div style={{ fontSize: 14, color: C.white, lineHeight: 1.6 }}>{renderMarkdown(plan.blockNotes, C.white)}</div>}
                  <ScrollGatedGotIt color={C.orange} previewMode={previewMode} onGotIt={markOverviewSeen} />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Timer button above exercises */}
        <div style={{ marginBottom: 10 }}>
          <button onClick={() => setShowTimer(true)} style={{ ...mono, fontSize: 11, padding: "8px 16px", borderRadius: 7, border: `1px solid ${C.border}`, background: C.gray, color: C.muted, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 14 }}>⏱</span> Timer
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {visibleExs.map(ex => {
            const ep = getEp(ex);
            const isShared = !!(ex.sharedDays?.length || ex._isShared);
            // for source day: show which days it also appears on
            const alsoOnLabels = !ex._isShared && ex.sharedDays?.length
              ? ex.sharedDays.map(di => days[di]?.label).filter(Boolean).join(", ")
              : null;
            // for injected day: show which day it comes from
            const sourceDayLabel = ex._isShared ? days[ex._sourceDay]?.label : null;
            // v43: every other day this exercise appears on, minus days it's
            // already been pushed off — offered as "I'll complete this on …"
            const home = ex._isShared ? ex._sourceDay : activeDay;
            const deferLabel = isShared
              ? [home, ...(ex.sharedDays || [])]
                  .filter((di, k, arr) => di !== activeDay && arr.indexOf(di) === k && days[di] && !isDeferredOn(ex, di, home))
                  .map(di => days[di].label).join(" or ") || null
              : null;
            return (
              <ExerciseCard key={ex.id + (ex._sourceDay ?? "")} ex={ex} ep={ep} isOverflow={isOvf} highlight={highlightExId === ex.id}
                onToggle={() => handleToggle(ex)}
                onNote={(v, sel, defer) => handleNote(ex, v, sel, defer)}
                onMoveToOverflow={() => onOverflowChange([...overflow, { ...ex, fromDay: activeDay, fromWeek: activeWeekIdx }])}
                onRestoreDay={() => onOverflowChange(overflow.filter(e => e.id !== ex.id))}
                onEdit={(updated) => onEditExercise(isOvf ? "overflow" : `w${activeWeekIdx}_d${activeDay}`, updated)}
                isShared={isShared}
                sourceDayLabel={sourceDayLabel}
                alsoOnLabels={alsoOnLabels}
                deferLabel={deferLabel}
                thread={msgByEx && onOpenMessages ? (msgByEx[ex.id] || { count: 0, lastCoach: null, unread: 0 }) : undefined}
                onOpenThread={() => onOpenMessages && onOpenMessages(ex.id, { name: ex.text, week: activeWeekIdx, day: isOvf ? (ex.fromDay ?? activeDay) : activeDay })}
              />
            );
          })}
        </div>

        {deferredExs.length > 0 && (
          <div style={{ marginTop: 8 }}>
            <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 6 }}>Deferred to another day</div>
            {deferredExs.map(ex => {
              const ep = getEp(ex);
              const home = ex._isShared ? ex._sourceDay : activeDay;
              const alsoOnLabels = [home, ...(ex.sharedDays || [])]
                .filter((di, k, arr) => di !== activeDay && arr.indexOf(di) === k && days[di] && !isDeferredOn(ex, di, home))
                .map(di => days[di].label).join(" or ");
              return (
                <div key={ex.id + (ex._sourceDay ?? "")} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", background: "rgba(91,127,166,0.06)", border: `1px solid rgba(91,127,166,0.2)`, borderRadius: 8, marginBottom: 4 }}>
                  <div style={{ flex: 1, fontSize: 13, color: C.muted, textDecoration: "line-through" }}>{ex.text}</div>
                  <span style={{ ...mono, fontSize: 10, color: C.purple }}>→ {alsoOnLabels}</span>
                  <button onClick={() => handleNote(ex, ep.note || "", ep.selectedOption, true)}
                    style={{ ...mono, fontSize: 10, padding: "4px 10px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer", whiteSpace: "nowrap" }}>Undo</button>
                </div>
              );
            })}
          </div>
        )}

        {!isOvf && doneCount === totalCount && totalCount > 0 && (
          <div style={{ textAlign: "center", marginTop: 28, padding: "20px", background: "rgba(61,158,122,0.07)", border: "1px solid rgba(61,158,122,0.25)", borderRadius: 10 }}>
            <div style={{ ...bebas, fontSize: 26, color: "#2aaa5e", letterSpacing: 1 }}>Day Complete 🎉</div>
            <div style={{ ...mono, fontSize: 12, color: C.muted, marginTop: 4 }}>Nice work. Rest up.</div>
          </div>
        )}
        </>}
      </div>
      {showTimer && <TimerModal onClose={() => setShowTimer(false)} />}
      </>
    </div>
  );
}

// ── LOGIN ─────────────────────────────────────────────────────────────────────

// ── ADD TO HOME SCREEN PROMPT (athlete side) ─────────────────────────────────
// Athletes who open the app in a browser tab (not the home-screen app) get a
// one-time sheet with steps to save it to their home screen, fitted to their
// phone and browser. "Not now" hides it for 7 days; "I've added it" hides it
// for good in that browser. Never shown in the coach view, the coach's athlete
// preview, on desktop, or inside the installed app. Add ?installhelp to the
// URL to see it anyway (ignores dismissals and desktop) for checking.
let _deferredInstallPrompt = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); _deferredInstallPrompt = e; window.dispatchEvent(new Event("rp-installprompt")); });
  window.addEventListener("appinstalled", () => { _deferredInstallPrompt = null; try { localStorage.setItem("rp_a2hs_done", "1"); } catch (_) {} });
}
function isStandaloneApp() {
  try {
    if (window.matchMedia) {
      for (const m of ["standalone", "fullscreen", "minimal-ui", "window-controls-overlay"]) {
        if (window.matchMedia(`(display-mode: ${m})`).matches) return true;
      }
    }
  } catch (_) {}
  if (window.navigator.standalone === true) return true; // iOS home-screen app
  if ((document.referrer || "").startsWith("android-app://")) return true;
  return false;
}
function detectInstallEnv() {
  const ua = navigator.userAgent || "";
  const iPadOS = /Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1;
  const ios = /iPhone|iPad|iPod/.test(ua) || iPadOS;
  const android = /Android/i.test(ua);
  const inApp = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Line\/|Snapchat|TikTok|musical_ly|BytedanceWebview|LinkedInApp|Twitter|WhatsApp|GSA\//i.test(ua) || (android && /; wv\)/.test(ua));
  const iosSafari = ios && !inApp && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|YaBrowser/.test(ua);
  const samsung = android && /SamsungBrowser/.test(ua);
  const firefox = /Firefox|FxiOS/.test(ua);
  return { ios, android, inApp, iosSafari, samsung, firefox, mobile: ios || android };
}
const A2HS_SNOOZE_DAYS = 7;
function installHelpForced() {
  try { return new URLSearchParams(window.location.search).has("installhelp"); } catch (_) { return false; }
}
function shouldOfferInstall() {
  if (typeof window === "undefined") return false;
  if (installHelpForced()) return true;
  if (isStandaloneApp()) return false;
  if (!detectInstallEnv().mobile) return false;
  try {
    if (localStorage.getItem("rp_a2hs_done") === "1") return false;
    const until = Number(localStorage.getItem("rp_a2hs_snooze") || 0);
    if (until && Date.now() < until) return false;
  } catch (_) {}
  return true;
}

function ShareGlyph() {
  return (
    <svg width="14" height="16" viewBox="0 0 14 18" style={{ verticalAlign: "-2px", margin: "0 2px" }} aria-label="Share">
      <path d="M7 1v10M3.5 4.5L7 1l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4.5 7.5H2.5a1 1 0 0 0-1 1v7.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V8.5a1 1 0 0 0-1-1h-2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function InstallPrompt({ hidden = false }) {
  const [open, setOpen] = useState(false);
  const [canPrompt, setCanPrompt] = useState(() => !!_deferredInstallPrompt);
  const env = React.useMemo(() => (typeof window !== "undefined" ? detectInstallEnv() : {}), []);

  useEffect(() => {
    if (!shouldOfferInstall()) return;
    const t = setTimeout(() => setOpen(true), installHelpForced() ? 300 : 2500);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const onAvail = () => setCanPrompt(!!_deferredInstallPrompt);
    const onInstalled = () => setOpen(false);
    window.addEventListener("rp-installprompt", onAvail);
    window.addEventListener("appinstalled", onInstalled);
    let mq;
    try { mq = window.matchMedia("(display-mode: standalone)"); mq.addEventListener?.("change", onInstalled); } catch (_) {}
    return () => {
      window.removeEventListener("rp-installprompt", onAvail);
      window.removeEventListener("appinstalled", onInstalled);
      try { mq?.removeEventListener?.("change", onInstalled); } catch (_) {}
    };
  }, []);

  if (!open || hidden) return null;

  const snooze = () => {
    try { localStorage.setItem("rp_a2hs_snooze", String(Date.now() + A2HS_SNOOZE_DAYS * 86400000)); } catch (_) {}
    setOpen(false);
  };
  const done = () => {
    try { localStorage.setItem("rp_a2hs_done", "1"); } catch (_) {}
    setOpen(false);
  };
  const install = async () => {
    const p = _deferredInstallPrompt;
    if (!p) return;
    try {
      p.prompt();
      const choice = await p.userChoice;
      _deferredInstallPrompt = null;
      setCanPrompt(false);
      if (choice?.outcome === "accepted") done();
    } catch (_) {}
  };

  const B = ({ children }) => <b style={{ color: C.white, fontWeight: 700 }}>{children}</b>;
  let steps;
  let note = null;
  if (env.inApp) {
    steps = env.ios
      ? [<>Tap <B>•••</B> or the compass icon and choose <B>Open in Safari</B> (or Open in browser).</>, <>In Safari, tap <B>Share</B> <ShareGlyph />, then <B>Add to Home Screen</B>.</>]
      : [<>Tap <B>⋮</B> and choose <B>Open in Chrome</B> (or Open in browser).</>, <>In Chrome, tap <B>⋮</B>, then <B>Add to Home screen</B> or <B>Install app</B>.</>];
    note = "You're viewing this inside another app, which can't save it to your home screen.";
  } else if (env.ios) {
    steps = env.iosSafari
      ? [<>Tap the <B>Share</B> button <ShareGlyph /> in Safari's toolbar. On newer iPhones, tap <B>•••</B> first, then Share.</>,
         <>Scroll down and tap <B>Add to Home Screen</B>. If you don't see it, tap <B>More</B> or <B>View More</B>.</>,
         <>Tap <B>Add</B>. Then open Rock Point from your home screen.</>]
      : [<>Tap the <B>Share</B> button <ShareGlyph /> (in Chrome it's in the address bar).</>,
         <>Tap <B>Add to Home Screen</B>. If it isn't there, open this page in <B>Safari</B> and do it from there.</>,
         <>Then open Rock Point from your home screen.</>];
  } else if (env.samsung) {
    steps = [<>Tap the <B>☰</B> menu at the bottom.</>, <>Tap <B>Add page to</B>, then <B>Home screen</B>.</>, <>Then open Rock Point from your home screen.</>];
  } else if (env.firefox) {
    steps = [<>Tap the <B>⋮</B> menu.</>, <>Tap <B>Install</B> or <B>Add to Home screen</B>.</>, <>Then open Rock Point from your home screen.</>];
  } else {
    steps = [<>Tap the <B>⋮</B> menu at the top right.</>, <>Tap <B>Install app</B> or <B>Add to Home screen</B>.</>, <>Then open Rock Point from your home screen.</>];
  }

  return (
    <div onClick={snooze} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 9998, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div role="dialog" aria-modal="true" aria-label="Add Rock Point to your home screen" onClick={(e) => e.stopPropagation()}
        style={{ width: "100%", maxWidth: 480, background: C.gray, color: C.white, borderRadius: "16px 16px 0 0", padding: "20px 20px calc(20px + env(safe-area-inset-bottom, 0px))", boxShadow: "0 -8px 30px rgba(0,0,0,0.25)", boxSizing: "border-box" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
          <img src="/icon-192.png" alt="" width="44" height="44" style={{ borderRadius: 10, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ ...bebas, fontSize: 20, lineHeight: 1.2 }}>Add Rock Point to your home screen</div>
            <div style={{ ...mono, fontWeight: 500, fontSize: 12, color: C.muted, marginTop: 2 }}>It opens full screen like an app, one tap from your phone.</div>
          </div>
          <button type="button" onClick={snooze} aria-label="Close" style={{ background: "none", border: "none", color: C.muted, fontSize: 22, lineHeight: 1, cursor: "pointer", padding: 4, alignSelf: "flex-start" }}>×</button>
        </div>
        {note && <div style={{ ...mono, fontWeight: 500, fontSize: 12, color: C.white, background: C.gray2, borderRadius: 8, padding: "8px 10px", marginBottom: 10 }}>{note}</div>}
        {canPrompt && !env.ios ? (
          <button type="button" onClick={install} style={{ ...mono, width: "100%", fontSize: 14, padding: "13px 16px", borderRadius: 10, border: "none", background: C.orange, color: "#fff", cursor: "pointer", marginBottom: 6 }}>Install the app</button>
        ) : (
          <ol style={{ margin: "4px 0 6px", paddingLeft: 22, ...mono, fontWeight: 500, fontSize: 14, lineHeight: 1.5, color: C.muted }}>
            {steps.map((s, i) => <li key={i} style={{ marginBottom: 8 }}>{s}</li>)}
          </ol>
        )}
        {env.ios && <div style={{ ...mono, fontWeight: 500, fontSize: 12, color: C.muted, marginBottom: 12 }}>You'll sign in once more the first time you open it from your home screen.</div>}
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" onClick={snooze} style={{ ...mono, flex: 1, fontSize: 13, padding: "11px 12px", borderRadius: 10, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer" }}>Not now</button>
          <button type="button" onClick={done} style={{ ...mono, flex: 1, fontSize: 13, padding: "11px 12px", borderRadius: 10, border: `1px solid ${C.border}`, background: canPrompt && !env.ios ? "none" : C.gray2, color: C.white, cursor: "pointer" }}>I've added it</button>
        </div>
      </div>
    </div>
  );
}

function LoginScreen({ onLogin }) {
  const [tab, setTab] = useState("athlete");
  const [selectedAthlete, setSelectedAthlete] = useState("");
  const [coachName, setCoachName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [coachNames, setCoachNames] = useState([]);
  useEffect(() => {
    sb.rpc("rp_login_coach_names").then(({ data }) => { if (Array.isArray(data)) setCoachNames(data.map(r => r.name)); }).catch(() => {});
  }, []);

  const finish = (res) => {
    if (res.session) { onLogin(res.session); return; }
    setError(res.error);
  };
  const handleAthleteLogin = async () => {
    if (busy) return;
    if (!selectedAthlete.trim()) { setError("Please enter your name."); return; }
    if (!password) { setError("Please enter your password."); return; }
    setBusy(true);
    try { finish(await signInWithName("athlete", selectedAthlete.trim(), password)); }
    finally { setBusy(false); }
  };
  const handleCoachLogin = async () => {
    if (busy) return;
    if (!password) { setError("Please enter your password."); return; }
    setBusy(true);
    try { finish(await signInWithName(coachName ? "coach" : "admin", coachName, password)); }
    finally { setBusy(false); }
  };

  const inputStyle = { width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 8, padding: "14px 16px", color: C.white, fontSize: 15, outline: "none", marginBottom: 14 };

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 24, background: C.black }}>
      <div style={{ width: "100%", maxWidth: 380 }}>
        <div style={{ textAlign: "center", marginBottom: 40 }}>
          <div style={{ ...bebas, fontSize: 38, letterSpacing: 3 }}>ROCK POINT <span style={{ color: C.orange }}>COACHING</span></div>

        </div>
        <div style={{ display: "flex", background: C.gray2, borderRadius: 10, padding: 4, marginBottom: 24 }}>
          {[["athlete","Athlete"],["coach","Coach"]].map(([key,label]) => (
            <button key={key} onClick={() => { setTab(key); setPassword(""); setError(""); setSelectedAthlete(""); setCoachName(""); }}
              style={{ flex: 1, padding: "10px", borderRadius: 7, border: "none", cursor: "pointer", background: tab===key?C.gray:"transparent", color: tab===key?C.white:C.muted, fontSize: 13, fontWeight: tab===key?500:400 }}>{label}</button>
          ))}
        </div>
        <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 12, padding: 24 }}>
          {tab === "athlete" ? (
            <>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>Your Name</div>
              <input autoFocus value={selectedAthlete} onChange={e => { setSelectedAthlete(e.target.value); setError(""); }} onKeyDown={e => e.key==="Enter"&&handleAthleteLogin()} placeholder="Enter your full name..." style={{ ...inputStyle, boxSizing: "border-box" }} />
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>Password</div>
              <input type="password" value={password} onChange={e => { setPassword(e.target.value); setError(""); }} onKeyDown={e => e.key==="Enter"&&handleAthleteLogin()} placeholder="Enter your password" style={{ ...inputStyle, boxSizing: "border-box" }} />
            </>
          ) : (
            <>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>Name</div>
              <select value={coachName} onChange={e => { setCoachName(e.target.value); setError(""); }} style={{ ...inputStyle, appearance: "none", WebkitAppearance: "none", cursor: "pointer" }}>
                <option value="">— Jasper (Admin) —</option>
                {coachNames.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>Password</div>
              <input type="password" value={password} onChange={e => { setPassword(e.target.value); setError(""); }} onKeyDown={e => e.key==="Enter"&&handleCoachLogin()} placeholder="Enter password" style={inputStyle} />
            </>
          )}
          {error && <div style={{ ...mono, fontSize: 11, color: "#a05555", marginBottom: 14, padding: "8px 12px", background: "rgba(160,85,85,0.08)", borderRadius: 6 }}>{error}</div>}
          <button onClick={tab==="athlete"?handleAthleteLogin:handleCoachLogin} disabled={busy}
            style={{ width: "100%", padding: "15px", borderRadius: 8, border: "none", background: C.orange, color: "#fff", cursor: busy ? "default" : "pointer", opacity: busy ? 0.7 : 1, ...bebas, fontSize: 22, letterSpacing: 2 }}>
            {busy ? "SIGNING IN..." : tab==="athlete"?"LOG IN":"ENTER COACH VIEW"}
          </button>
        </div>
        <div style={{ textAlign: "center", marginTop: 20, ...mono, fontSize: 10, color: C.muted }}>rockpointcoaching.com</div>
      </div>
    </div>
  );
}

// ── SIMULATOR ────────────────────────────────────────────────────────────────
// Coach-only sandbox that runs the same fatigue model logic against editable
// hypothetical day data. Local-only — no DB writes. Mirrors the athlete banner
// + dashboard visual style so what the coach sees here matches what the
// athlete would see in real life.
function SimulatorPage() {
  const todayStr = localDateStr();
  // Build 7-day window: today + 6 prior. Matches the live model exactly.
  // index 0 = today, index 1 = yesterday, ..., index 6 = 6 days ago.
  const makeBlankDays = () => {
    const days = [];
    for (let i = 0; i <= 6; i++) {
      const [y, m, d] = todayStr.split("-").map(Number);
      const dt = new Date(y, m - 1, d); dt.setDate(dt.getDate() - i);
      const ds = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
      // Today defaults to synthetic-rest (load 0, sleep 0, strong N/A) just
      // like the live model's pre-logging state. Athletes can edit it.
      days.push({ date: ds, sleep: i === 0 ? 0 : 8, load: 0, strong: null, strong_na: true });
    }
    return days;
  };
  // Persist between sessions. Bumped key suffix because the shape changed
  // (today row added, oldest day removed).
  const STORAGE_KEY = "rp_simulator_v2";
  const [tier, setTier] = useState(() => {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY))?.tier || DEFAULT_VOLUME_TIER; } catch { return DEFAULT_VOLUME_TIER; }
  });
  const [days, setDays] = useState(() => {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY))?.days || makeBlankDays(); } catch { return makeBlankDays(); }
  });
  React.useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ tier, days })); } catch {}
  }, [tier, days]);
  const reset = () => { setDays(makeBlankDays()); setTier(DEFAULT_VOLUME_TIER); };
  const updateDay = (idx, patch) => setDays(prev => prev.map((d, i) => i === idx ? { ...d, ...patch } : d));

  // ── Replicates computeRec exactly. Keep in sync. ─────────────────────────
  const volumeCoeff = (() => {
    const t = VOLUME_TIERS.find(x => x.id === tier);
    return t ? t.multiplier : 1.0;
  })();
  const computeRec = (windowLogs) => {
    if (windowLogs.length < 3) return null;
    const signals = [];
    const REST = (s, meta) => ({ label: "Rest", color: "#c0392b", bg: "rgba(192,57,43,0.08)", signals: s, meta });
    const LIGHT = (s, meta) => ({ label: "Train Light", color: C.orange, bg: "rgba(224,122,58,0.08)", signals: s, meta });
    const LIGHT_OR_REST = (s, meta) => ({ label: "Train Light or Rest", color: C.orange, bg: "rgba(224,122,58,0.08)", signals: s, meta });
    const TRAIN = (s, meta) => ({ label: "Train", color: "#3d9e7a", bg: "rgba(61,158,122,0.08)", signals: s, meta });

    // Matches the live model. windowLogs[0] = today (synthetic-rest if unlogged).
    // Prior days (yesterday onward) start at index 1.
    const prior = windowLogs.slice(1);
    const recent7 = windowLogs.slice(0, 7);
    const avgSleep = recent7.reduce((s, l) => s + (l.sleep || 0), 0) / recent7.length;
    const weekLoad = recent7.reduce((s, l) => s + (l.load || 0), 0);
    const last3 = windowLogs.slice(0, 3);
    const strongLogs = last3.filter(l => l.strong != null);
    const avgStrong = strongLogs.length >= 2 ? strongLogs.reduce((s, l) => s + l.strong, 0) / strongLogs.length : null;
    const ratedAll = recent7.filter(l => l.strong != null);
    // Recency guard: strong=0 only fires if the most recent training day
    // is within 2 positions of yesterday (at most 1 rest day since last session).
    const recentEnoughTraining = (() => {
      for (let i = 0; i < Math.min(2, prior.length); i++) {
        if ((prior[i]?.load ?? 0) > 0 && prior[i]?.strong != null) return prior[i];
      }
      return null;
    })();
    const mostRecentStrong = recentEnoughTraining ? recentEnoughTraining.strong : null;
    const recentStrongZero = mostRecentStrong === 0;
    const priorTraining = prior.filter(l => (l.load ?? 0) > 0 && l.strong != null);
    const twoConsecStrongZero = priorTraining.length >= 2 && priorTraining[0].strong === 0 && priorTraining[1].strong === 0;
    // fiveStrongDays: 5 most-recent training-day strong=2 within all simulator days
    const simTrainingLogs = days.filter(l => (l.load ?? 0) > 0 && l.strong != null);
    const fiveStrongTrainingRatings = simTrainingLogs.slice(0, 5).map(l => l.strong);
    const fiveStrongDays = fiveStrongTrainingRatings.length === 5 && fiveStrongTrainingRatings.every(s => s === 2);
    const fourStrongDays = fiveStrongDays; // alias
    const recentStrongRatings = ratedAll.slice(0, 5).map(l => l.strong);
    const twoStrongTwos = recentStrongRatings.length >= 2 && recentStrongRatings[0] === 2 && recentStrongRatings[1] === 2;
    const capacity = avgSleep * volumeCoeff;
    const overLoadCap = weekLoad > capacity;
    const lowSleep = avgSleep < 6.5;
    const lowStrong = avgStrong !== null && avgStrong < 1.0;
    const redCount = [fourStrongDays, lowSleep, lowStrong].filter(Boolean).length;
    const lastNightSleep = (windowLogs[0]?.sleep != null && !windowLogs[0]?._synthetic)
      ? windowLogs[0].sleep
      : prior[0]?.sleep ?? null;
    const sleptUnder6 = lastNightSleep !== null && lastNightSleep < 6;

    // cumulative load walking back from yesterday, broken by a rest day
    let cumLoad = 0;
    for (let i = 0; i < prior.length; i++) {
      const ld = prior[i]?.load ?? 0;
      if (ld === 0) break;
      cumLoad += ld;
      if (cumLoad >= 4) break;
    }
    const overCumLoad = cumLoad >= 4;

    const priorLoads = prior.slice(0, 2).map(l => l.load ?? 0);
    const twoAdjacentHard = priorLoads.length === 2 && priorLoads[0] >= 2 && priorLoads[1] >= 2;
    const wellSlept = avgSleep > 8 && (lastNightSleep !== null && lastNightSleep >= 8);

    const meta = { avgSleep, weekLoad, capacity, avgStrong, fourStrongDays, fiveStrongDays, lowSleep, lowStrong, overLoadCap, sleptUnder6, cumLoad, recentStrongZero };

    const tag = (recFn, key) => ({ ...recFn(signals, meta), reasonKey: key });
    if (sleptUnder6) { signals.push("Last night sleep < 6h (hard override)"); return tag(REST, "sleptUnder6"); }
    if (fiveStrongDays) { signals.push("5 consecutive strong=2 training days → Rest + tier-up"); return tag(REST, "fiveStrongDays"); }
    if (twoConsecStrongZero) { signals.push("Two consecutive strong=0 training days → Rest"); return tag(REST, "recentStrongZero"); }
    if (recentStrongZero) {
      if (lastNightSleep !== null && lastNightSleep >= 8) { signals.push("strong=0 but slept >= 8h → Train Light"); return tag(LIGHT, "recentStrongZero"); }
      signals.push("Most recent strong rating = 0 (felt weak) → Rest"); return tag(REST, "recentStrongZero");
    }
    if (overCumLoad) { signals.push(`Cumulative load ${cumLoad} >= 4 uninterrupted by rest → Rest`); return tag(REST, "overCumLoad"); }
    if (twoAdjacentHard) {
      if (wellSlept && twoStrongTwos) { signals.push("Two adjacent load>=2 BUT well-slept + two strong=2 → Train Light or Rest"); return tag(LIGHT_OR_REST, "twoAdjacentHardSoftened"); }
      signals.push("Two adjacent days load >= 2 → Rest");
      return tag(REST, "twoAdjacentHard");
    }
    if (overLoadCap) { signals.push(`overLoadCap: weekLoad ${weekLoad} >= capacity ${capacity.toFixed(2)}`); return tag(REST, "overLoadCap"); }
    if (lowStrong) signals.push(`lowStrong: avgStrong ${avgStrong?.toFixed(2)} < 1.0 (red)`);
    if (fourStrongDays) signals.push("fourStrongDays: 4 most-recent ratings all = 2 (red)");
    if (lowSleep) signals.push(`lowSleep: avgSleep ${avgSleep.toFixed(2)} < 6.5 (red)`);
    if (redCount >= 2) {
      signals.push(`${redCount} red signals → Rest`);
      if (lowSleep && lowStrong && fourStrongDays) return tag(REST, "reds_all_three");
      if (lowSleep && lowStrong) return tag(REST, "reds_lowSleep_lowStrong");
      if (lowSleep && fourStrongDays) return tag(REST, "reds_lowSleep_fourStrongDays");
      if (lowStrong && fourStrongDays) return tag(REST, "reds_lowStrong_fourStrongDays");
      return tag(REST, "reds_lowSleep_lowStrong");
    }
    if (redCount >= 1) {
      signals.push(`${redCount} red signal → Train Light`);
      if (lowSleep) return tag(LIGHT, "lowSleep_only");
      if (lowStrong) return tag(LIGHT, "lowStrong_only");
      if (fourStrongDays) return tag(LIGHT, "fourStrongDays_only");
      return tag(LIGHT, "lowSleep_only");
    }
    signals.push("No signals fired → Train");
    return tag(TRAIN, "none");
  };

  // For the rec, today (index 0) is treated as synthetic-rest so logging
  // a session today doesn't retroactively change today's recommendation.
  const daysForRec = [{ ...days[0], load: 0, strong: null, strong_na: true }, ...days.slice(1)];
  const rec = computeRec(daysForRec);
  // Tomorrow's rec: shift the window forward by one day. Tomorrow becomes
  // index 0 (synthetic-rest), today shifts to index 1, etc. Last (6 days ago)
  // rolls off the back.
  const tomorrowWindow = [{ sleep: 0, load: 0, strong: null, strong_na: true }, ...days.slice(0, 6)];
  const tomorrowRec = computeRec(tomorrowWindow);

  const dashSleep = days.reduce((s, l) => s + (l.sleep || 0), 0) / days.length;
  const dashLoad = days.reduce((s, l) => s + (l.load || 0), 0);
  const simCapacity = dashSleep * volumeCoeff;
  const dashLoadPct = simCapacity > 0 ? Math.round((dashLoad / simCapacity) * 100) : 0;
  const dashStrongRatings = days.filter(l => l.strong != null).map(l => l.strong);
  let dashStrongLabel = "—";
  if (dashStrongRatings.length > 0) {
    const avg = dashStrongRatings.reduce((s, v) => s + v, 0) / dashStrongRatings.length;
    if (avg < 1) dashStrongLabel = "Fatigued";
    else if (avg === 1) dashStrongLabel = "Normal";
    else if (avg < 2) dashStrongLabel = "Pretty Good";
    else dashStrongLabel = "Great";
  }

  return (
    <div style={{ maxWidth: 700, margin: "0 auto", padding: "32px 20px", width: "100%" }}>
      <div style={{ ...bebas, fontSize: 32, letterSpacing: 1, marginBottom: 6 }}>Simulator</div>
      <div style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 24, lineHeight: 1.6 }}>
        Test the fatigue model with hypothetical day data. Local-only — nothing here is saved to the database. Edit any day below; the banner above mirrors what the athlete sees.
      </div>

      {/* Volume tier + Reset */}
      <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 20, flexWrap: "wrap" }}>
        <div>
          <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4 }}>Volume Tier</div>
          <select value={tier} onChange={e => setTier(e.target.value)}
            style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "8px 12px", color: C.white, fontSize: 13, outline: "none" }}>
            {VOLUME_TIERS.map(t => <option key={t.id} value={t.id}>{t.label} ({t.multiplier}×)</option>)}
          </select>
        </div>
        <button onClick={reset} style={{ ...mono, fontSize: 10, padding: "8px 14px", borderRadius: 6, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer", marginTop: 16 }}>Reset</button>
      </div>

      {/* Banner at top — today's rec + dashboard */}
      {rec && (
        <div style={{ background: rec.bg, border: `1px solid ${rec.color}55`, borderRadius: 12, padding: "20px 22px", marginBottom: 12 }}>
          <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 4, letterSpacing: 1 }}>TODAY · RECOMMENDED</div>
          <div style={{ ...bebas, fontSize: 38, letterSpacing: 1, color: rec.color, marginBottom: 8 }}>{rec.label}</div>
          {rec.reasonKey && REASON_TEXT[rec.reasonKey] && (
            <div style={{ fontSize: 13, color: C.white, lineHeight: 1.55, padding: "10px 12px", background: `${rec.color}10`, borderRadius: 6, borderLeft: `2px solid ${rec.color}`, marginBottom: 12 }}>
              {REASON_TEXT[rec.reasonKey]}
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, paddingTop: 10, borderTop: `1px solid ${rec.color}22` }}>
            <div>
              <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 2 }}>SLEEP</div>
              <div style={{ fontSize: 14, color: C.white, fontWeight: 500 }}>{dashSleep.toFixed(1)}h</div>
            </div>
            <div>
              <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 2 }}>LOAD</div>
              <div style={{ fontSize: 14, color: C.white, fontWeight: 500 }}>{dashLoadPct}%</div>
            </div>
            <div>
              <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 2 }}>STRENGTH</div>
              <div style={{ fontSize: 14, color: C.white, fontWeight: 500 }}>{dashStrongLabel}</div>
            </div>
          </div>
        </div>
      )}

      {/* Tomorrow rec */}
      {tomorrowRec && (
        <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, padding: "14px 18px", marginBottom: 20, display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ ...mono, fontSize: 10, color: C.muted, letterSpacing: 1 }}>TOMORROW</div>
          <div style={{ ...mono, fontSize: 12, color: tomorrowRec.color, fontWeight: 600 }}>
            {tomorrowRec.label} (May change based on tonight's sleep)
          </div>
        </div>
      )}

      {/* Day inputs — index 0 = today */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 8, letterSpacing: 1 }}>WINDOW (today + 6 prior, newest first)</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {days.map((d, i) => {
            const label = i === 0 ? "Today" : i === 1 ? "Yesterday" : `${i} days ago`;
            const isToday = i === 0;
            return (
              <div key={i} style={{ background: isToday ? "rgba(224,122,58,0.05)" : C.gray, border: `1px solid ${isToday ? C.orange : C.border}55`, borderRadius: 8, padding: "10px 14px", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ ...mono, fontSize: 10, color: isToday ? C.orange : C.muted, minWidth: 90, fontWeight: isToday ? 600 : 400 }}>{label}</div>
                <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ ...mono, fontSize: 10, color: C.muted }}>SLEEP</span>
                  <select value={d.sleep} onChange={e => updateDay(i, { sleep: parseFloat(e.target.value) })}
                    style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 4, padding: "5px 8px", color: C.white, fontSize: 13, outline: "none" }}>
                    {[0,4,4.5,5,5.5,6,6.5,7,7.5,8,8.5,9,9.5,10].map(v => <option key={v} value={v}>{v}h</option>)}
                  </select>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ ...mono, fontSize: 10, color: C.muted }}>LOAD</span>
                  <select value={d.load} onChange={e => updateDay(i, { load: parseInt(e.target.value) })}
                    style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 4, padding: "5px 8px", color: C.white, fontSize: 13, outline: "none" }}>
                    {[0, 1, 2, 3, 4].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ ...mono, fontSize: 10, color: C.muted }}>STRONG</span>
                  <select value={d.strong_na ? "na" : String(d.strong)} onChange={e => {
                      const v = e.target.value;
                      if (v === "na") updateDay(i, { strong: null, strong_na: true });
                      else updateDay(i, { strong: parseInt(v), strong_na: false });
                    }}
                    style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 4, padding: "5px 8px", color: C.white, fontSize: 13, outline: "none" }}>
                    <option value="na">N/A</option>
                    <option value="0">0 (weak)</option>
                    <option value="1">1 (normal)</option>
                    <option value="2">2 (great)</option>
                  </select>
                </label>
              </div>
            );
          })}
        </div>
      </div>

      {/* Diagnostic readout */}
      {rec && (
        <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "14px 16px" }}>
          <div style={{ ...mono, fontSize: 10, color: C.muted, letterSpacing: 1, marginBottom: 8 }}>SIGNALS (TODAY)</div>
          <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.7 }}>
            {rec.signals.length === 0 && <div>(no signal trace)</div>}
            {rec.signals.map((s, i) => <div key={i}>· {s}</div>)}
          </div>
          {rec.meta && (
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.border}` }}>
              <div style={{ ...mono, fontSize: 10, color: C.muted, letterSpacing: 1, marginBottom: 8 }}>MATH</div>
              <div style={{ ...mono, fontSize: 11, color: C.white, lineHeight: 1.7 }}>
                <div>avgSleep = {rec.meta.avgSleep.toFixed(2)}h</div>
                <div>weekLoad = {rec.meta.weekLoad}</div>
                <div>capacity = avgSleep × {volumeCoeff.toFixed(3)} = {rec.meta.capacity.toFixed(2)}</div>
                <div>weekLoad / capacity = {(rec.meta.weekLoad / rec.meta.capacity).toFixed(3)}</div>
                <div>avgStrong (last 3 days) = {rec.meta.avgStrong !== null ? rec.meta.avgStrong.toFixed(2) : "n/a (need 2+ ratings)"}</div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── ATHLETE LOGS PAGE ─────────────────────────────────────────────────────────
// ── COACH CALENDAR (v-cal) ───────────────────────────────────────────────────
// Month view across all athletes, built only from plan data already stored:
//   • Plan ends: day after the last PUBLISHED week runs out. Red ≤7 days,
//     amber ≤14 days from today.
//   • Block starts: the plan's first week, and any published week whose label
//     ends in "1" (e.g. "Max Strength 1", "Base Week 1"), skipping deloads.
//     (v46: the first week used to be skipped, so a brand-new one-week plan
//     showed no start at all.)
//   • Deloads: weeks whose label contains "deload", shaded.
// Week dates come from the pinned week (currentWeekOverride) when it has a
// date, else from blockStart. Athletes with neither can't be dated and are
// listed under the grid.
// plan.calendarEnd ("YYYY-MM-DD", optional) overrides the computed plan end.
// Set or cleared from the "This month" list; stored inside the plan JSON.
// Ends set in code (Dec 2026, Jasper's call): used when the plan has no
// calendarEnd of its own. Editing the date in the calendar replaces it.
// Coach calendar: the admin account sees every coach's athletes elsewhere, but the
// calendar only shows the admin's own roster (coach_id "admin" or unassigned).
// These ids are test, sample or old rows kept out of the calendar.
const CALENDAR_HIDDEN_IDS = new Set(["a1", "a2", "a3", "test001", "bzmmql6", "3c1r1vn", "wxf9lhl"]);
// Plans not yet written: a start / due date to show until weeks are published.
// plan.calendarStart (if set) wins over these defaults.
const CALENDAR_START_DEFAULTS = {};
// Coach's own calendar markers (the + button). Stored as JSON in coach_notes under
// "<coachKey>:calendar-markers", so no new table. Used until the first save:
const DEFAULT_CALENDAR_MARKERS = [
  { id: "gabe-sampliner-start", date: "2026-12-08", text: "Gabe Sampliner: base plan starts (plan due)" },
];
const calendarMarkersKey = k => `${k}:calendar-markers`;
// v50: which athletes count as the admin's own. Default: coach_id "admin".
// The admin can tick athletes in or out ("Choose my athletes"); those choices
// are kept as overrides in coach_notes "<coachKey>:my-athletes" =
// {add:[ids], remove:[ids]}, so coach assignments never change.
const isAdminOwnAthlete = a => a.coach_id === "admin";
const myAthletesKey = k => `${k}:my-athletes`;
function makeIsMine(ov) {
  const add = new Set(ov?.add || []), remove = new Set(ov?.remove || []);
  return a => add.has(a.id) || (!remove.has(a.id) && isAdminOwnAthlete(a));
}
async function dbGetMyAthletes(coachKey) {
  const { data, error } = await sb.from('coach_notes').select('body').eq('coach_id', myAthletesKey(coachKey)).maybeSingle();
  if (error) throw error;
  try {
    const v = JSON.parse(data?.body || "{}");
    return { add: Array.isArray(v.add) ? v.add : [], remove: Array.isArray(v.remove) ? v.remove : [] };
  } catch (e) { return { add: [], remove: [] }; }
}
async function dbSaveMyAthletes(coachKey, ov) {
  const { error } = await sb.from('coach_notes').upsert({ coach_id: myAthletesKey(coachKey), body: JSON.stringify(ov) });
  if (error) throw error;
}
function calendarAthletesFor(athletes, isAdmin, showOthers = false, isMine = isAdminOwnAthlete) {
  if (!isAdmin) return athletes;
  return athletes.filter(a => (showOthers || isMine(a)) && !CALENDAR_HIDDEN_IDS.has(a.id));
}
const CALENDAR_END_DEFAULTS = { "6dhmy18": "2026-12-13" }; // Amelia Bowman
function planWeekStarts(plan) {
  const n = plan?.weeks?.length || 0;
  if (!n) return null;
  const ov = plan.currentWeekOverride;
  const add = (d, days) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
  if (ov && typeof ov === "object" && typeof ov.weekIdx === "number" && typeof ov.setOnDate === "string") {
    const anchor = parseLocalDate(ov.setOnDate);
    if (typeof ov.changeoverDay === "number") {
      const first = firstChangeoverAfter(anchor, ov.changeoverDay);
      return Array.from({ length: n }, (_, i) => add(first, 7 * (i - ov.weekIdx - 1)));
    }
    return Array.from({ length: n }, (_, i) => add(anchor, 7 * (i - ov.weekIdx)));
  }
  if (typeof ov === "number") return null; // legacy static pin: no dates
  if (plan.blockStart) {
    const s = parseLocalDate(plan.blockStart);
    return Array.from({ length: n }, (_, i) => add(s, 7 * i));
  }
  return null;
}

// Small "change end date" control for the calendar's month list.
function EndDateEdit({ value, custom, onSave }) {
  const [open, setOpen] = useState(false);
  const btn = { ...mono, fontSize: 10, padding: "4px 8px", borderRadius: 4, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer", flexShrink: 0 };
  if (!open) return <button onClick={() => setOpen(true)} title="Change this plan's end date on the calendar" style={btn}>✎</button>;
  return (
    <span style={{ display: "flex", gap: 4, alignItems: "center", flexShrink: 0 }}>
      <input type="date" defaultValue={value} onChange={e => { if (e.target.value) { onSave(e.target.value); setOpen(false); } }}
        style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 4, padding: "3px 6px", color: C.white, fontSize: 11 }} />
      {custom && <button onClick={() => { onSave(""); setOpen(false); }} title="Go back to the date from the plan" style={btn}>Reset</button>}
      <button onClick={() => setOpen(false)} style={btn}>✕</button>
    </span>
  );
}

// ── Season phases (v48) ──────────────────────────────────────────────────────
// A broad multi-month outline per athlete: phases (base, strength, power…) with
// start and end dates. Kept apart from the plans so no plan is ever changed:
// one JSON row in coach_notes under "<coachKey>:season-phases", shaped
//   { [athleteId]: { on: bool, phases: [{ id, type, start, end, note }] } }
// "on" = show this athlete's phases on the month calendar.
const SEASON_PHASE_TYPES = [
  { id: "base",      label: "Base",              color: "#4f9d69" },
  { id: "strength",  label: "Strength",          color: "#3f6fb5" },
  { id: "maxstr",    label: "Max strength",      color: "#27467f" },
  { id: "power",     label: "Power",             color: "#c0662b" },
  { id: "pe",        label: "Power endurance",   color: "#b8456a" },
  { id: "perf",      label: "Performance / peak", color: "#8a5bb5" },
  { id: "deload",    label: "Deload",            color: "#8fa3b3" },
  { id: "comp",      label: "Comp / trip",       color: "#c9a227" },
  { id: "rest",      label: "Rest / off",        color: "#9a9a96" },
  { id: "other",     label: "Other",             color: "#5b6b7d" },
];
const seasonType = id => SEASON_PHASE_TYPES.find(t => t.id === id) || SEASON_PHASE_TYPES[SEASON_PHASE_TYPES.length - 1];
// Bar text: the note for "Other" (it names the phase), else the type's name.
const seasonPhaseLabel = p => (p.type === "other" && (p.note || "").trim()) ? p.note.trim() : seasonType(p.type).label;
const seasonKey = k => `${k}:season-phases`;
const isDateStr = s => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
function seasonPhasesSorted(entry) {
  return (entry?.phases || []).filter(p => isDateStr(p.start) && isDateStr(p.end) && p.end >= p.start)
    .slice().sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : (a.end < b.end ? -1 : 1));
}
async function dbGetSeasons(coachKey) {
  const { data, error } = await sb.from('coach_notes').select('body').eq('coach_id', seasonKey(coachKey)).maybeSingle();
  if (error) throw error;
  if (!data?.body) return {};
  try { const v = JSON.parse(data.body); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch (e) { return {}; }
}
// Read-then-write so an edit on one device doesn't wipe another athlete's
// season saved from another device in the meantime.
async function dbSaveSeason(coachKey, athleteId, entry) {
  const all = await dbGetSeasons(coachKey);
  if (entry) all[athleteId] = entry; else delete all[athleteId];
  const { error } = await sb.from('coach_notes').upsert({ coach_id: seasonKey(coachKey), body: JSON.stringify(all) });
  if (error) throw error;
  return all;
}
const dateKey = d => d.toLocaleDateString("en-CA");
const addDaysStr = (s, n) => { const d = parseLocalDate(s); d.setDate(d.getDate() + n); return dateKey(d); };
// Lanes so overlapping phases (e.g. a comp inside a peak phase) stack instead of hiding each other.
function seasonLanes(phases) {
  const lanes = [];
  phases.forEach(p => {
    let li = lanes.findIndex(l => l[l.length - 1].end < p.start);
    if (li < 0) { lanes.push([]); li = lanes.length - 1; }
    lanes[li].push(p);
  });
  return lanes;
}
// First and last programmed day of the published plan, for the faint line under the season bars.
function planSpan(plan) {
  const pub = (plan?.published || []).slice().sort((x, y) => x - y);
  if (!plan?.weeks?.length || !pub.length) return null;
  const starts = planWeekStarts(plan);
  if (!starts) return null;
  const s = starts[pub[0]], last = starts[pub[pub.length - 1]];
  const e = isDateStr(plan.calendarEnd) ? parseLocalDate(plan.calendarEnd) : new Date(last.getFullYear(), last.getMonth(), last.getDate() + 6);
  return { start: dateKey(s), end: dateKey(e) };
}

// Sheet for one athlete's season. Works on a draft; nothing is saved until Save.
function SeasonEditor({ athlete, entry, onSave, onClose }) {
  const isMobile = useIsMobile();
  const [on, setOn] = useState(entry ? entry.on !== false : true);
  const [phases, setPhases] = useState(() => (entry?.phases || []).map(p => ({ ...p })));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const startDirty = React.useRef(JSON.stringify({ on: entry ? entry.on !== false : true, phases: entry?.phases || [] }));
  const dirty = JSON.stringify({ on, phases }) !== startDirty.current;
  const sorted = phases.slice().sort((a, b) => (a.start || "") < (b.start || "") ? -1 : 1);
  const bad = phases.filter(p => !isDateStr(p.start) || !isDateStr(p.end) || p.end < p.start);
  const nextMonday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return dateKey(d); };
  const addPhase = () => {
    const last = sorted.filter(p => isDateStr(p.end)).slice(-1)[0];
    const start = last ? addDaysStr(last.end, 1) : nextMonday();
    setPhases(ps => [...ps, { id: uid(), type: last ? "strength" : "base", start, end: addDaysStr(start, 27), note: "" }]);
  };
  const set = (id, patch) => setPhases(ps => ps.map(p => {
    if (p.id !== id) return p;
    const n = { ...p, ...patch };
    // Moving the start keeps the phase's length, so dates don't end up backwards.
    if (patch.start && isDateStr(p.start) && isDateStr(p.end) && isDateStr(patch.start)) {
      n.end = addDaysStr(patch.start, daysBetween(parseLocalDate(p.start), parseLocalDate(p.end)));
    }
    return n;
  }));
  const remove = id => setPhases(ps => ps.filter(p => p.id !== id));
  const close = () => { if (dirty && !window.confirm("Discard your changes to this season?")) return; onClose(); };
  const save = async () => {
    if (bad.length) { setErr("Each phase needs a start and an end on or after it."); return; }
    setSaving(true); setErr("");
    try {
      await onSave(phases.length ? { on, phases: sorted.map(({ id, type, start, end, note }) => ({ id, type, start, end, note: note || "" })) } : null);
      onClose();
    } catch (e) { setErr("Couldn't save. Check your connection and try again."); }
    setSaving(false);
  };
  const weeks = p => (isDateStr(p.start) && isDateStr(p.end) && p.end >= p.start) ? Math.round((daysBetween(parseLocalDate(p.start), parseLocalDate(p.end)) + 1) / 7 * 10) / 10 : null;
  const valid = sorted.filter(p => !bad.includes(p));
  const span = valid.length ? { s: parseLocalDate(valid[0].start), e: parseLocalDate(valid.reduce((m, p) => p.end > m ? p.end : m, valid[0].end)) } : null;
  const total = span ? daysBetween(span.s, span.e) + 1 : 0;
  const inp = { ...mono, fontSize: isMobile ? 16 : 13, padding: "6px 8px", borderRadius: 5, border: `1px solid ${C.border}`, background: C.gray, color: C.white, minWidth: 0 };
  const btn = { ...mono, fontSize: 12, padding: "8px 12px", borderRadius: 6, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer" };
  return ReactDOM.createPortal(
    <div onClick={close} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 9999, display: "flex", alignItems: isMobile ? "stretch" : "center", justifyContent: "center" }}>
      <div onClick={e => e.stopPropagation()} style={{ background: C.black, color: C.white, width: isMobile ? "100%" : 640, maxHeight: isMobile ? "100%" : "88vh", borderRadius: isMobile ? 0 : 10, border: isMobile ? "none" : `1px solid ${C.border}`, display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "14px 16px", borderBottom: `1px solid ${C.border}` }}>
          <div style={{ ...bebas, fontSize: isMobile ? 18 : 22 }}>Season · {athlete.name}</div>
          <button onClick={close} style={{ background: "none", border: "none", color: C.muted, fontSize: 22, cursor: "pointer", lineHeight: 1 }}>✕</button>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: 16 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 10, ...mono, fontSize: 12, marginBottom: 14, cursor: "pointer" }}>
            <input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} style={{ width: 18, height: 18 }} />
            Show this season on the month calendar
          </label>
          {span && (
            <div style={{ display: "flex", height: 18, borderRadius: 4, overflow: "hidden", marginBottom: 6, background: C.gray2, position: "relative" }}>
              {valid.map(p => {
                const left = daysBetween(span.s, parseLocalDate(p.start)) / total * 100;
                const w = (daysBetween(parseLocalDate(p.start), parseLocalDate(p.end)) + 1) / total * 100;
                return <div key={p.id} title={seasonPhaseLabel(p)} style={{ position: "absolute", left: `${left}%`, width: `${w}%`, top: 0, bottom: 0, background: seasonType(p.type).color, borderRight: `1px solid ${C.black}` }} />;
              })}
            </div>
          )}
          {span && <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 14 }}>{span.s.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} to {span.e.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} · {Math.round(total / 7)} weeks</div>}
          {sorted.length === 0 && <div style={{ ...mono, fontSize: 12, color: C.muted, marginBottom: 12 }}>No phases yet. Add the first one below.</div>}
          {sorted.map(p => (
            <div key={p.id} style={{ border: `1px solid ${C.border}`, borderLeft: `5px solid ${seasonType(p.type).color}`, borderRadius: 6, padding: 10, marginBottom: 8, background: C.gray2 }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <select value={p.type} onChange={e => set(p.id, { type: e.target.value })} style={{ ...inp, flex: isMobile ? "1 1 100%" : "0 0 170px" }}>
                  {SEASON_PHASE_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
                <input type="date" value={p.start || ""} onChange={e => set(p.id, { start: e.target.value })} style={{ ...inp, flex: 1 }} />
                <span style={{ ...mono, fontSize: 11, color: C.muted }}>to</span>
                <input type="date" value={p.end || ""} min={p.start || undefined} onChange={e => set(p.id, { end: e.target.value })} style={{ ...inp, flex: 1 }} />
                <button onClick={() => remove(p.id)} title="Remove phase" style={{ ...btn, padding: "6px 9px", color: C.muted }}>✕</button>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
                <input value={p.note || ""} onChange={e => set(p.id, { note: e.target.value })} placeholder={p.type === "other" ? "Name this phase" : "Note (optional), e.g. Youth Nationals"} style={{ ...inp, flex: 1, fontWeight: 400 }} />
                <span style={{ ...mono, fontSize: 10, color: bad.includes(p) ? "#c0392b" : C.muted, flexShrink: 0 }}>{bad.includes(p) ? "check dates" : `${weeks(p)} wk`}</span>
              </div>
            </div>
          ))}
          <button onClick={addPhase} style={{ ...btn, width: "100%", marginTop: 4, color: C.orange, borderStyle: "dashed" }}>+ Add phase</button>
          <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 12, lineHeight: 1.5 }}>Only you see this. It never changes {athlete.name.split(" ")[0]}'s plan.</div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", padding: "12px 16px", borderTop: `1px solid ${C.border}` }}>
          {err && <span style={{ ...mono, fontSize: 11, color: "#c0392b", flex: 1 }}>{err}</span>}
          {!err && <span style={{ flex: 1 }} />}
          <button onClick={close} style={btn}>Cancel</button>
          <button onClick={save} disabled={saving || !dirty} style={{ ...btn, background: dirty ? C.orange : C.gray3, border: "none", color: "#fff", fontWeight: 700 }}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Calendar's "Season" tab: athletes down the side, months across, phases as bars.
function SeasonTimeline({ athletes, plans, seasons, onEdit, cursor }) {
  const isMobile = useIsMobile();
  const [months, setMonths] = useState(() => { try { return Number(localStorage.getItem("rp_season_months")) || (window.innerWidth < 640 ? 3 : 6); } catch (e) { return 6; } });
  const pickMonths = n => { setMonths(n); try { localStorage.setItem("rp_season_months", String(n)); } catch (e) {} };
  const start = cursor;
  const end = new Date(start.getFullYear(), start.getMonth() + months, 0);
  const total = daysBetween(start, end) + 1;
  const sKey = dateKey(start), eKey = dateKey(end);
  const pct = s => daysBetween(start, parseLocalDate(s)) / total * 100;
  const clip = (s, e) => {
    if (e < sKey || s > eKey) return null;
    const cs = s < sKey ? sKey : s, ce = e > eKey ? eKey : e;
    return { left: pct(cs), width: (daysBetween(parseLocalDate(cs), parseLocalDate(ce)) + 1) / total * 100 };
  };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const todayLeft = dateKey(today) >= sKey && dateKey(today) <= eKey ? pct(dateKey(today)) : null;
  const monthTicks = Array.from({ length: months }, (_, i) => new Date(start.getFullYear(), start.getMonth() + i, 1));
  const nameW = isMobile ? 74 : 150;
  const laneH = isMobile ? 16 : 20;
  const pill = on => ({ ...mono, fontSize: 11, padding: "4px 9px", borderRadius: 12, border: `1px solid ${on ? C.orange : C.border}`, background: on ? "rgba(61,158,122,0.12)" : "none", color: on ? C.orange : C.muted, cursor: "pointer" });
  return (
    <div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
        {[3, 6, 12].map(n => <button key={n} onClick={() => pickMonths(n)} style={pill(months === n)}>{n} months</button>)}
      </div>
      <div style={{ border: `1px solid ${C.border}`, borderRadius: 8, overflow: "hidden" }}>
        <div style={{ display: "flex", borderBottom: `1px solid ${C.border}`, background: C.gray2 }}>
          <div style={{ width: nameW, flexShrink: 0 }} />
          <div style={{ flex: 1, position: "relative", height: 26 }}>
            {monthTicks.map((m, i) => (
              <div key={i} style={{ position: "absolute", left: `${pct(dateKey(m))}%`, top: 0, bottom: 0, borderLeft: i ? `1px solid ${C.border}` : "none", paddingLeft: 4, ...mono, fontSize: isMobile ? 9 : 10, color: C.muted, lineHeight: "26px", whiteSpace: "nowrap", overflow: "hidden", width: `${100 / months}%`, boxSizing: "border-box" }}>
                {m.toLocaleDateString(undefined, { month: "short" })}{m.getMonth() === 0 || i === 0 ? ` ${String(m.getFullYear()).slice(2)}` : ""}
              </div>
            ))}
          </div>
        </div>
        {athletes.map(a => {
          const entry = seasons[a.id];
          const phases = seasonPhasesSorted(entry);
          const lanes = seasonLanes(phases);
          const span = planSpan(plans[a.id]);
          const spanBox = span && clip(span.start, span.end);
          const h = Math.max(1, lanes.length) * (laneH + 3) + 12;
          const off = entry && entry.on === false;
          return (
            <div key={a.id} style={{ display: "flex", borderBottom: `1px solid ${C.border}`, minHeight: h }}>
              <button onClick={() => onEdit(a.id)} title={`Edit ${a.name}'s season`} style={{ width: nameW, flexShrink: 0, textAlign: "left", background: "none", border: "none", borderRight: `1px solid ${C.border}`, padding: isMobile ? "4px 6px" : "6px 10px", cursor: "pointer", color: C.white, fontSize: isMobile ? 11 : 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {isMobile ? a.name.split(" ")[0] : a.name}
                {off && <div style={{ ...mono, fontSize: 9, color: C.muted }}>hidden on month</div>}
              </button>
              <div onClick={() => onEdit(a.id)} style={{ flex: 1, position: "relative", cursor: "pointer", opacity: off ? 0.55 : 1 }}>
                {monthTicks.slice(1).map((m, i) => <div key={i} style={{ position: "absolute", left: `${pct(dateKey(m))}%`, top: 0, bottom: 0, borderLeft: `1px solid ${C.border}` }} />)}
                {todayLeft != null && <div style={{ position: "absolute", left: `${todayLeft}%`, top: 0, bottom: 0, borderLeft: `2px solid ${C.orange}`, opacity: 0.7 }} />}
                {spanBox && <div title={`Written plan: ${span.start} to ${span.end}`} style={{ position: "absolute", left: `${spanBox.left}%`, width: `${spanBox.width}%`, bottom: 2, height: 3, borderRadius: 2, background: C.muted, opacity: 0.6 }} />}
                {lanes.map((lane, li) => lane.map(p => {
                  const box = clip(p.start, p.end);
                  if (!box) return null;
                  return (
                    <div key={p.id} title={`${seasonPhaseLabel(p)}${p.note && p.type !== "other" ? ` (${p.note})` : ""}: ${p.start} to ${p.end}`}
                      style={{ position: "absolute", left: `${box.left}%`, width: `${box.width}%`, top: 5 + li * (laneH + 3), height: laneH, background: seasonType(p.type).color, borderRadius: 3, borderRight: `1px solid ${C.black}`, boxSizing: "border-box", ...mono, fontSize: isMobile ? 8 : 10, color: "#fff", lineHeight: `${laneH}px`, padding: "0 4px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {seasonPhaseLabel(p)}
                    </div>
                  );
                }))}
                {!phases.length && <div style={{ ...mono, fontSize: 11, color: C.muted, padding: "0 8px", lineHeight: `${h}px` }}>+ Add season</div>}
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10, ...mono, fontSize: 10, color: C.muted }}>
        {SEASON_PHASE_TYPES.map(t => <span key={t.id}><span style={{ color: t.color }}>■</span> {t.label}</span>)}
        <span><span style={{ color: C.muted }}>▬</span> written plan</span>
      </div>
    </div>
  );
}

function CoachCalendarPage({ athletes, plans, onOpenAthlete, onPlanChange, coachKey = "admin", seasons = {}, onEditSeason, showOthers = false, onToggleOthers, otherCount = 0 }) {
  const isMobile = useIsMobile();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const key = d => d.toLocaleDateString("en-CA");
  // v48: Month grid or Season timeline; "Phases" overlays season phases on the grid. Remembered per device.
  const [view, setView] = useState(() => { try { return localStorage.getItem("rp_cal_view") === "season" ? "season" : "month"; } catch (e) { return "month"; } });
  const pickView = v => { setView(v); try { localStorage.setItem("rp_cal_view", v); } catch (e) {} };
  const [showPhases, setShowPhases] = useState(() => { try { return localStorage.getItem("rp_cal_phases") === "1"; } catch (e) { return false; } });
  const togglePhases = () => setShowPhases(v => { try { localStorage.setItem("rp_cal_phases", v ? "0" : "1"); } catch (e) {} return !v; });
  // Coach's own markers.
  const [markers, setMarkers] = useState(null);
  const [adding, setAdding] = useState(false);
  const [newDate, setNewDate] = useState(() => key(today));
  const [newText, setNewText] = useState("");
  useEffect(() => {
    let alive = true;
    dbGetCoachNote(calendarMarkersKey(coachKey)).then(body => {
      if (!alive) return;
      if (!body) { setMarkers(DEFAULT_CALENDAR_MARKERS); return; }
      try { const v = JSON.parse(body); setMarkers(Array.isArray(v) ? v : []); } catch (e) { setMarkers([]); }
    });
    return () => { alive = false; };
  }, [coachKey]);
  const saveMarkers = next => { setMarkers(next); dbSaveCoachNote(calendarMarkersKey(coachKey), JSON.stringify(next)); };
  const addMarker = () => {
    const text = newText.trim();
    if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(newDate)) return;
    saveMarkers([...(markers || []), { id: uid(), date: newDate, text }]);
    setNewText(""); setAdding(false);
  };
  const removeMarker = id => saveMarkers((markers || []).filter(m => m.id !== id));
  const add = (d, days) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

  const { byDay, deloadByDay, undated } = React.useMemo(() => {
    const byDay = {}, deloadByDay = {}, undated = [];
    const push = (m, k, v) => { (m[k] = m[k] || []).push(v); };
    athletes.forEach(a => {
      const plan = plans[a.id];
      const pub = (plan?.published || []).slice().sort((x, y) => x - y);
      if (!plan?.weeks?.length || !pub.length) {
        const s0 = plan?.calendarStart || CALENDAR_START_DEFAULTS[a.id] || "";
        if (/^\d{4}-\d{2}-\d{2}$/.test(s0)) push(byDay, s0, { kind: "due", a });
        return;
      }
      const starts = planWeekStarts(plan);
      const endStr = plan.calendarEnd != null ? plan.calendarEnd : (CALENDAR_END_DEFAULTS[a.id] || "");
      const custom = /^\d{4}-\d{2}-\d{2}$/.test(endStr) ? parseLocalDate(endStr) : null;
      if (!starts && !custom) { undated.push(a); return; }
      const lastIdx = pub[pub.length - 1];
      const end = custom || add(starts[lastIdx], 6);
      const daysLeft = daysBetween(today, end);
      push(byDay, key(end), { kind: "end", a, daysLeft, custom: !!custom });
      if (!starts) return;
      pub.forEach(i => {
        const label = String(plan.weeks[i]?.label || "").trim();
        if (/deload/i.test(label)) {
          for (let d = 0; d < 7; d++) push(deloadByDay, key(add(starts[i], d)), a);
        } else if (i === 0 || /(^|\D)1$/.test(label)) {
          push(byDay, key(starts[i]), { kind: "start", a, label });
        }
      });
    });
    (markers || []).forEach(m => { if (/^\d{4}-\d{2}-\d{2}$/.test(m.date || "")) push(byDay, m.date, { kind: "marker", m, a: { id: m.id, name: m.text || "" } }); });
    return { byDay, deloadByDay, undated };
  }, [athletes, plans, markers]);
  // Season phases by day, for athletes whose season is switched on.
  const seasonAthletes = athletes.filter(a => seasons[a.id] && seasons[a.id].on !== false && seasonPhasesSorted(seasons[a.id]).length);
  const phaseOn = (a, k) => seasonPhasesSorted(seasons[a.id]).filter(p => p.start <= k && p.end >= k);

  // Grid: weeks start Monday.
  const first = cursor;
  const lead = (first.getDay() + 6) % 7;
  const gridStart = add(first, -lead);
  const dim = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells = Math.ceil((lead + dim) / 7) * 7;
  const days = Array.from({ length: cells }, (_, i) => add(gridStart, i));
  const monthLabel = first.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const viewPill = on => ({ ...mono, fontSize: 11, padding: "5px 11px", borderRadius: 14, border: `1px solid ${on ? C.orange : C.border}`, background: on ? "rgba(61,158,122,0.12)" : "none", color: on ? C.orange : C.muted, cursor: "pointer" });

  const endColor = n => n < 0 ? C.gray3 : n <= 7 ? "#c0392b" : n <= 14 ? "#b07d2b" : C.orange;
  const DUE_COLOR = "#2e8b6e";
  const MARKER_COLOR = "#5b6b7d";
  const evColor = ev => ev.kind === "end" ? endColor(ev.daysLeft) : ev.kind === "due" ? DUE_COLOR : ev.kind === "marker" ? MARKER_COLOR : C.purple;
  const evText = ev => ev.kind === "end" ? `${ev.a.name}: ${ev.custom ? "plan ends (set by you)" : "last programmed day"}`
    : ev.kind === "due" ? `${ev.a.name}: new plan starts (plan due)`
    : ev.kind === "marker" ? ev.m.text
    : `${ev.a.name}: ${ev.label} starts`;
  const openEv = ev => { if (ev.kind !== "marker") onOpenAthlete(ev.a.id); };
  const chip = (ev, i) => {
    const isEnd = ev.kind === "end";
    const bg = evColor(ev);
    const fn = ev.a.name.split(" ")[0];
    const text = isEnd ? `${fn} ends` : ev.kind === "due" ? `${fn} starts` : ev.kind === "marker" ? ev.m.text : `${fn}: ${ev.label}`;
    return (
      <button key={i} onClick={() => openEv(ev)} title={evText(ev)}
        style={{ ...mono, display: "block", width: "100%", textAlign: "left", fontSize: isMobile ? 8 : 10, lineHeight: 1.3, padding: isMobile ? "1px 3px" : "2px 5px", marginTop: 2, borderRadius: 3, border: "none", background: bg, color: isEnd && ev.daysLeft < 0 ? C.muted : "#fff", cursor: ev.kind === "marker" ? "default" : "pointer", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {isEnd ? "⏹ " : ev.kind === "due" ? "✚ " : ev.kind === "marker" ? "● " : "▶ "}{text}
      </button>
    );
  };

  // Month agenda (easier to read on a phone than the grid).
  const agenda = days.filter(d => d.getMonth() === first.getMonth()).flatMap(d => (byDay[key(d)] || []).map(ev => ({ d, ev })));
  const navBtn = { ...mono, fontSize: 12, padding: "6px 10px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer" };

  return (
    <div style={{ padding: isMobile ? "14px 10px 40px" : "24px 28px 60px", maxWidth: 1100 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
        <div style={{ ...bebas, fontSize: isMobile ? 20 : 26, color: C.white }}>{monthLabel}</div>
        <div style={{ display: "flex", gap: 6 }}>
          <button style={navBtn} onClick={() => setCursor(c => new Date(c.getFullYear(), c.getMonth() - 1, 1))}>‹</button>
          <button style={navBtn} onClick={() => setCursor(new Date(today.getFullYear(), today.getMonth(), 1))}>Today</button>
          <button style={navBtn} onClick={() => setCursor(c => new Date(c.getFullYear(), c.getMonth() + 1, 1))}>›</button>
          <button style={{ ...navBtn, background: C.orange, border: "none", color: "#fff", fontWeight: 700 }} title="Add a marker" onClick={() => setAdding(v => !v)}>+</button>
        </div>
      </div>
      {adding && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 12, padding: 10, border: `1px solid ${C.border}`, borderRadius: 8, background: C.gray2 }}>
          <input type="date" value={newDate} onChange={e => setNewDate(e.target.value)}
            style={{ ...mono, fontSize: 13, padding: "6px 8px", borderRadius: 5, border: `1px solid ${C.border}`, background: C.gray, color: C.white }} />
          <input autoFocus value={newText} onChange={e => setNewText(e.target.value)} onKeyDown={e => e.key === "Enter" && addMarker()} placeholder="What's happening (e.g. Ice Fest)"
            style={{ flex: 1, minWidth: 160, fontSize: 14, padding: "6px 8px", borderRadius: 5, border: `1px solid ${C.border}`, background: C.gray, color: C.white }} />
          <button onClick={addMarker} disabled={!newText.trim()} style={{ ...navBtn, background: newText.trim() ? C.orange : C.gray3, border: "none", color: "#fff" }}>Add</button>
          <button onClick={() => { setAdding(false); setNewText(""); }} style={navBtn}>Cancel</button>
        </div>
      )}
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
        <button onClick={() => pickView("month")} style={viewPill(view === "month")}>Month</button>
        <button onClick={() => pickView("season")} style={viewPill(view === "season")}>Season</button>
        {view === "month" && (
          <label style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: 8, ...mono, fontSize: 11, color: C.muted, cursor: "pointer" }}>
            <input type="checkbox" checked={showPhases} onChange={togglePhases} style={{ width: 16, height: 16 }} /> Phases
          </label>
        )}
        {onToggleOthers && otherCount > 0 && (
          <label title="Show athletes who belong to other coaches" style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: 8, ...mono, fontSize: 11, color: showOthers ? C.orange : C.muted, cursor: "pointer" }}>
            <input type="checkbox" checked={showOthers} onChange={onToggleOthers} style={{ width: 16, height: 16 }} /> Other coaches ({otherCount})
          </label>
        )}
      </div>
      {view === "season" ? (
        <SeasonTimeline athletes={athletes} plans={plans} seasons={seasons} cursor={cursor} onEdit={id => onEditSeason && onEditSeason(id)} />
      ) : (<>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10, ...mono, fontSize: 10, color: C.muted }}>
        <span><span style={{ color: "#c0392b" }}>■</span> ends ≤7 days</span>
        <span><span style={{ color: "#b07d2b" }}>■</span> ends ≤14 days</span>
        <span><span style={{ color: C.purple }}>■</span> block starts</span>
        <span><span style={{ color: "#2e8b6e" }}>■</span> new plan due</span>
        <span><span style={{ color: "#5b6b7d" }}>■</span> your markers</span>
        <span><span style={{ color: C.muted, opacity: 0.5 }}>■</span> deload week</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", border: `1px solid ${C.border}`, borderRadius: 8, overflow: "hidden" }}>
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(n => (
          <div key={n} style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, padding: "6px 4px", textAlign: "center", borderBottom: `1px solid ${C.border}`, background: C.gray2 }}>{isMobile ? n[0] : n}</div>
        ))}
        {days.map((d, i) => {
          const k = key(d);
          const inMonth = d.getMonth() === first.getMonth();
          const isToday = k === key(today);
          const deloads = deloadByDay[k] || [];
          const evs = byDay[k] || [];
          return (
            <div key={k} style={{ minHeight: isMobile ? 64 : 96, padding: isMobile ? 2 : 5, borderRight: (i % 7 !== 6) ? `1px solid ${C.border}` : "none", borderBottom: `1px solid ${C.border}`, background: deloads.length ? "rgba(122,159,194,0.13)" : "transparent", opacity: inMonth ? 1 : 0.4, minWidth: 0 }}>
              <div style={{ ...mono, fontSize: 10, color: isToday ? "#fff" : C.muted, background: isToday ? C.orange : "none", borderRadius: 10, padding: isToday ? "1px 6px" : 0, display: "inline-block" }}>{d.getDate()}</div>
              {showPhases && seasonAthletes.map(a => {
                const ph = phaseOn(a, k).slice(-1)[0]; // overlapping: the one that started last (e.g. a comp inside a base phase)
                if (!ph) return <div key={a.id} style={{ height: isMobile ? 5 : 13, marginTop: 2 }} />;
                const labelHere = !isMobile && (ph.start === k || i % 7 === 0);
                return (
                  <div key={a.id} onClick={() => onEditSeason && onEditSeason(a.id)} title={`${a.name}: ${seasonPhaseLabel(ph)} (${ph.start} to ${ph.end})`}
                    style={{ ...mono, height: isMobile ? 5 : 13, marginTop: 2, marginLeft: isMobile ? -2 : -5, marginRight: isMobile ? -2 : -5, paddingLeft: 4, background: seasonType(ph.type).color, opacity: 0.85, fontSize: 9, lineHeight: "13px", color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", cursor: "pointer" }}>
                    {labelHere ? `${a.name.split(" ")[0]} · ${seasonPhaseLabel(ph)}` : ""}
                  </div>
                );
              })}
              {evs.map(chip)}
              {deloads.length > 0 && !isMobile && (
                <div title={deloads.map(a => a.name).join(", ")} style={{ ...mono, fontSize: 9, color: C.muted, marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  deload: {deloads.map(a => a.name.split(" ")[0]).join(", ")}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div style={{ marginTop: 18 }}>
        <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1.5, color: C.muted, marginBottom: 8 }}>This month</div>
        {agenda.length === 0 && <div style={{ ...mono, fontSize: 12, color: C.muted }}>Nothing on the calendar this month.</div>}
        {agenda.map(({ d, ev }, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, borderBottom: `1px solid ${C.border}` }}>
            <button onClick={() => openEv(ev)} style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0, textAlign: "left", background: "none", border: "none", padding: "8px 2px", cursor: ev.kind === "marker" ? "default" : "pointer" }}>
              <span style={{ ...mono, fontSize: 11, color: C.muted, width: 70, flexShrink: 0 }}>{d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</span>
              <span style={{ width: 8, height: 8, borderRadius: 2, flexShrink: 0, background: evColor(ev) }} />
              <span style={{ fontSize: 13, color: C.white }}>{evText(ev)}</span>
            </button>
            {ev.kind === "marker" && <button onClick={() => { if (window.confirm(`Remove "${ev.m.text}"?`)) removeMarker(ev.m.id); }} title="Remove marker" style={{ ...mono, fontSize: 12, padding: "4px 8px", background: "none", border: `1px solid ${C.border}`, borderRadius: 4, color: C.muted, cursor: "pointer", flexShrink: 0 }}>✕</button>}
            {ev.kind === "end" && onPlanChange && <EndDateEdit plan={plans[ev.a.id]} value={key(d)} custom={ev.custom} onSave={(v) => onPlanChange(ev.a.id, { ...plans[ev.a.id], calendarEnd: v })} />}
          </div>
        ))}
        {(() => {
          const shown = new Set();
          const dl = days.filter(d => d.getMonth() === first.getMonth()).flatMap(d => (deloadByDay[key(d)] || []))
            .filter(a => (shown.has(a.id) ? false : (shown.add(a.id), true)));
          return dl.length ? <div style={{ ...mono, fontSize: 11, color: C.muted, marginTop: 10 }}>Deload weeks this month: {dl.map(a => a.name).join(", ")}</div> : null;
        })()}
        {undated.length > 0 && (
          <div style={{ ...mono, fontSize: 11, color: C.muted, marginTop: 10 }}>
            Not on the calendar (no block start or pinned week date): {undated.map(a => a.name).join(", ")}
          </div>
        )}
        {showPhases && (() => {
          const mk = key(first), me = key(new Date(first.getFullYear(), first.getMonth() + 1, 0));
          const rows = seasonAthletes.flatMap(a => seasonPhasesSorted(seasons[a.id]).filter(p => p.start <= me && p.end >= mk).map(p => ({ a, p })));
          if (!rows.length) return seasonAthletes.length ? null : <div style={{ ...mono, fontSize: 11, color: C.muted, marginTop: 10 }}>No seasons switched on yet. Add one from the Season tab.</div>;
          return (
            <div style={{ marginTop: 14 }}>
              <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1.5, color: C.muted, marginBottom: 6 }}>Phases this month</div>
              {rows.map(({ a, p }) => (
                <button key={a.id + p.id} onClick={() => onEditSeason && onEditSeason(a.id)} style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", background: "none", border: "none", borderBottom: `1px solid ${C.border}`, padding: "7px 2px", cursor: "pointer" }}>
                  <span style={{ width: 8, height: 8, borderRadius: 2, flexShrink: 0, background: seasonType(p.type).color }} />
                  <span style={{ fontSize: 13, color: C.white, flex: 1, minWidth: 0 }}>{a.name}: {seasonPhaseLabel(p)}{p.note && p.type !== "other" ? ` (${p.note})` : ""}</span>
                  <span style={{ ...mono, fontSize: 11, color: C.muted, flexShrink: 0 }}>{parseLocalDate(p.start).toLocaleDateString(undefined, { month: "short", day: "numeric" })} to {parseLocalDate(p.end).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                </button>
              ))}
            </div>
          );
        })()}
      </div>
      </>)}
    </div>
  );
}

function AthleteLogsPage({ athletes, getVolumeMultiplier }) {
  const [logs, setLogs] = React.useState({});
  const [loading, setLoading] = React.useState(true);
  const [selectedLog, setSelectedLog] = React.useState(null);

  const rbAthletes = athletes.filter(a => !!a.has_recoverbuddy);

  React.useEffect(() => {
    if (rbAthletes.length === 0) { setLoading(false); return; }
    const ids = rbAthletes.map(a => a.id);
    const todayStr = localDateStr();
    const [ty, tm, td] = todayStr.split("-").map(Number);
    const dt = new Date(ty, tm - 1, td); dt.setDate(dt.getDate() - 30);
    const since = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}-${String(dt.getDate()).padStart(2,"0")}`;
    sb.from("fatigue_logs").select("*").in("athlete_id", ids).gte("date", since)
      .order("date", { ascending: false })
      .then(({ data }) => {
        const byAthlete = {};
        (data || []).forEach(r => { (byAthlete[r.athlete_id] = byAthlete[r.athlete_id] || []).push(r); });
        setLogs(byAthlete);
        setLoading(false);
      });
  }, [athletes.map(a => a.id).join(",")]);

  const todayStr = localDateStr();

  const getStats = (athlete) => {
    const athleteLogs = logs[athlete.id] || [];
    if (athleteLogs.length === 0) return null;

    const recent7 = athleteLogs.slice(0, 7);
    const avgSleep = recent7.reduce((s, l) => s + (l.sleep || 0), 0) / recent7.length;
    const weekLoad = recent7.reduce((s, l) => s + (l.load || 0), 0);
    const volCoeff = getVolumeMultiplier(athlete);
    const capacity = avgSleep * volCoeff;
    const loadPct = capacity > 0 ? Math.round((weekLoad / capacity) * 100) : 0;

    const strongRatings = recent7.filter(l => l.strong != null).map(l => l.strong);
    let strengthLabel = "—";
    if (strongRatings.length > 0) {
      const avg = strongRatings.reduce((s, v) => s + v, 0) / strongRatings.length;
      if (avg < 1) strengthLabel = "Fatigued";
      else if (avg === 1) strengthLabel = "Normal";
      else if (avg < 2) strengthLabel = "Pretty Good";
      else strengthLabel = "Great";
    }

    const lastLog = athleteLogs[0];
    const [ly, lm, ld] = lastLog.date.split("-").map(Number);
    const lastDate = new Date(ly, lm - 1, ld);
    const [ty2, tm2, td2] = todayStr.split("-").map(Number);
    const today = new Date(ty2, tm2 - 1, td2);
    const daysSince = Math.floor((today - lastDate) / (1000 * 60 * 60 * 24));

    // Compute rec
    const prior = recent7.slice(1);
    const lowSleep = avgSleep < 6.5;
    const overLoadCap = weekLoad > capacity;
    let cumLoad = 0;
    for (let i = 0; i < prior.length; i++) {
      const ld2 = prior[i]?.load ?? 0;
      if (ld2 === 0) break;
      cumLoad += ld2;
      if (cumLoad >= 4) break;
    }
    const priorLoads = prior.slice(0, 2).map(l => l.load ?? 0);
    const twoAdjacentHard = priorLoads.length === 2 && priorLoads[0] >= 2 && priorLoads[1] >= 2;
    // Match main model: today's row is index 0 of recent7, prior starts at index 1
    const lastNightSleep = (recent7[0]?.sleep != null && !recent7[0]?._synthetic)
      ? recent7[0].sleep
      : prior[0]?.sleep ?? null;
    const sleptUnder6 = lastNightSleep !== null && lastNightSleep < 6;
    const lowStrong = strongRatings.length >= 2 && (strongRatings.reduce((s,v)=>s+v,0)/strongRatings.length) < 1.0;
    const redCount = [lowSleep, lowStrong].filter(Boolean).length;

    let rec = "Train", recColor = "#3d9e7a";
    if (sleptUnder6 || overLoadCap || (twoAdjacentHard) || cumLoad >= 4) { rec = "Rest"; recColor = "#c0392b"; }
    else if (redCount >= 2) { rec = "Rest"; recColor = "#c0392b"; }
    else if (redCount >= 1 || lowSleep) { rec = "Train Light"; recColor = C.orange; }

    return { avgSleep, loadPct, strengthLabel, lastLog, daysSince, rec, recColor };
  };

  // Sort: athletes with no logs last, others by most recently logged
  const sorted = [...rbAthletes].sort((a, b) => {
    const la = logs[a.id]?.[0]?.date || "0000-00-00";
    const lb = logs[b.id]?.[0]?.date || "0000-00-00";
    return lb.localeCompare(la);
  });

  return (
    <div style={{ maxWidth: 760, margin: "0 auto", padding: "32px 24px", width: "100%" }}>
      <div style={{ ...bebas, fontSize: 32, letterSpacing: 1, marginBottom: 6 }}>Athlete Logs</div>
      <div style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 28, lineHeight: 1.6 }}>
        RecoverBuddy athletes — last 30 days. Sorted by most recently logged.
      </div>

      {loading && <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 40 }}>Loading...</div>}

      {!loading && sorted.length === 0 && (
        <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 40 }}>No RecoverBuddy athletes yet.</div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {!loading && sorted.map(athlete => {
          const stats = getStats(athlete);
          const notLogged = !stats;
          const overdue = stats?.daysSince >= 3;

          return (
            <div key={athlete.id} style={{
              background: C.gray,
              border: `1px solid ${overdue ? "#c0392b44" : notLogged ? C.border : C.border}`,
              borderRadius: 10,
              padding: "16px 20px",
            }}>
              {/* Header row */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: stats ? 14 : 0, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ ...bebas, fontSize: 18, color: C.white }}>{athlete.name}</div>
                  <Badge type={athlete.type} />
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {notLogged && <span style={{ ...mono, fontSize: 10, color: C.muted }}>No logs yet</span>}
                  {overdue && <span style={{ ...mono, fontSize: 10, color: "#c0392b", background: "rgba(192,57,43,0.1)", padding: "3px 8px", borderRadius: 4 }}>⚠ {stats.daysSince}d ago</span>}
                  {stats && !overdue && <span style={{ ...mono, fontSize: 10, color: C.muted }}>{stats.daysSince === 0 ? "Today" : stats.daysSince === 1 ? "Yesterday" : `${stats.daysSince}d ago`}</span>}
                  {stats && <span style={{ ...mono, fontSize: 11, color: stats.recColor, fontWeight: 600, background: `${stats.recColor}18`, padding: "3px 10px", borderRadius: 4 }}>{stats.rec}</span>}
                </div>
              </div>

              {/* Stats row */}
              {stats && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
                  {[
                    { label: "Avg Sleep", value: stats.avgSleep.toFixed(1) + "h" },
                    { label: "Load", value: stats.loadPct + "%" },
                    { label: "Strength", value: stats.strengthLabel },
                    { label: "Last logged", value: (() => {
                      const d = new Date(stats.lastLog.date + "T12:00:00");
                      return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
                    })() },
                  ].map(({ label, value }) => (
                    <div key={label}>
                      <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 3 }}>{label}</div>
                      <div style={{ fontSize: 15, fontWeight: 600, color: C.white }}>{value}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Recent log strip — tappable */}
              {stats && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 5 }}>Last 14 days — tap a bar</div>
                  <div style={{ display: "flex", gap: 3 }}>
                    {(logs[athlete.id] || []).slice(0, 14).reverse().map((log, i) => {
                      const barColor = log.load === 0 ? C.gray3 : log.load === 1 ? "#5b7fa6" : log.load <= 2 ? C.orange : "#c0392b";
                      const d = new Date(log.date + "T12:00:00");
                      return (
                        <div key={i} onClick={() => setSelectedLog({ log, athleteName: athlete.name })}
                          style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 3, cursor: "pointer", minWidth: 0 }}>
                          <div style={{ width: "100%", height: 12, borderRadius: 3, background: barColor }} />
                          <div style={{ ...mono, fontSize: 7, color: C.muted }}>{d.getDate()}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Day detail modal */}
      {selectedLog && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
          onClick={() => setSelectedLog(null)}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 12, width: "100%", maxWidth: 360, padding: 24 }}
            onClick={e => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
              <div>
                <div style={{ ...bebas, fontSize: 18, color: C.white }}>{selectedLog.athleteName}</div>
                <div style={{ ...mono, fontSize: 11, color: C.muted }}>{new Date(selectedLog.log.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</div>
              </div>
              <button onClick={() => setSelectedLog(null)} style={{ background: "none", border: "none", color: C.muted, fontSize: 22, cursor: "pointer", lineHeight: 1 }}>✕</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 16 }}>
              {[{ label: "Sleep", value: selectedLog.log.sleep != null ? selectedLog.log.sleep + "h" : "—",
                  color: selectedLog.log.sleep >= 8 ? "#3d9e7a" : selectedLog.log.sleep >= 6 ? C.orange : "#c0392b" },
                { label: "Load", value: selectedLog.log.load != null ? String(selectedLog.log.load) : "—",
                  color: selectedLog.log.load === 0 ? C.muted : selectedLog.log.load <= 2 ? C.orange : "#c0392b" },
                { label: "Strong", value: selectedLog.log.strong_na ? "N/A" : selectedLog.log.strong != null ? String(selectedLog.log.strong) : "—",
                  color: selectedLog.log.strong === 0 ? "#c0392b" : selectedLog.log.strong === 2 ? "#3d9e7a" : C.orange },
              ].map(({ label, value, color }) => (
                <div key={label} style={{ background: C.gray2, borderRadius: 8, padding: "10px 12px" }}>
                  <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>{label}</div>
                  <div style={{ fontSize: 24, fontWeight: 700, color }}>{value}</div>
                </div>
              ))}
            </div>
            {selectedLog.log.summary && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>What they did</div>
                <div style={{ fontSize: 13, color: C.white, lineHeight: 1.55 }}>{selectedLog.log.summary}</div>
              </div>
            )}
            {selectedLog.log.tweaks && (
              <div>
                <div style={{ ...mono, fontSize: 9, color: "#c0392b", textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Tweaks</div>
                <div style={{ fontSize: 13, color: C.white, lineHeight: 1.55 }}>{selectedLog.log.tweaks}</div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}


// ── COACH DASHBOARD ───────────────────────────────────────────────────────────

// Compute a tier-change suggestion for an athlete based on the last 14 days
// of strong ratings. Returns null if no suggestion, otherwise:
//   { direction: "up" | "down", reason: "...", suggestedTierId: "high"|... }
function computeTierSuggestion(athlete, logs) {
  const currentTierId = athlete.volume_tier || DEFAULT_VOLUME_TIER;
  const currentIdx = VOLUME_TIERS.findIndex(t => t.id === currentTierId);
  if (currentIdx < 0) return null;

  // Split logs into two 7-day windows: last 7 days and days 8-14.
  const todayStr = localDateStr();
  const [ty, tm, td] = todayStr.split("-").map(Number);
  const today = new Date(ty, tm - 1, td);
  const cutoff7 = new Date(today); cutoff7.setDate(cutoff7.getDate() - 7);
  const cutoff14 = new Date(today); cutoff14.setDate(cutoff14.getDate() - 14);
  const toDate = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const week1 = logs.filter(l => { const d = toDate(l.date); return d > cutoff7 && d <= today; });
  const week2 = logs.filter(l => { const d = toDate(l.date); return d > cutoff14 && d <= cutoff7; });
  const ratings1 = week1.filter(l => l.strong != null).map(l => l.strong);
  const ratings2 = week2.filter(l => l.strong != null).map(l => l.strong);

  // Tier UP rule: both weeks have 2+ ratings AND all are 2.
  if (currentIdx < VOLUME_TIERS.length - 1
      && ratings1.length >= 2 && ratings1.every(r => r === 2)
      && ratings2.length >= 2 && ratings2.every(r => r === 2)) {
    const count = ratings1.length + ratings2.length;
    const suggestedTierId = VOLUME_TIERS[currentIdx + 1].id;
    return {
      direction: "up",
      reason: `Felt notably good ${count} times across the last 2 weeks — could likely handle more volume.`,
      suggestedTierId,
    };
  }

  // Tier DOWN rule: both weeks have 2+ ratings AND average < 1.
  const avg = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
  if (currentIdx > 0
      && ratings1.length >= 2 && avg(ratings1) < 1
      && ratings2.length >= 2 && avg(ratings2) < 1) {
    const suggestedTierId = VOLUME_TIERS[currentIdx - 1].id;
    return {
      direction: "down",
      reason: "Felt below normal across the last 2 weeks — current volume may be too high.",
      suggestedTierId,
    };
  }

  return null;
}

function VolumeTiersPage({ athletes, onUpdateAthlete }) {
  // Sort: by name. Stable, predictable order so coaches can find athletes.
  const sorted = [...athletes].sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  // Per-row "just saved" pulse + optimistic local overrides so the UI
  // updates instantly when a tier is tapped, without waiting for the
  // network round-trip or relying on parent re-render timing.
  const [justSaved, setJustSaved] = useState({});
  const [localTiers, setLocalTiers] = useState({}); // athlete.id -> tierId override
  const pickTier = async (athlete, tierId) => {
    const effectiveCurrent = localTiers[athlete.id] || athlete.volume_tier || DEFAULT_VOLUME_TIER;
    if (effectiveCurrent === tierId) return;
    // Optimistic: flip the UI right now
    setLocalTiers(prev => ({ ...prev, [athlete.id]: tierId }));
    setJustSaved(prev => ({ ...prev, [athlete.id]: Date.now() }));
    setTimeout(() => setJustSaved(prev => {
      const next = { ...prev }; delete next[athlete.id]; return next;
    }), 1400);
    // Fire the save in the background
    await onUpdateAthlete({ ...athlete, volume_tier: tierId });
  };

  // Fetch the last 14 days of fatigue_logs for all athletes shown on the
  // page, in one query. Used to compute per-athlete tier suggestions.
  const [logsByAthlete, setLogsByAthlete] = useState({});
  useEffect(() => {
    if (athletes.length === 0) return;
    const ids = athletes.map(a => a.id);
    const todayStr = localDateStr();
    const [ty, tm, td] = todayStr.split("-").map(Number);
    const dt = new Date(ty, tm - 1, td); dt.setDate(dt.getDate() - 14);
    const since = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    sb.from("fatigue_logs").select("athlete_id,date,sleep,strong,strong_na").in("athlete_id", ids).gte("date", since)
      .then(({ data, error }) => {
        if (error) { console.warn("[VolumeTiers] logs fetch error:", error); return; }
        const byA = {};
        (data || []).forEach(r => { (byA[r.athlete_id] = byA[r.athlete_id] || []).push(r); });
        setLogsByAthlete(byA);
      });
    // Only refetch when the actual set of athletes changes — not on every
    // tier update, which would otherwise re-fire this query for nothing.
  }, [athletes.map(a => a.id).join(",")]);

  return (
    <div style={{ maxWidth: 900, margin: "0 auto", padding: "32px 24px", width: "100%" }}>
      <div style={{ ...bebas, fontSize: 32, letterSpacing: 1, marginBottom: 6 }}>Volume Tiers</div>
      <div style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 28, lineHeight: 1.6 }}>
        Set each athlete's weekly training capacity. The tier scales how much load they can accumulate per unit of sleep before the fatigue model flags rest. Changes save automatically.
      </div>

      {/* Tier legend */}
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 28, padding: "12px 14px", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8 }}>
        {VOLUME_TIERS.map(t => (
          <div key={t.id} style={{ ...mono, fontSize: 10, color: C.muted }}>
            <span style={{ color: C.white, fontWeight: 600 }}>{t.label}</span> {t.multiplier}×
          </div>
        ))}
      </div>

      {sorted.length === 0 && (
        <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: "40px 0" }}>
          No athletes yet.
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {sorted.map(a => {
          const currentTier = localTiers[a.id] || a.volume_tier || DEFAULT_VOLUME_TIER;
          const saved = !!justSaved[a.id];
          // Compute suggestion against the optimistic tier so the pill
          // disappears immediately after a tap that fulfills it.
          const suggestion = computeTierSuggestion({ ...a, volume_tier: currentTier }, logsByAthlete[a.id] || []);
          const suggestedColor = suggestion?.direction === "up" ? "#3d9e7a" : "#c08a3a";
          return (
            <div key={a.id} style={{ background: C.gray, border: `1px solid ${saved ? "#3d9e7a" : C.border}`, borderRadius: 8, padding: "14px 16px", transition: "border-color 0.3s" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
                <div style={{ minWidth: 160, flex: 1 }}>
                  <div style={{ fontSize: 15, fontWeight: 500, color: C.white, marginBottom: 3, display: "flex", alignItems: "center", gap: 8 }}>
                    {a.name}
                    {a.has_recoverbuddy && <span style={{ ...mono, fontSize: 9, padding: "2px 6px", borderRadius: 4, background: "rgba(224,122,58,0.15)", color: C.orange, letterSpacing: 0.5 }}>RECOVERBUDDY</span>}
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <Badge type={a.type} />
                    {a.level && <span style={{ ...mono, fontSize: 10, color: C.muted }}>{a.level}</span>}
                    {saved && <span style={{ ...mono, fontSize: 10, color: "#3d9e7a" }}>✓ saved</span>}
                  </div>
                  {(a.age || a.weekly_frequency || a.peak_grade_v_ever || a.peak_grade_yds_ever || a.typical_grade_v || a.typical_grade_yds) && (
                    <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 6, lineHeight: 1.6 }}>
                      {(() => {
                        const aLogs = (logsByAthlete[a.id] || []).filter(l => l.sleep != null && l.sleep > 0);
                        const last7 = aLogs.slice(0, 7);
                        const avgSlp = last7.length > 0 ? (last7.reduce((s, l) => s + l.sleep, 0) / last7.length).toFixed(1) : null;
                        return (
                          <>
                            {a.age && <span>AGE {a.age}</span>}
                            {(a.peak_grade_v_ever) && <span> · PEAK {a.peak_grade_v_ever}</span>}
                            {(a.typical_grade_v) && <span> · TYPICAL {a.typical_grade_v}</span>}
                            {a.weekly_frequency && <span> · TRAINS {a.weekly_frequency}x/wk</span>}
                            {a.avg_sleep_reported && <span> · AVG SLEEP {a.avg_sleep_reported}h (self-reported)</span>}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {VOLUME_TIERS.map(t => {
                    const isActive = t.id === currentTier;
                    const isSuggested = suggestion?.suggestedTierId === t.id && !isActive;
                    return (
                      <button key={t.id} onClick={() => pickTier(a, t.id)}
                        style={{
                          ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 6,
                          border: `1px solid ${isActive ? C.orange : (isSuggested ? suggestedColor : C.border)}`,
                          background: isActive ? "rgba(224,122,58,0.12)" : (isSuggested ? `${suggestedColor}22` : "transparent"),
                          color: isActive ? C.orange : (isSuggested ? suggestedColor : C.muted),
                          cursor: "pointer",
                          fontWeight: isActive ? 600 : 400,
                          minWidth: 64,
                          boxShadow: isSuggested ? `0 0 0 2px ${suggestedColor}33` : "none",
                        }}>
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {suggestion && (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.border}`, display: "flex", alignItems: "flex-start", gap: 10 }}>
                  <div style={{
                    ...mono, fontSize: 10, padding: "4px 10px", borderRadius: 12,
                    background: `${suggestedColor}1f`, color: suggestedColor, fontWeight: 600, whiteSpace: "nowrap",
                    border: `1px solid ${suggestedColor}55`,
                  }}>
                    {suggestion.direction === "up" ? "↑ Consider " : "↓ Consider "}
                    {VOLUME_TIERS.find(t => t.id === suggestion.suggestedTierId)?.label}
                  </div>
                  <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5, flex: 1 }}>
                    {suggestion.reason}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── EXERCISE LIBRARY BOARD ───────────────────────────────────────────────────
// Visual Kanban sorter: categories as columns, exercises as cards, Unsorted
// tray first. Desktop drags; mobile uses tap-to-select then tap-a-column.
// Manual (physical) ordering is the source of truth; the A-Z toggle is a
// view-only sort. All changes persist immediately and rebuild the picker.
function LibraryBoard({ isMobile, plans = {}, onClose }) {
  const [cats, setCats] = useState([]);
  const [exs, setExs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [sortMode, setSortMode] = useState("manual"); // 'manual' | 'alpha'
  const [viewMode, setViewMode] = useState("category"); // 'category' | 'phase'
  const [search, setSearch] = useState("");
  const [quickAdd, setQuickAdd] = useState("");
  const [showBulk, setShowBulk] = useState(false);
  const [backfill, setBackfill] = useState(null); // computed fill-from-plans preview
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [selectedId, setSelectedId] = useState(null);   // mobile move-mode
  const [editingEx, setEditingEx] = useState(null);      // exercise edit sheet
  const [renamingCat, setRenamingCat] = useState(null);  // cat id being renamed
  const [renameDraft, setRenameDraft] = useState("");
  const [newCatName, setNewCatName] = useState("");
  const [dragId, setDragId] = useState(null);
  const [err, setErr] = useState("");

  const refreshPicker = (c, e) => applyLibraryToPicker(c, e);

  useEffect(() => {
    (async () => {
      let c = await dbGetLibraryCategories();
      let e = await dbGetLibraryExercises();
      if (c.length === 0 && e.length === 0) {
        setSeeding(true);
        const { error } = await dbSeedLibraryFromDefaults();
        setSeeding(false);
        if (error) { setErr("Couldn't set up the library tables. Run the setup SQL first. (" + error.message + ")"); setLoading(false); return; }
        c = await dbGetLibraryCategories();
        e = await dbGetLibraryExercises();
      }
      setCats(c); setExs(e); refreshPicker(c, e);
      setLoading(false);
    })();
  }, []);

  const colFor = (catId) => (exs.filter(x => x.category_id === catId)
    .sort((a, b) => sortMode === "alpha" ? a.name.localeCompare(b.name) : ((a.sort_order - b.sort_order) || a.name.localeCompare(b.name))));

  const persistPositions = async (nextExs, touchedCatIds) => {
    const rows = [];
    for (const catId of touchedCatIds) {
      nextExs.filter(x => x.category_id === catId)
        .sort((a, b) => (a.sort_order - b.sort_order))
        .forEach((x, i) => { if (x.sort_order !== i) x.sort_order = i; rows.push({ id: x.id, name: x.name, category_id: x.category_id, sort_order: x.sort_order }); });
    }
    setExs([...nextExs]); refreshPicker(cats, nextExs);
    const { error } = await dbSaveExercisePositions(rows);
    if (error) setErr("Save failed: " + error.message);
  };

  // Move ex to a category; beforeId = insert before that card (null = end)
  const movePhase = async (exId, phaseId) => {
    const next = exs.map(x => x.id === exId ? { ...x, phase: phaseId || "", extra_phases: (x.extra_phases || []).filter(p => p !== phaseId) } : x);
    setExs(next); refreshPicker(cats, next);
    setSelectedId(null); setDragId(null);
    const patched = next.find(x => x.id === exId);
    const { error } = await dbUpdateLibraryExercise(exId, { phase: patched.phase, extra_phases: patched.extra_phases || [] });
    if (error) setErr("Save failed: " + error.message + (error.message.includes("phase") ? " — run the phase SQL migration first." : ""));
  };

  const moveExercise = (exId, toCatId, beforeId = null) => {
    const next = exs.map(x => ({ ...x }));
    const ex = next.find(x => x.id === exId);
    if (!ex) return;
    const fromCat = ex.category_id;
    const target = next.filter(x => x.category_id === toCatId && x.id !== exId).sort((a, b) => a.sort_order - b.sort_order);
    let insertAt = target.length;
    if (beforeId) { const bi = target.findIndex(x => x.id === beforeId); if (bi >= 0) insertAt = bi; }
    ex.category_id = toCatId;
    target.splice(insertAt, 0, ex);
    target.forEach((x, i) => { x.sort_order = i; });
    persistPositions(next, fromCat === toCatId ? [toCatId] : [fromCat, toCatId]);
    setSelectedId(null); setDragId(null);
  };

  const addExercise = async (name, catId = null) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const order = exs.filter(x => x.category_id === catId).length;
    const { data, error } = await dbAddLibraryExercise({ name: trimmed, category_id: catId, sets: "", notes: "", sort_order: order });
    if (error) { setErr("Add failed: " + error.message); return; }
    const next = [...exs, data];
    setExs(next); refreshPicker(cats, next);
  };

  const bulkAdd = async () => {
    const names = bulkText.split("\n").map(s => s.trim()).filter(Boolean);
    let order = exs.filter(x => !x.category_id).length;
    const added = [];
    for (const n of names) {
      const { data, error } = await dbAddLibraryExercise({ name: n, category_id: null, sets: "", notes: "", sort_order: order++ });
      if (!error && data) added.push(data);
    }
    const next = [...exs, ...added];
    setExs(next); refreshPicker(cats, next);
    setBulkText(""); setShowBulk(false);
  };

  const saveExerciseEdit = async () => {
    const { id, name, sets, notes, phase, extraPhases } = editingEx;
    if (!name.trim()) return;
    const { error } = await dbUpdateLibraryExercise(id, { name: name.trim(), sets, notes, phase: phase || "", extra_phases: extraPhases || [] });
    if (error) { setErr("Save failed: " + error.message + (String(error.message).includes("phase") ? " — run the phase SQL migration first." : "")); return; }
    const next = exs.map(x => x.id === id ? { ...x, name: name.trim(), sets, notes, phase: phase || "", extra_phases: extraPhases || [] } : x);
    setExs(next); refreshPicker(cats, next); setEditingEx(null);
  };

  const deleteExercise = async (id) => {
    const { error } = await dbDeleteLibraryExercise(id);
    if (error) { setErr("Delete failed: " + error.message); return; }
    const next = exs.filter(x => x.id !== id);
    setExs(next); refreshPicker(cats, next); setEditingEx(null);
  };

  const addCategory = async () => {
    const name = newCatName.trim();
    if (!name) return;
    if (cats.some(c => c.name.toLowerCase() === name.toLowerCase())) { setErr("A category with that name already exists."); return; }
    const { data, error } = await dbAddLibraryCategory(name, LIB_PALETTE[cats.length % LIB_PALETTE.length], cats.length);
    if (error) { setErr("Add failed: " + error.message); return; }
    const next = [...cats, data];
    setCats(next); refreshPicker(next, exs); setNewCatName("");
  };

  const renameCategory = async (id) => {
    const name = renameDraft.trim();
    if (!name) { setRenamingCat(null); return; }
    const { error } = await dbUpdateLibraryCategory(id, { name });
    if (error) { setErr("Rename failed: " + error.message); return; }
    const next = cats.map(c => c.id === id ? { ...c, name } : c);
    setCats(next); refreshPicker(next, exs); setRenamingCat(null);
  };

  const cycleColor = async (c) => {
    const idx = (LIB_PALETTE.indexOf(c.color) + 1) % LIB_PALETTE.length;
    const color = LIB_PALETTE[idx < 0 ? 0 : idx];
    await dbUpdateLibraryCategory(c.id, { color });
    setCats(prev => prev.map(x => x.id === c.id ? { ...x, color } : x));
  };

  const moveColumn = async (c, dir) => {
    const ordered = [...cats].sort((a, b) => a.sort_order - b.sort_order);
    const i = ordered.findIndex(x => x.id === c.id);
    if (i + dir < 0 || i + dir >= ordered.length) return;
    [ordered[i].sort_order, ordered[i + dir].sort_order] = [ordered[i + dir].sort_order, ordered[i].sort_order];
    setCats([...ordered]); refreshPicker(ordered, exs);
    await dbUpdateLibraryCategory(ordered[i].id, { sort_order: ordered[i].sort_order });
    await dbUpdateLibraryCategory(ordered[i + dir].id, { sort_order: ordered[i + dir].sort_order });
  };

  const deleteCategory = async (c) => {
    if (exs.some(x => x.category_id === c.id)) { setErr("Move or delete that category's exercises first."); return; }
    const { error } = await dbDeleteLibraryCategory(c.id);
    if (error) { setErr("Delete failed: " + error.message); return; }
    const next = cats.filter(x => x.id !== c.id);
    setCats(next); refreshPicker(next, exs);
  };

  // Fill default sets/notes from live plans: for each library exercise,
  // gather every non-empty value used in plans (matched by name) and pick
  // the LONGEST one; equal lengths break by how often the value is used.
  // Sets and notes are picked independently. This pass OVERWRITES existing
  // defaults when the picked value differs — the preview shows current → new
  // so nothing changes sight-unseen. The Template Creator workspace is
  // excluded.
  const computeBackfill = () => {
    const counts = {};
    Object.entries(plans || {}).forEach(([aid, plan]) => {
      if (aid === TEMPLATE_CREATOR_ID) return;
      (plan?.weeks || []).forEach(w => (w.days || []).forEach(d => (d.exercises || []).forEach(px => {
        const key = (px.text || "").trim().toLowerCase();
        if (!key) return;
        const c = counts[key] || (counts[key] = { sets: {}, notes: {} });
        const s = (px.sets || "").trim(); if (s) c.sets[s] = (c.sets[s] || 0) + 1;
        const n = (px.notes || "").trim(); if (n) c.notes[n] = (c.notes[n] || 0) + 1;
      })));
    });
    const pick = (m) => {
      const e = Object.entries(m);
      if (!e.length) return null;
      e.sort((a, b) => (b[0].length - a[0].length) || (b[1] - a[1]));
      return e[0]; // [value, count]
    };
    const changes = [];
    exs.forEach(x => {
      const c = counts[(x.name || "").trim().toLowerCase()];
      if (!c) return;
      let ps = pick(c.sets); if (ps && ps[0] === (x.sets || "").trim()) ps = null;
      let pn = pick(c.notes); if (pn && pn[0] === (x.notes || "").trim()) pn = null;
      if (ps || pn) changes.push({
        id: x.id, name: x.name, category_id: x.category_id, sort_order: x.sort_order,
        curSets: x.sets || "", curNotes: x.notes || "",
        newSets: ps ? ps[0] : null, setsCount: ps ? ps[1] : 0,
        newNotes: pn ? pn[0] : null, notesCount: pn ? pn[1] : 0,
      });
    });
    changes.sort((a, b) => a.name.localeCompare(b.name));
    setBackfill(changes);
  };

  const applyBackfill = async () => {
    if (!backfill?.length) { setBackfill(null); return; }
    setBackfillBusy(true);
    const rows = backfill.map(ch => ({
      id: ch.id, name: ch.name, category_id: ch.category_id, sort_order: ch.sort_order,
      sets: ch.newSets ?? ch.curSets, notes: ch.newNotes ?? ch.curNotes,
    }));
    const { error } = await sb.from("library_exercises").upsert(rows, { onConflict: "id" });
    setBackfillBusy(false);
    if (error) { setErr("Fill failed: " + error.message); return; }
    const byId = Object.fromEntries(rows.map(r => [r.id, r]));
    const next = exs.map(x => byId[x.id] ? { ...x, sets: byId[x.id].sets, notes: byId[x.id].notes } : x);
    setExs(next); refreshPicker(cats, next);
    setBackfill(null);
  };

  const matchesSearch = (x) => !search || x.name.toLowerCase().includes(search.toLowerCase());
  const sortedCats = [...cats].sort((a, b) => a.sort_order - b.sort_order);
  const columns = [{ id: null, name: "🗂 Unsorted", color: C.gray3, _tray: true }, ...sortedCats];

  const Card = ({ x, catColor }) => (
    <div draggable={!isMobile && (viewMode === "phase" || sortMode === "manual")}
      onDragStart={() => setDragId(x.id)}
      onDragOver={e => { if (viewMode === "category" && dragId && dragId !== x.id && sortMode === "manual") e.preventDefault(); }}
      onDrop={e => { if (viewMode !== "category") return; e.stopPropagation(); if (dragId && dragId !== x.id && sortMode === "manual") moveExercise(dragId, x.category_id, x.id); }}
      onClick={() => { if (isMobile) setSelectedId(selectedId === x.id ? null : x.id); }}
      style={{
        background: selectedId === x.id ? "rgba(61,158,122,0.15)" : C.gray2,
        border: `1px solid ${selectedId === x.id ? C.orange : C.border}`,
        borderLeft: `3px solid ${catColor}`,
        borderRadius: 6, padding: "8px 10px", marginBottom: 6,
        cursor: isMobile ? "pointer" : (sortMode === "manual" ? "grab" : "default"),
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
        opacity: dragId === x.id ? 0.4 : 1, userSelect: "none",
      }}>
      <span style={{ fontSize: 13, color: C.white, lineHeight: 1.35, flex: 1 }}>{x.name}</span>
      {viewMode === "category" && [x.phase, ...(x.extra_phases || [])].filter(Boolean).map(pid => {
        const p = phaseById(pid); if (!p) return null;
        return <span key={pid} title={p.label} style={{ ...mono, fontSize: 8, fontWeight: 700, color: "#fff", background: p.color, borderRadius: 3, padding: "1px 4px", flexShrink: 0 }}>{p.short}</span>;
      })}
      <button onClick={(e) => { e.stopPropagation(); setEditingEx({ id: x.id, name: x.name, sets: x.sets || "", notes: x.notes || "", phase: x.phase || "", extraPhases: x.extra_phases || [] }); }}
        style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 12, flexShrink: 0, padding: 2 }}>✏️</button>
    </div>
  );

  // Phase view column: fixed phase (or the no-phase tray), cards grouped by
  // category inside — the phase view is an inventory, not a second ordering.
  const PhaseColumn = ({ phase }) => {
    const pid = phase ? phase.id : "";
    const items = exs.filter(x => (x.phase || "") === pid).filter(matchesSearch);
    const groups = [];
    const catOrder = [{ id: null, name: "Unsorted" }, ...sortedCats];
    for (const c of catOrder) {
      const g = items.filter(x => x.category_id === c.id)
        .sort((a, b) => sortMode === "alpha" ? a.name.localeCompare(b.name) : ((a.sort_order - b.sort_order) || a.name.localeCompare(b.name)));
      if (g.length) groups.push({ cat: c, items: g });
    }
    const color = phase ? phase.color : C.gray3;
    return (
      <div onDragOver={e => { if (dragId) e.preventDefault(); }}
        onDrop={() => { if (dragId) movePhase(dragId, pid || null); }}
        style={{ width: isMobile ? "100%" : 268, flexShrink: 0, background: C.gray, border: `1px solid ${C.border}`, borderTop: `3px solid ${color}`, borderRadius: 10, padding: "10px 10px 6px", marginBottom: isMobile ? 14 : 0, display: "flex", flexDirection: "column", maxHeight: isMobile ? "none" : "100%" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8, minHeight: 26 }}>
          <div style={{ ...bebas, flex: 1, fontSize: 15, letterSpacing: 1, color: C.white, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {phase ? phase.label : "🗂 No phase yet"} <span style={{ ...mono, fontSize: 10, color: C.muted }}>({items.length})</span>
          </div>
          {selectedId && (
            <button onClick={() => movePhase(selectedId, pid || null)}
              style={{ ...mono, fontSize: 9, padding: "4px 8px", borderRadius: 5, border: "none", background: C.orange, color: "#fff", cursor: "pointer", whiteSpace: "nowrap" }}>Move here</button>
          )}
        </div>
        <div style={{ overflowY: isMobile ? "visible" : "auto", flex: 1 }}>
          {groups.map(g => (
            <div key={g.cat.id || "unsorted"} style={{ marginBottom: 8 }}>
              <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, margin: "2px 0 5px", display: "flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: g.cat.color || C.gray3, display: "inline-block" }} />{g.cat.name}
              </div>
              {g.items.map(x => <Card key={x.id} x={x} catColor={g.cat.color || C.gray3} />)}
            </div>
          ))}
          {items.length === 0 && <div style={{ ...mono, fontSize: 10, color: C.muted, textAlign: "center", padding: "14px 0", opacity: 0.6 }}>{phase ? "Drag exercises here" : "Everything has a phase 🎉"}</div>}
        </div>
      </div>
    );
  };

  const Column = ({ col }) => {
    const items = colFor(col.id).filter(matchesSearch);
    return (
      <div key={col.id || "unsorted"}
        onDragOver={e => { if (dragId && sortMode === "manual") e.preventDefault(); }}
        onDrop={() => { if (dragId && sortMode === "manual") moveExercise(dragId, col.id, null); }}
        style={{ width: isMobile ? "100%" : 248, flexShrink: 0, background: C.gray, border: `1px solid ${C.border}`, borderTop: `3px solid ${col.color || C.gray3}`, borderRadius: 10, padding: "10px 10px 6px", marginBottom: isMobile ? 14 : 0, display: "flex", flexDirection: "column", maxHeight: isMobile ? "none" : "100%" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8, minHeight: 26 }}>
          {!col._tray && renamingCat === col.id ? (
            <input autoFocus value={renameDraft} onChange={e => setRenameDraft(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") renameCategory(col.id); if (e.key === "Escape") setRenamingCat(null); }}
              onBlur={() => renameCategory(col.id)}
              style={{ flex: 1, minWidth: 0, background: C.gray2, border: `1px solid ${C.orange}`, borderRadius: 5, color: C.white, fontSize: 13, padding: "3px 7px", outline: "none" }} />
          ) : (
            <div style={{ ...bebas, flex: 1, fontSize: 15, letterSpacing: 1, color: C.white, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {col.name} <span style={{ ...mono, fontSize: 10, color: C.muted }}>({items.length}{search ? "·f" : ""})</span>
            </div>
          )}
          {selectedId && (
            <button onClick={() => moveExercise(selectedId, col.id, null)}
              style={{ ...mono, fontSize: 9, padding: "4px 8px", borderRadius: 5, border: "none", background: C.orange, color: "#fff", cursor: "pointer", whiteSpace: "nowrap" }}>Move here</button>
          )}
          {!col._tray && !selectedId && (
            <>
              <button onClick={() => cycleColor(col)} title="Change color" style={{ width: 14, height: 14, borderRadius: "50%", background: col.color || C.gray3, border: `1px solid ${C.border}`, cursor: "pointer", padding: 0, flexShrink: 0 }} />
              <button onClick={() => { setRenamingCat(col.id); setRenameDraft(col.name); }} style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 11, padding: 2 }}>✏️</button>
              {!isMobile && <button onClick={() => moveColumn(col, -1)} style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 11, padding: 2 }}>◀</button>}
              {!isMobile && <button onClick={() => moveColumn(col, 1)} style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 11, padding: 2 }}>▶</button>}
              {colFor(col.id).length === 0 && <button onClick={() => deleteCategory(col)} style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 13, padding: 2 }}>✕</button>}
            </>
          )}
        </div>
        <div style={{ overflowY: isMobile ? "visible" : "auto", flex: 1 }}>
          {items.map(x => <Card key={x.id} x={x} catColor={col.color || C.gray3} />)}
          {items.length === 0 && <div style={{ ...mono, fontSize: 10, color: C.muted, textAlign: "center", padding: "14px 0", opacity: 0.6 }}>{col._tray ? "New exercises land here" : "Empty"}</div>}
        </div>
      </div>
    );
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: C.black, zIndex: 750, display: "flex", flexDirection: "column" }}>
      <div style={{ background: C.gray, borderBottom: `1px solid ${C.border}`, padding: isMobile ? "10px 14px" : "12px 20px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", flexShrink: 0 }}>
        <div style={{ ...bebas, fontSize: 20, letterSpacing: 1.5, color: C.white, marginRight: "auto" }}>📚 Exercise Library</div>
        <div style={{ display: "flex", border: `1px solid ${C.border}`, borderRadius: 6, overflow: "hidden" }}>
          {["category", "phase"].map(m => (
            <button key={m} onClick={() => { setViewMode(m); setSelectedId(null); setDragId(null); }}
              style={{ ...mono, fontSize: 10, padding: "6px 12px", border: "none", cursor: "pointer", background: viewMode === m ? C.orange : "none", color: viewMode === m ? "#fff" : C.muted }}>
              {m === "category" ? "By Category" : "By Phase"}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", border: `1px solid ${C.border}`, borderRadius: 6, overflow: "hidden" }}>
          {["manual", "alpha"].map(m => (
            <button key={m} onClick={() => setSortMode(m)}
              style={{ ...mono, fontSize: 10, padding: "6px 12px", border: "none", cursor: "pointer", background: sortMode === m ? C.orange : "none", color: sortMode === m ? "#fff" : C.muted }}>
              {m === "manual" ? "My Order" : "A–Z"}
            </button>
          ))}
        </div>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search..."
          style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, color: C.white, fontSize: 12, padding: "6px 10px", outline: "none", width: isMobile ? 110 : 160 }} />
        <button onClick={() => setShowBulk(true)} style={{ ...mono, fontSize: 10, padding: "7px 12px", borderRadius: 6, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>Bulk add</button>
        <button onClick={computeBackfill} title="Fill empty default sets/notes from what's used in live plans" style={{ ...mono, fontSize: 10, padding: "7px 12px", borderRadius: 6, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>Fill from plans</button>
        <button onClick={onClose} style={{ background: "none", border: "none", color: C.muted, fontSize: 22, cursor: "pointer", lineHeight: 1 }}>✕</button>
      </div>

      <div style={{ padding: isMobile ? "10px 14px" : "12px 20px", flexShrink: 0, display: "flex", gap: 8, alignItems: "center" }}>
        <input value={quickAdd} onChange={e => setQuickAdd(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && quickAdd.trim()) { addExercise(quickAdd); setQuickAdd(""); } }}
          placeholder="Type a new exercise, press Enter → lands in Unsorted"
          style={{ flex: 1, background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, color: C.white, fontSize: 13, padding: "10px 14px", outline: "none" }} />
        {sortMode === "alpha" && <span style={{ ...mono, fontSize: 9, color: C.muted, whiteSpace: "nowrap" }}>A–Z view · switch to My Order to sort</span>}
      </div>

      {err && (
        <div style={{ margin: isMobile ? "0 14px 8px" : "0 20px 8px", padding: "8px 12px", background: "rgba(192,57,43,0.12)", border: "1px solid rgba(192,57,43,0.4)", borderRadius: 7, ...mono, fontSize: 11, color: "#e74c3c", display: "flex", justifyContent: "space-between", gap: 8 }}>
          <span>{err}</span><button onClick={() => setErr("")} style={{ background: "none", border: "none", color: "#e74c3c", cursor: "pointer" }}>✕</button>
        </div>
      )}
      {selectedId && isMobile && (
        <div style={{ margin: "0 14px 8px", padding: "8px 12px", background: "rgba(61,158,122,0.12)", border: `1px solid ${C.orange}`, borderRadius: 7, ...mono, fontSize: 11, color: C.orange, display: "flex", justifyContent: "space-between", gap: 8 }}>
          <span>Moving: {exs.find(x => x.id === selectedId)?.name} — tap "Move here" on a category</span>
          <button onClick={() => setSelectedId(null)} style={{ background: "none", border: "none", color: C.orange, cursor: "pointer" }}>Cancel</button>
        </div>
      )}

      <div style={{ flex: 1, overflowX: isMobile ? "hidden" : "auto", overflowY: isMobile ? "auto" : "hidden", padding: isMobile ? "0 14px 20px" : "0 20px 20px", display: "flex", flexDirection: isMobile ? "column" : "row", gap: isMobile ? 0 : 12, alignItems: isMobile ? "stretch" : "stretch" }}>
        {(loading || seeding) ? (
          <div style={{ ...mono, fontSize: 12, color: C.muted, padding: 40, textAlign: "center", width: "100%" }}>{seeding ? "Setting up your library from the built-in exercises..." : "Loading library..."}</div>
        ) : (
          <>
            {viewMode === "phase"
              ? [null, ...PHASES].map(p => <PhaseColumn key={p ? p.id : "nophase"} phase={p} />)
              : columns.map(col => <Column key={col.id || "unsorted"} col={col} />)}
            {viewMode === "category" && <div style={{ width: isMobile ? "100%" : 200, flexShrink: 0 }}>
              <input value={newCatName} onChange={e => setNewCatName(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") addCategory(); }}
                placeholder="+ New category"
                style={{ width: "100%", boxSizing: "border-box", background: C.gray, border: `1px dashed ${C.border}`, borderRadius: 8, color: C.white, fontSize: 12, padding: "10px 12px", outline: "none" }} />
            </div>}
          </>
        )}
      </div>

      {backfill !== null && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 760, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }} onClick={() => setBackfill(null)}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, width: "100%", maxWidth: 560, maxHeight: "80vh", display: "flex", flexDirection: "column", overflow: "hidden" }} onClick={e => e.stopPropagation()}>
            <div style={{ padding: "18px 20px 12px", borderBottom: `1px solid ${C.border}` }}>
              <div style={{ ...bebas, fontSize: 18, color: C.white }}>Fill Defaults From Plans</div>
              <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 3 }}>
                {backfill.length === 0 ? "Nothing to fill — no matching plan usage found for exercises with empty defaults." :
                  `${backfill.length} exercise${backfill.length === 1 ? "" : "s"} · longest value wins, most-used breaks ties · existing defaults shown as current → new`}
              </div>
            </div>
            <div style={{ overflowY: "auto", flex: 1, padding: "10px 20px" }}>
              {backfill.map(ch => (
                <div key={ch.id} style={{ borderBottom: `1px solid ${C.border}`, padding: "9px 0" }}>
                  <div style={{ fontSize: 13, color: C.white, fontWeight: 500, marginBottom: 3 }}>{ch.name}</div>
                  {ch.newSets != null && <div style={{ ...mono, fontSize: 11, color: C.muted, lineHeight: 1.5 }}>Sets: {ch.curSets ? <span style={{ textDecoration: "line-through", opacity: 0.55 }}>{ch.curSets}</span> : <span style={{ opacity: 0.55, fontStyle: "italic" }}>empty</span>} → <span style={{ color: C.white }}>{ch.newSets}</span> <span style={{ opacity: 0.6 }}>({ch.setsCount}× in plans)</span></div>}
                  {ch.newNotes != null && <div style={{ ...mono, fontSize: 11, color: C.muted, lineHeight: 1.5 }}>Notes: {ch.curNotes ? <span style={{ textDecoration: "line-through", opacity: 0.55 }}>{ch.curNotes}</span> : <span style={{ opacity: 0.55, fontStyle: "italic" }}>empty</span>} → <span style={{ color: C.white }}>{ch.newNotes}</span> <span style={{ opacity: 0.6 }}>({ch.notesCount}×)</span></div>}
                </div>
              ))}
            </div>
            <div style={{ padding: "12px 20px", borderTop: `1px solid ${C.border}`, display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button onClick={() => setBackfill(null)} style={{ ...mono, fontSize: 11, padding: "8px 14px", borderRadius: 6, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>Cancel</button>
              <button onClick={applyBackfill} disabled={backfillBusy || backfill.length === 0}
                style={{ ...mono, fontSize: 11, padding: "8px 16px", borderRadius: 6, border: "none", background: backfill.length ? C.orange : C.gray3, color: "#fff", cursor: backfill.length ? "pointer" : "default" }}>
                {backfillBusy ? "Filling..." : `Fill ${backfill.length}`}
              </button>
            </div>
          </div>
        </div>
      )}
      {showBulk && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 760, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }} onClick={() => setShowBulk(false)}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, padding: 20, width: "100%", maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div style={{ ...bebas, fontSize: 18, color: C.white, marginBottom: 10 }}>Bulk Add Exercises</div>
            <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 8 }}>One per line — all land in Unsorted for you to sort.</div>
            <textarea value={bulkText} onChange={e => setBulkText(e.target.value)} rows={8}
              style={{ width: "100%", boxSizing: "border-box", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, color: C.white, fontSize: 13, padding: "8px 10px", outline: "none", resize: "vertical", marginBottom: 10 }} />
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button onClick={() => setShowBulk(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", borderRadius: 6, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>Cancel</button>
              <button onClick={bulkAdd} disabled={!bulkText.trim()} style={{ ...mono, fontSize: 11, padding: "8px 16px", borderRadius: 6, border: "none", background: bulkText.trim() ? C.orange : C.gray3, color: "#fff", cursor: bulkText.trim() ? "pointer" : "default" }}>Add All</button>
            </div>
          </div>
        </div>
      )}

      {editingEx && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 760, display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center", padding: isMobile ? 0 : 20 }} onClick={() => setEditingEx(null)}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: isMobile ? "14px 14px 0 0" : 10, padding: 20, width: "100%", maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div style={{ ...bebas, fontSize: 18, color: C.white, marginBottom: 12 }}>Edit Exercise</div>
            <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Name</div>
            <input value={editingEx.name} onChange={e => setEditingEx(p => ({ ...p, name: e.target.value }))}
              style={{ width: "100%", boxSizing: "border-box", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, color: C.white, fontSize: 13, padding: "8px 10px", outline: "none", marginBottom: 10 }} />
            <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Default Sets</div>
            <input value={editingEx.sets} onChange={e => setEditingEx(p => ({ ...p, sets: e.target.value }))} placeholder="e.g. 4x6 @ RPE 8"
              style={{ width: "100%", boxSizing: "border-box", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, color: C.white, fontSize: 13, padding: "8px 10px", outline: "none", marginBottom: 10 }} />
            <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Primary Phase</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
              <button onClick={() => setEditingEx(p => ({ ...p, phase: "" }))}
                style={{ ...mono, fontSize: 10, padding: "6px 10px", borderRadius: 5, cursor: "pointer", border: `1px solid ${!editingEx.phase ? C.orange : C.border}`, background: !editingEx.phase ? "rgba(61,158,122,0.12)" : "none", color: !editingEx.phase ? C.orange : C.muted }}>None</button>
              {PHASES.map(p => (
                <button key={p.id} onClick={() => setEditingEx(prev => ({ ...prev, phase: p.id, extraPhases: (prev.extraPhases || []).filter(x => x !== p.id) }))}
                  style={{ ...mono, fontSize: 10, padding: "6px 10px", borderRadius: 5, cursor: "pointer", border: `1px solid ${editingEx.phase === p.id ? p.color : C.border}`, background: editingEx.phase === p.id ? p.color : "none", color: editingEx.phase === p.id ? "#fff" : C.muted }}>{p.label}</button>
              ))}
            </div>
            <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Also Fits (optional)</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
              {PHASES.filter(p => p.id !== editingEx.phase).map(p => {
                const on = (editingEx.extraPhases || []).includes(p.id);
                return (
                  <button key={p.id} onClick={() => setEditingEx(prev => ({ ...prev, extraPhases: on ? (prev.extraPhases || []).filter(x => x !== p.id) : [...(prev.extraPhases || []), p.id] }))}
                    style={{ ...mono, fontSize: 10, padding: "6px 10px", borderRadius: 5, cursor: "pointer", border: `1px solid ${on ? p.color : C.border}`, background: on ? p.color : "none", color: on ? "#fff" : C.muted }}>{p.label}</button>
                );
              })}
            </div>
            <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Default Notes</div>
            <textarea value={editingEx.notes} onChange={e => setEditingEx(p => ({ ...p, notes: e.target.value }))} rows={3}
              style={{ width: "100%", boxSizing: "border-box", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, color: C.white, fontSize: 13, padding: "8px 10px", outline: "none", resize: "vertical", marginBottom: 14 }} />
            <div style={{ display: "flex", gap: 8, justifyContent: "space-between" }}>
              <button onClick={() => deleteExercise(editingEx.id)} style={{ ...mono, fontSize: 11, padding: "8px 14px", borderRadius: 6, border: "1px solid rgba(192,57,43,0.5)", background: "none", color: "#e74c3c", cursor: "pointer" }}>Delete</button>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => setEditingEx(null)} style={{ ...mono, fontSize: 11, padding: "8px 14px", borderRadius: 6, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>Cancel</button>
                <button onClick={saveExerciseEdit} style={{ ...mono, fontSize: 11, padding: "8px 16px", borderRadius: 6, border: "none", background: C.orange, color: "#fff", cursor: "pointer" }}>Save</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── LIBRARY SORTER (admin) ───────────────────────────────────────────────────
// One card at a time: every exercise name ever written in the admin's plans,
// archives and templates, grouped, biggest first, with the most detailed
// existing description filled in. Saved cards go to library_drafts ONLY.
// This screen only READS plans / plan_archives / templates / athletes; it never
// writes to them or to library_exercises.
const SORTER_ALIAS_NORM = {};
const sorterNorm = (s) => String(s || "").toLowerCase().replace(/×/g, "x").replace(/[–—]/g, "-").replace(/[^a-z0-9%]+/g, " ").trim();
Object.entries(SORTER_SEED.aliases || {}).forEach(([k, v]) => { SORTER_ALIAS_NORM[sorterNorm(k)] = v; });
const SORTER_STRIP = [
  /\s*\([^)]*(?:%|rpe|effort|intensity|if time|see new addition)[^)]*\)/gi,
  /\s*[-–—:]+\s*(?:if time|see new prompt\.?|new prompts?|new notes|new structure|optional but fun)\s*$/gi,
  /\s+(?:new prompts?|new notes)\s*$/gi,
];
const sorterStrip = (name) => { let s = String(name || ""); SORTER_STRIP.forEach(r => { s = s.replace(r, ""); }); return s.trim(); };
const sorterCleanTitle = (c) => String(c || "").replace(/^\[(?:Not an exercise|Bundle)\]\s*/i, "").trim();
// Which group a written name starts in: the Dec 8 catalog's grouping where it
// knows the name, otherwise a light normalization (case, punctuation, effort
// written into the name).
function sorterSeedGroup(name) {
  const lower = String(name || "").trim().toLowerCase();
  const canon = SORTER_SEED.aliases[lower] || SORTER_ALIAS_NORM[sorterNorm(name)] || SORTER_ALIAS_NORM[sorterNorm(sorterStrip(name))] || null;
  if (canon) return { key: "c:" + canon.toLowerCase(), canonical: canon };
  return { key: "a:" + sorterNorm(sorterStrip(name) || name), canonical: null };
}
// Walk any plan-shaped JSON and collect every exercise entry (same as
// jsonb_path_query(d, 'strict $.**.exercises[*]')).
function sorterCollect(docs) {
  const byName = {};
  const add = (x, aid) => {
    const text = String(x.text || "").trim();
    if (!text) return;
    const k = text.toLowerCase();
    const s = byName[k] || (byName[k] = { key: k, variants: {}, count: 0, athletes: new Set(), sets: {}, notes: {}, videos: {} });
    s.count++; s.variants[text] = (s.variants[text] || 0) + 1;
    if (aid) s.athletes.add(aid);
    const st = String(x.sets || "").trim(); if (st) s.sets[st] = (s.sets[st] || 0) + 1;
    const nt = String(x.notes || "").trim(); if (nt) s.notes[nt] = (s.notes[nt] || 0) + 1;
    const vu = String(x.videoUrl || "").trim();
    if (vu) { const vk = vu + "|" + (x.videoStart || ""); const v = s.videos[vk] || (s.videos[vk] = { url: vu, start: x.videoStart ? parseInt(x.videoStart, 10) || null : null, count: 0 }); v.count++; }
  };
  const walk = (node, aid) => {
    if (Array.isArray(node)) { node.forEach(n => walk(n, aid)); return; }
    if (!node || typeof node !== "object") return;
    for (const [k, v] of Object.entries(node)) {
      if (k === "exercises" && Array.isArray(v)) v.forEach(x => { if (x && typeof x === "object" && !Array.isArray(x)) add(x, aid); });
      walk(v, aid);
    }
  };
  docs.forEach(d => walk(d.data, d.aid));
  Object.values(byName).forEach(s => { s.name = Object.entries(s.variants).sort((a, b) => b[1] - a[1])[0][0]; });
  return byName;
}
function sorterBuildGroups(byName, claimed, overrides) {
  const groups = {};
  Object.values(byName).forEach(s => {
    if (claimed.has(s.key)) return;
    const ov = overrides[s.key];
    const g0 = ov ? { key: ov, canonical: null } : sorterSeedGroup(s.name);
    const g = groups[g0.key] || (groups[g0.key] = { key: g0.key, canonical: g0.canonical, names: [], count: 0 });
    if (!g.canonical && g0.canonical) g.canonical = g0.canonical;
    g.names.push(s); g.count += s.count;
  });
  return Object.values(groups).map(g => ({ ...g, names: g.names.sort((a, b) => b.count - a.count) }))
    .sort((a, b) => (b.count - a.count) || a.key.localeCompare(b.key));
}
const sorterPick = (m, by) => {
  const e = Object.entries(m || {});
  if (!e.length) return "";
  e.sort(by === "length" ? ((a, b) => (b[0].length - a[0].length) || (b[1] - a[1])) : ((a, b) => (b[1] - a[1]) || (b[0].length - a[0].length)));
  return e[0][0];
};
function sorterMerge(names) {
  const sets = {}, notes = {}, videos = {}, athletes = new Set();
  names.forEach(s => {
    Object.entries(s.sets).forEach(([k, v]) => { sets[k] = (sets[k] || 0) + v; });
    Object.entries(s.notes).forEach(([k, v]) => { notes[k] = (notes[k] || 0) + v; });
    Object.entries(s.videos).forEach(([k, v]) => { const t = videos[k] || (videos[k] = { ...v, count: 0 }); t.count += v.count; });
    s.athletes.forEach(a => athletes.add(a));
  });
  return { sets, notes, videos: Object.values(videos).sort((a, b) => b.count - a.count), athletes };
}
const SORTER_FLAG = /\b(this|next|last) (week|session|time|block|phase)\b|\bweeks? \d|\bwk ?\d|\btoday\b|\btonight\b|\btomorrow\b|\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b|\b(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? \d{1,2}\b|\b\d{1,2}\/\d{1,2}\b|\bnew (addition|prompts?|notes?)\b/i;
const sorterTime = (sec) => sec == null ? "" : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

function LibrarySorter({ isMobile, onClose }) {
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [byName, setByName] = useState({});
  const [total, setTotal] = useState(0);
  const [people, setPeople] = useState({ firstNames: [], byId: {} });
  const [cats, setCats] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [overrides, setOverrides] = useState({}); // written name -> group key, this visit only
  const [skipped, setSkipped] = useState([]);     // group keys, this visit only
  const [view, setView] = useState("queue");      // 'queue' | 'sorted'
  const [editing, setEditing] = useState(null);   // saved draft being reopened
  const [form, setForm] = useState(null);
  const [formKey, setFormKey] = useState(null);   // also pins the card on screen while its names change
  const [tab, setTab] = useState("detailed");
  const [addQ, setAddQ] = useState("");
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const [ath, pl, ar, tp, dr, ct] = await Promise.all([
          sb.from("athletes").select("id, name, coach_id, is_dev"),
          sb.from("plans").select("athlete_id, data"),
          sb.from("plan_archives").select("athlete_id, plan_data"),
          sb.from("templates").select("id, data").is("coach_id", null),
          sb.from("library_drafts").select("*").order("updated_at", { ascending: false }),
          dbGetLibraryCategories(),
        ]);
        const bad = [ath, pl, ar, tp].find(r => r.error);
        if (bad) throw bad.error;
        // Your own athletes only: not dev accounts, not other coaches' athletes.
        const mine = new Set((ath.data || []).filter(a => !a.is_dev && (!a.coach_id || a.coach_id === "admin")).map(a => a.id));
        const docs = [
          ...(pl.data || []).filter(p => mine.has(p.athlete_id)).map(p => ({ aid: p.athlete_id, data: p.data })),
          ...(ar.data || []).filter(p => mine.has(p.athlete_id)).map(p => ({ aid: p.athlete_id, data: p.plan_data })),
          ...(tp.data || []).map(t => ({ aid: null, data: t.data })),
        ];
        const bn = sorterCollect(docs);
        setByName(bn);
        setTotal(Object.values(bn).reduce((n, s) => n + s.count, 0));
        const byId = Object.fromEntries((ath.data || []).map(a => [a.id, a.name]));
        const firstNames = [...new Set((ath.data || []).filter(a => mine.has(a.id)).map(a => String(a.name || "").split(" ")[0]).filter(n => n.length >= 3))];
        setPeople({ firstNames, byId });
        if (dr.error) setErr(String(dr.error.message || "").includes("library_drafts") ? "The sorted-cards table isn't set up yet, so saving won't work." : "Couldn't load your sorted cards: " + dr.error.message);
        setDrafts(dr.data || []);
        setCats(ct || []);
      } catch (e) { setErr("Couldn't read your plans: " + (e.message || e)); }
      setLoading(false);
    })();
  }, []);

  const claimed = React.useMemo(() => {
    const s = new Set();
    drafts.forEach(d => { if (!editing || d.id !== editing.id) (d.aliases || []).forEach(a => s.add(String(a).trim().toLowerCase())); });
    return s;
  }, [drafts, editing]);
  const groups = React.useMemo(() => sorterBuildGroups(byName, claimed, overrides), [byName, claimed, overrides]);
  const queue = React.useMemo(() => {
    const sk = new Set(skipped);
    return [...groups.filter(g => !sk.has(g.key)), ...skipped.map(k => groups.find(g => g.key === k)).filter(Boolean)];
  }, [groups, skipped]);
  const sortedCount = React.useMemo(() => {
    const s = new Set(); drafts.forEach(d => (d.aliases || []).forEach(a => s.add(String(a).trim().toLowerCase())));
    return [...s].reduce((n, k) => n + (byName[k]?.count || 0), 0);
  }, [drafts, byName]);
  const pct = total ? Math.round((sortedCount / total) * 100) : 0;

  // The card on screen: a reopened saved card, or the front of the queue.
  const current = React.useMemo(() => {
    if (editing) {
      const names = (editing.aliases || []).map(a => byName[String(a).trim().toLowerCase()] || { key: String(a).toLowerCase(), name: a, count: 0, variants: {}, athletes: new Set(), sets: {}, notes: {}, videos: {} });
      Object.entries(overrides).forEach(([k, gk]) => { if (gk === "edit:" + editing.id && byName[k] && !names.some(n => n.key === k)) names.push(byName[k]); });
      const kept = names.filter(n => !(overrides[n.key] && overrides[n.key] !== "edit:" + editing.id));
      return { key: "edit:" + editing.id, canonical: editing.title, names: kept, count: kept.reduce((n, s) => n + s.count, 0) };
    }
    if (view !== "queue") return null;
    return (formKey && groups.find(g => g.key === formKey)) || queue[0] || null;
  }, [editing, queue, groups, formKey, view, byName, overrides]);

  const info = React.useMemo(() => {
    if (!current) return null;
    const m = sorterMerge(current.names);
    const detailed = sorterPick(m.notes, "length");
    const used = sorterPick(m.notes, "count");
    const canon = current.canonical ? sorterCleanTitle(current.canonical) : "";
    const seedDraft = canon ? SORTER_SEED.drafts[canon.toLowerCase()] : null;
    return { ...m, detailed, used, seedDraft, canon };
  }, [current]);

  // Fill the form when a new card comes up (not on every re-group).
  useEffect(() => {
    if (!current || !info) { setForm(null); setFormKey(null); return; }
    if (formKey === current.key) return;
    setFormKey(current.key); setTab("detailed"); setAddQ(""); setPreview(false);
    if (editing) {
      setForm({ title: editing.title || "", kind: editing.kind === "checkin" ? "checkin" : "exercise", sets: editing.sets || "", description: editing.description || "", cues: editing.cues || "", phases: editing.phases || [], category_id: editing.category_id || "", demo_url: editing.demo_url || "", demo_start: editing.demo_start ?? null });
      return;
    }
    const titleTaken = info.canon && drafts.some(d => (d.title || "").toLowerCase() === info.canon.toLowerCase());
    const title = (!titleTaken && info.canon) || current.names[0]?.name || "";
    const lib = LIB_DEFAULTS[title.toLowerCase()] || LIB_DEFAULTS[(current.names[0]?.name || "").toLowerCase()];
    const catId = lib?.category ? (cats.find(c => c.name === lib.category)?.id || "") : "";
    const v = info.videos[0];
    setForm({
      title, kind: /^\[Not an exercise\]/i.test(current.canonical || "") ? "checkin" : "exercise",
      sets: sorterPick(info.sets, "count"), description: info.detailed, cues: "",
      phases: lib?.phases || [], category_id: catId, demo_url: v?.url || "", demo_start: v?.start ?? null,
    });
  }, [current?.key, info]); // eslint-disable-line react-hooks/exhaustive-deps

  const flash = (t) => { setToast(t); setTimeout(() => setToast(""), 2200); };
  const upd = (patch) => setForm(f => ({ ...f, ...patch }));
  const nameRe = React.useMemo(() => people.firstNames.length ? new RegExp("\\b(" + people.firstNames.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")('s)?\\b") : null, [people]);
  const flagged = form ? form.description.split("\n").map((l, i) => ({ l, i })).filter(({ l }) => l.trim() && (SORTER_FLAG.test(l) || (nameRe && nameRe.test(l)))) : [];

  const detach = (k) => setOverrides(o => ({ ...o, [k]: "solo:" + k }));
  const attach = (k) => { setOverrides(o => ({ ...o, [k]: current.key })); setAddQ(""); };
  const addMatches = (current && addQ.trim().length >= 2) ? Object.values(byName)
    .filter(s => !claimed.has(s.key) && !current.names.some(n => n.key === s.key) && s.key.includes(addQ.trim().toLowerCase()))
    .sort((a, b) => b.count - a.count).slice(0, 8) : [];

  const save = async (kind) => {
    if (!current || !form) return;
    if (!form.title.trim()) { setErr("Give the card a title first."); return; }
    setBusy(true); setErr("");
    const row = {
      title: form.title.trim(), kind, aliases: current.names.map(n => n.name),
      sets: form.sets.trim(), description: form.description.trim(), cues: form.cues.trim(),
      phases: form.phases, category_id: form.category_id || null,
      demo_url: form.demo_url.trim(), demo_start: form.demo_start ?? null,
      covers: current.count, updated_at: new Date().toISOString(),
    };
    if (editing) row.id = editing.id;
    const { data, error } = await sb.from("library_drafts").upsert(row).select().single();
    setBusy(false);
    if (error) { setErr("Save failed: " + error.message); return; }
    setDrafts(ds => [data, ...ds.filter(d => d.id !== data.id)]);
    setSkipped(s => s.filter(k => k !== current.key));
    setOverrides(o => Object.fromEntries(Object.entries(o).filter(([, gk]) => gk !== current.key)));
    if (editing) { setEditing(null); setView("sorted"); }
    flash(kind === "not_exercise" ? "Marked not an exercise" : "Card saved");
  };
  const skip = () => { if (!current) return; setSkipped(s => [...s.filter(k => k !== current.key), current.key]); setFormKey(null); };
  const reopen = (d) => { setOverrides({}); setEditing(d); setFormKey(null); };
  const unsort = async (d) => {
    setBusy(true);
    const { error } = await sb.from("library_drafts").delete().eq("id", d.id);
    setBusy(false);
    if (error) { setErr("Couldn't put it back: " + error.message); return; }
    setDrafts(ds => ds.filter(x => x.id !== d.id));
    if (editing?.id === d.id) setEditing(null);
    flash("Back in the queue");
  };

  const pill = (on) => ({ ...mono, fontSize: 11, padding: "6px 10px", borderRadius: 14, border: `1px solid ${on ? C.orange : C.border}`, background: on ? "rgba(61,158,122,0.12)" : "none", color: on ? C.orange : C.muted, cursor: "pointer" });
  const label = { ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted, margin: "16px 0 6px" };
  const field = { width: "100%", boxSizing: "border-box", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, color: C.white, fontSize: isMobile ? 16 : 14, padding: "10px 12px", outline: "none", fontFamily: "inherit" };
  const btn = (kind) => ({ ...mono, fontSize: 12, padding: "11px 14px", borderRadius: 8, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1,
    border: kind === "primary" ? "none" : `1px solid ${C.border}`, background: kind === "primary" ? C.orange : "none", color: kind === "primary" ? "#fff" : C.white });
  const versions = info ? [
    { id: "detailed", label: "Most detailed", text: info.detailed },
    { id: "used", label: "Most used", text: info.used },
    ...(info.seedDraft ? [{ id: "claude", label: "Claude cleanup", text: info.seedDraft.description }] : []),
  ] : [];
  const curVersion = versions.find(v => v.id === tab) || versions[0];

  return (
    <div style={{ position: "fixed", inset: 0, background: C.black, zIndex: 760, display: "flex", flexDirection: "column" }}>
      <div style={{ background: C.gray, borderBottom: `1px solid ${C.border}`, padding: isMobile ? "10px 14px" : "12px 20px", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ ...bebas, fontSize: 20, color: C.white, marginRight: "auto" }}>Sort the library</div>
          <div style={{ display: "flex", border: `1px solid ${C.border}`, borderRadius: 6, overflow: "hidden" }}>
            {[["queue", `Queue${loading ? "" : " " + groups.length}`], ["sorted", `Sorted ${drafts.length}`]].map(([id, l]) => (
              <button key={id} onClick={() => { setView(id); setEditing(null); setFormKey(null); }}
                style={{ ...mono, fontSize: 10, padding: "6px 10px", border: "none", cursor: "pointer", background: view === id && !editing ? C.orange : "none", color: view === id && !editing ? "#fff" : C.muted }}>{l}</button>
            ))}
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", color: C.muted, fontSize: 22, cursor: "pointer", lineHeight: 1 }}>✕</button>
        </div>
        {!loading && (
          <div style={{ marginTop: 10 }}>
            <div style={{ height: 6, background: C.gray3, borderRadius: 3, overflow: "hidden" }}>
              <div style={{ width: pct + "%", height: "100%", background: C.orange, transition: "width .3s" }} />
            </div>
            <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 5 }}>{pct}% of everything you've prescribed is sorted · {drafts.length} cards · {groups.length} to go</div>
          </div>
        )}
      </div>

      <div style={{ flex: 1, overflowY: "auto" }}>
        <div style={{ maxWidth: 620, margin: "0 auto", padding: isMobile ? "12px 14px 24px" : "18px 20px 30px" }}>
          {err && <div style={{ ...mono, fontSize: 12, color: "#b34d4d", background: "rgba(179,77,77,0.08)", border: "1px solid rgba(179,77,77,0.3)", borderRadius: 8, padding: "8px 10px", marginBottom: 12, display: "flex", gap: 8 }}><span style={{ flex: 1 }}>{err}</span><button onClick={() => setErr("")} style={{ background: "none", border: "none", color: C.muted, cursor: "pointer" }}>✕</button></div>}
          {loading && <div style={{ ...mono, fontSize: 12, color: C.muted, padding: 30, textAlign: "center" }}>Reading every exercise in your plans…</div>}

          {!loading && view === "sorted" && !editing && (
            <div>
              {!drafts.length && <div style={{ ...mono, fontSize: 12, color: C.muted, padding: 20, textAlign: "center" }}>Nothing sorted yet.</div>}
              {drafts.map(d => (
                <div key={d.id} style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, padding: "10px 12px", marginBottom: 8, display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, color: C.white, fontWeight: 600 }}>{d.title}</div>
                    <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 2 }}>{d.kind === "not_exercise" ? "Not an exercise" : d.kind === "checkin" ? "Check-in" : (d.sets || "No dose")} · covers {d.covers} · {(d.aliases || []).length} name{(d.aliases || []).length === 1 ? "" : "s"}</div>
                  </div>
                  <button onClick={() => reopen(d)} style={pill(false)}>Edit</button>
                  <button onClick={() => unsort(d)} disabled={busy} title="Delete this sorted card and put its names back in the queue" style={pill(false)}>Unsort</button>
                </div>
              ))}
            </div>
          )}

          {!loading && (view === "queue" || editing) && !current && (
            <div style={{ textAlign: "center", padding: 40 }}>
              <div style={{ ...bebas, fontSize: 24, color: C.white }}>All sorted</div>
              <div style={{ ...mono, fontSize: 12, color: C.muted, marginTop: 6 }}>Every exercise name in your plans has a card.</div>
            </div>
          )}

          {!loading && current && form && info && (
            <div>
              <div style={{ ...mono, fontSize: 10, color: C.muted, marginBottom: 6 }}>
                {editing ? "Editing a sorted card" : "Next biggest"} · used {current.count} time{current.count === 1 ? "" : "s"} · {info.athletes.size} athlete{info.athletes.size === 1 ? "" : "s"}
                {!editing && skipped.includes(current.key) && " · skipped earlier"}
              </div>
              <input value={form.title} onChange={e => upd({ title: e.target.value })} placeholder="Card title"
                style={{ ...field, ...bebas, fontSize: 24, padding: "8px 10px" }} />
              {/^\[Bundle\]/i.test(current.canonical || "") && <div style={{ ...mono, fontSize: 11, color: "#b3903d", marginTop: 6 }}>Your plans use this as a bundle of several exercises.</div>}

              <div style={label}>Written in your plans as</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {current.names.map(n => (
                  <span key={n.key} style={{ ...mono, fontSize: 11, color: C.white, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 14, padding: "5px 6px 5px 10px", display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {n.name} <span style={{ color: C.muted }}>{n.count}</span>
                    {current.names.length > 1 && <button onClick={() => detach(n.key)} title="Not this card: send it back to the queue as its own card" style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 12, padding: "0 2px" }}>✕</button>}
                  </span>
                ))}
              </div>
              <input value={addQ} onChange={e => setAddQ(e.target.value)} placeholder="+ Add another name from your plans"
                style={{ ...field, marginTop: 8, fontSize: isMobile ? 16 : 12, padding: "8px 10px" }} />
              {addMatches.length > 0 && (
                <div style={{ border: `1px solid ${C.border}`, borderRadius: 8, marginTop: 4, overflow: "hidden" }}>
                  {addMatches.map(s => (
                    <button key={s.key} onClick={() => attach(s.key)} style={{ display: "flex", width: "100%", justifyContent: "space-between", background: C.gray, border: "none", borderBottom: `1px solid ${C.border}`, color: C.white, padding: "8px 10px", cursor: "pointer", fontSize: 13, textAlign: "left" }}>
                      <span>{s.name}</span><span style={{ ...mono, fontSize: 11, color: C.muted }}>{s.count}</span>
                    </button>
                  ))}
                </div>
              )}

              <div style={label}>Kind</div>
              <div style={{ display: "flex", gap: 6 }}>
                {[["exercise", "Exercise"], ["checkin", "Check-in"]].map(([k, l]) => <button key={k} onClick={() => upd({ kind: k })} style={pill(form.kind === k)}>{l}</button>)}
              </div>

              <div style={label}>Sets x reps</div>
              <input value={form.sets} onChange={e => upd({ sets: e.target.value })} placeholder="e.g. 3 x 5, 2 min rest" style={field} />
              {Object.keys(info.sets).length > 1 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 6 }}>
                  {Object.entries(info.sets).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([s, c]) => (
                    <button key={s} onClick={() => upd({ sets: s })} style={{ ...pill(form.sets === s), fontSize: 10, padding: "4px 8px" }}>{s.length > 40 ? s.slice(0, 40) + "…" : s} · {c}</button>
                  ))}
                </div>
              )}

              <div style={label}>Description, the first time an athlete sees it</div>
              {versions.some(v => v.text) && (
                <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 8, padding: 8, marginBottom: 8 }}>
                  <div style={{ display: "flex", gap: 4, marginBottom: 6, flexWrap: "wrap" }}>
                    {versions.map(v => <button key={v.id} onClick={() => setTab(v.id)} style={{ ...pill(tab === v.id), fontSize: 10, padding: "4px 8px" }}>{v.label}</button>)}
                  </div>
                  <div style={{ fontSize: 12, color: curVersion?.text ? C.white : C.muted, whiteSpace: "pre-wrap", maxHeight: 140, overflowY: "auto", lineHeight: 1.45 }}>{curVersion?.text || "None of your versions have a description."}</div>
                  {curVersion?.text && curVersion.text !== form.description && (
                    <button onClick={() => {
                      const d = info.seedDraft;
                      upd(tab === "claude" && d ? { description: d.description, cues: d.cues || form.cues, sets: form.sets || d.sets, demo_url: form.demo_url || d.demo } : { description: curVersion.text });
                    }} style={{ ...pill(true), marginTop: 6, fontSize: 10 }}>Use this version</button>
                  )}
                </div>
              )}
              <textarea value={form.description} onChange={e => upd({ description: e.target.value })} rows={7} placeholder="How to do it, what it's for, what good looks like" style={{ ...field, resize: "vertical", lineHeight: 1.45 }} />
              {flagged.length > 0 && (
                <div style={{ background: "rgba(179,144,61,0.1)", border: "1px solid rgba(179,144,61,0.4)", borderRadius: 8, padding: "8px 10px", marginTop: 6 }}>
                  <div style={{ ...mono, fontSize: 10, color: "#b3903d", marginBottom: 4 }}>These lines may be for one week or one athlete</div>
                  {flagged.map(({ l, i }) => (
                    <div key={i} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 12, color: C.white, padding: "3px 0" }}>
                      <span style={{ flex: 1 }}>{l}</span>
                      <button onClick={() => upd({ description: form.description.split("\n").filter((_, j) => j !== i).join("\n") })} style={{ ...mono, fontSize: 10, background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer", padding: "2px 6px", flexShrink: 0 }}>Remove</button>
                    </div>
                  ))}
                </div>
              )}

              <div style={label}>Once they know it</div>
              <textarea value={form.cues} onChange={e => upd({ cues: e.target.value })} rows={2} placeholder="The short version they see after the first time" style={{ ...field, resize: "vertical" }} />

              <div style={label}>Phases</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {PHASES.map(p => <button key={p.id} onClick={() => upd({ phases: form.phases.includes(p.id) ? form.phases.filter(x => x !== p.id) : [...form.phases, p.id] })} style={pill(form.phases.includes(p.id))}>{p.label}</button>)}
              </div>
              {cats.length > 0 && (<>
                <div style={label}>Library category</div>
                <select value={form.category_id} onChange={e => upd({ category_id: e.target.value })} style={field}>
                  <option value="">None yet</option>
                  {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </>)}

              <div style={label}>Demo</div>
              {info.videos.map(v => (
                <label key={v.url + "|" + v.start} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, color: C.white, padding: "4px 0", cursor: "pointer" }}>
                  <input type="radio" checked={form.demo_url === v.url && (form.demo_start ?? null) === (v.start ?? null)} onChange={() => upd({ demo_url: v.url, demo_start: v.start })} />
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v.url}{v.start ? ` · from ${sorterTime(v.start)}` : ""}</span>
                  <span style={{ ...mono, fontSize: 10, color: C.muted }}>{v.count}</span>
                </label>
              ))}
              <input value={form.demo_url} onChange={e => upd({ demo_url: e.target.value, demo_start: null })} placeholder="Paste a video link (optional)" style={{ ...field, fontSize: isMobile ? 16 : 12, padding: "8px 10px", marginTop: 4 }} />

              <button onClick={() => setPreview(p => !p)} style={{ ...pill(preview), marginTop: 16 }}>{preview ? "Hide athlete view" : "See it as an athlete would"}</button>
              {preview && (
                <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, padding: 14, marginTop: 8 }}>
                  <div style={{ fontSize: 16, fontWeight: 700, color: C.white }}>{form.title}</div>
                  {form.sets && <div style={{ ...mono, fontSize: 12, color: C.orange, marginTop: 3 }}>{form.sets}</div>}
                  <div style={{ fontSize: 13, color: C.white, whiteSpace: "pre-wrap", marginTop: 8, lineHeight: 1.5 }}>{form.description || <span style={{ color: C.muted }}>No description</span>}</div>
                  {form.cues && <div style={{ fontSize: 12, color: C.muted, marginTop: 8 }}><b>Once you know it:</b> {form.cues}</div>}
                  {form.demo_url && <a href={form.demo_url} target="_blank" rel="noreferrer" style={{ ...mono, fontSize: 11, color: C.orange, display: "inline-block", marginTop: 8 }}>▶ Watch demo{form.demo_start ? ` from ${sorterTime(form.demo_start)}` : ""}</a>}
                </div>
              )}
              <div style={{ height: 80 }} />
            </div>
          )}
        </div>
      </div>

      {!loading && current && form && (
        <div style={{ borderTop: `1px solid ${C.border}`, background: C.gray, padding: isMobile ? "10px 14px calc(10px + env(safe-area-inset-bottom))" : "12px 20px", flexShrink: 0 }}>
          <div style={{ maxWidth: 620, margin: "0 auto", display: "flex", gap: 8 }}>
            {editing
              ? <button onClick={() => { setEditing(null); setFormKey(null); }} disabled={busy} style={btn()}>Cancel</button>
              : <button onClick={skip} disabled={busy} style={btn()}>Skip</button>}
            <button onClick={() => save("not_exercise")} disabled={busy} style={btn()}>Not an exercise</button>
            <button onClick={() => save(form.kind)} disabled={busy} style={{ ...btn("primary"), flex: 1 }}>{editing ? "Save changes" : "Save card"}</button>
          </div>
        </div>
      )}
      {toast && <div style={{ position: "fixed", bottom: 84, left: "50%", transform: "translateX(-50%)", background: C.white, color: C.black, ...mono, fontSize: 12, padding: "8px 14px", borderRadius: 16, zIndex: 770 }}>{toast}</div>}
    </div>
  );
}

function CoachDashboard({ athletes, allAthletes, plans, progress, credentials, coaches, isAdmin, coachId, templates = [], onSaveTemplate, onDeleteTemplate, onUpdateCredentials, onPlanChange, onPublish, onProgressChange, onResetProgress, onOverflowChange, onEditExercise, onAddAthlete, onUpdateAthlete, onDeleteAthlete, onAddCoach, onDeleteCoach, onUpdateCoach, onLogout, saved, darkMode, onToggleDark, unreadComments, onOpenInbox, messages, onOpenMessages, showOthers = false, onToggleOthers, isMine: isMineProp, onSaveMyOverrides, onViewAsAthlete }) {
  const [selectedId, setSelectedId] = useState(null);
  const [mode, setMode] = useState("coach");
  const [sharedWeekIdx, setSharedWeekIdx] = useState(0);
  const [sharedDay, setSharedDay] = useState(0);
  const [planHistory, setPlanHistory] = useState({}); // athleteId -> { past: [], future: [] }
  const lastEditKeyRef = React.useRef(null); // mobile editor: field being typed in, for undo grouping

  const pushHistory = (id, oldPlan) => {
    setPlanHistory(h => {
      const entry = h[id] || { past: [], future: [] };
      return { ...h, [id]: { past: [...entry.past.slice(-29), oldPlan], future: [] } };
    });
  };
  const undo = () => {
    if (!selectedId) return;
    lastEditKeyRef.current = null;
    const entry = planHistory[selectedId] || { past: [], future: [] };
    if (!entry.past.length) return;
    const prev = entry.past[entry.past.length - 1];
    const current = plans[selectedId];
    setPlanHistory(h => ({ ...h, [selectedId]: { past: entry.past.slice(0, -1), future: [current, ...entry.future.slice(0, 29)] } }));
    onPlanChange(selectedId, prev);
  };
  const redo = () => {
    if (!selectedId) return;
    lastEditKeyRef.current = null;
    const entry = planHistory[selectedId] || { past: [], future: [] };
    if (!entry.future.length) return;
    const next = entry.future[0];
    const current = plans[selectedId];
    setPlanHistory(h => ({ ...h, [selectedId]: { past: [...entry.past.slice(-29), current], future: entry.future.slice(1) } }));
    onPlanChange(selectedId, next);
  };
  const canUndo = !!(selectedId && (planHistory[selectedId]?.past?.length));
  const canRedo = !!(selectedId && (planHistory[selectedId]?.future?.length));
  const [showAdd, setShowAdd] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [newAthlete, setNewAthlete] = useState({ name: "", type: "Youth Comp", level: "", volume_tier: DEFAULT_VOLUME_TIER, has_plan: true, has_recoverbuddy: false });
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [editingAthlete, setEditingAthlete] = useState(null);
  const isMobile = useIsMobile();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showPasswords, setShowPasswords] = useState(false);
  const [showBackups, setShowBackups] = useState(false);
  const [backups, setBackups] = useState([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [archiveLabel, setArchiveLabel] = useState("");
  const [archiveStep, setArchiveStep] = useState("label"); // label | structure
  const [archiveSaving, setArchiveSaving] = useState(false);
  const [showArchiveList, setShowArchiveList] = useState(false);
  const [archives, setArchives] = useState([]);
  const [loadingArchives, setLoadingArchives] = useState(false);
  const [viewingArchive, setViewingArchive] = useState(null); // { label, plan_data, progress_data, archived_at }
  const [showCoaches, setShowCoaches] = useState(false);
  // v29: billing reminders — admin only. Map of athlete_id → billing row.
  const [showBilling, setShowBilling] = useState(false);
  const [billingMap, setBillingMap] = useState({});
  // v31: athlete_id → last_active date, for inactivity alerts (all coaches)
  const [activityMap, setActivityMap] = useState({});
  useEffect(() => {
    dbGetActivity().then(rows => { const m = {}; rows.forEach(r => { m[r.athlete_id] = r.last_active; }); setActivityMap(m); });
  }, []);
  // v32: per-coach to-do note — floating panel that stays open beside the
  // plan editor. Keyed by coachId ('admin' for the admin account).
  const coachNoteKey = isAdmin ? "admin" : (coachId || "admin");
  // v48: season phases (multi-month outline per athlete), kept outside the plans.
  const [seasons, setSeasons] = useState({});
  const [seasonFor, setSeasonFor] = useState(null); // athlete id whose season sheet is open
  useEffect(() => {
    let alive = true;
    dbGetSeasons(coachNoteKey).then(v => { if (alive) setSeasons(v); }).catch(() => {});
    return () => { alive = false; };
  }, [coachNoteKey]);
  const saveSeasonFor = async (athleteId, entry) => { const all = await dbSaveSeason(coachNoteKey, athleteId, entry); setSeasons(all); };
  const [showTodo, setShowTodo] = useState(false);
  const [todoText, setTodoText] = useState("");
  const [todoLoaded, setTodoLoaded] = useState(false);
  const [todoSavedFlash, setTodoSavedFlash] = useState(false);
  const todoTimer = React.useRef(null);
  useEffect(() => {
    dbGetCoachNote(coachNoteKey).then(body => { setTodoText(body); setTodoLoaded(true); });
  }, [coachNoteKey]);
  const onTodoChange = (v) => {
    setTodoText(v);
    if (!todoLoaded) return; // never autosave over a note that hasn't loaded
    if (todoTimer.current) clearTimeout(todoTimer.current);
    todoTimer.current = setTimeout(async () => {
      await dbSaveCoachNote(coachNoteKey, v);
      setTodoSavedFlash(true); setTimeout(() => setTodoSavedFlash(false), 1200);
    }, 800);
  };
  useEffect(() => {
    if (!isAdmin) return;
    dbGetBilling().then(rows => { const m = {}; rows.forEach(r => { m[r.athlete_id] = r; }); setBillingMap(m); });
  }, [isAdmin]);
  const [newCoach, setNewCoach] = useState({ name: "", password: "" });
  const [editingCoach, setEditingCoach] = useState(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [showSorter, setShowSorter] = useState(false);

  const openTemplates = () => { setShowTemplates(true); };
  const [draftCoachPw, setDraftCoachPw] = useState("");
  const [draftCreds, setDraftCreds] = useState({});
  const [savingPw, setSavingPw] = useState(false);
  // v46: phone-friendly passwords. pwFocusId = athlete the sheet was opened
  // for (shown first); pwFilter narrows the long list on a phone.
  const [pwFocusId, setPwFocusId] = useState(null);
  const [pwFilter, setPwFilter] = useState("");
  const [pwError, setPwError] = useState("");

  // Names-only roster: collapses athlete cards to just the name (+ unread dot).
  // Remembered per device.
  const [namesOnly, setNamesOnly] = useState(() => { try { return localStorage.getItem("rp_names_only") === "1"; } catch (_) { return false; } });
  const toggleNamesOnly = () => setNamesOnly(v => { const n = !v; try { localStorage.setItem("rp_names_only", n ? "1" : "0"); } catch (_) {} return n; });
  // v49/v50: admin sees only the athletes that count as theirs (list, calendar,
  // season, billing, passwords; Messages filters in App) unless "Other coaches'
  // athletes" is on. The switch lives in App, remembered per device.
  const isMine = isMineProp || isAdminOwnAthlete;
  const otherAthletes = isAdmin ? athletes.filter(a => !isMine(a)) : [];
  const otherCount = otherAthletes.length;
  const othersOn = isAdmin && showOthers;
  const toggleShowOthers = () => {
    const n = !showOthers;
    if (onToggleOthers) onToggleOthers();
    // Hiding others while one of theirs is open: go back to the list.
    if (!n && selectedId && otherAthletes.some(a => a.id === selectedId)) setSelectedId(null);
  };
  const coachNameFor = id => (coaches || []).find(c => c.id === id)?.name || "Another coach";
  const groupLabelFor = a => a.coach_id === "admin" ? "Assigned to you, not ticked" : !a.coach_id ? "No coach" : `${coachNameFor(a.coach_id)}'s athletes`;
  // Own athletes first (original order), then each other group.
  const rosterAthletes = !isAdmin ? athletes : othersOn
    ? [...athletes.filter(isMine), ...[...otherAthletes].sort((x, y) => groupLabelFor(x).localeCompare(groupLabelFor(y)))]
    : athletes.filter(isMine);
  // v50: "Choose my athletes" sheet (admin). Draft = set of ticked ids.
  const [mineDraft, setMineDraft] = useState(null);
  const [mineSaving, setMineSaving] = useState(false);
  const [mineError, setMineError] = useState("");
  const openChooseMine = () => { setMineError(""); setMineDraft(new Set(athletes.filter(isMine).map(a => a.id))); };
  const saveChooseMine = async () => {
    const add = [], remove = [];
    athletes.forEach(a => {
      const ticked = mineDraft.has(a.id), byAssignment = isAdminOwnAthlete(a);
      if (ticked && !byAssignment) add.push(a.id);
      if (!ticked && byAssignment) remove.push(a.id);
    });
    setMineSaving(true); setMineError("");
    try {
      await onSaveMyOverrides({ add, remove });
      if (selectedId && !showOthers && athletes.some(a => a.id === selectedId) && !mineDraft.has(selectedId)) setSelectedId(null);
      setMineDraft(null);
    } catch (e) {
      setMineError("Couldn't save. Check your connection and try again.");
    }
    setMineSaving(false);
  };

  const selected = selectedId === TEMPLATE_CREATOR_ID
    ? { id: TEMPLATE_CREATOR_ID, name: "Template Creator", type: "Adult Recreational", level: "" }
    : selectedId === VOLUME_TIERS_PAGE_ID
      ? { id: VOLUME_TIERS_PAGE_ID, name: "Volume Tiers" }
      : selectedId === SIMULATOR_PAGE_ID
        ? { id: SIMULATOR_PAGE_ID, name: "Simulator" }
        : selectedId === ATHLETE_LOGS_PAGE_ID
          ? { id: ATHLETE_LOGS_PAGE_ID, name: "Athlete Logs" }
          : selectedId === CALENDAR_PAGE_ID
            ? { id: CALENDAR_PAGE_ID, name: "Calendar" }
          : athletes.find(a => a.id === selectedId);
  const btnS = (active) => ({ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, padding: "6px 10px", borderRadius: 4, border: `1px solid ${active?C.orange:C.border}`, background: active?"rgba(61,158,122,0.1)":"none", color: active?C.orange:C.muted, cursor: "pointer" });

  const openBackups = async () => {
    if (!selectedId) return;
    setLoadingBackups(true);
    setShowBackups(true);
    const { data } = await sb.from("plan_backups").select("*").eq("athlete_id", selectedId).order("saved_at", { ascending: false }).limit(20);
    setBackups(data || []);
    setLoadingBackups(false);
  };
  const openArchiveModal = () => {
    setArchiveLabel("");
    setArchiveStep("label");
    setShowArchiveModal(true);
  };
  const saveArchive = async (keepStructure) => {
    if (!selectedId || !archiveLabel.trim()) return;
    setArchiveSaving(true);
    const currentPlan = plans[selectedId];
    const currentProgress = progress[selectedId] || {};
    await dbSaveArchive(selectedId, archiveLabel.trim(), currentPlan, currentProgress);
    // Build new plan
    const newPlan = keepStructure
      ? { weeks: currentPlan.weeks.map(wk => ({ label: wk.label, days: wk.days.map(d => ({ label: d.label, exercises: d.exercises.map(e => ({ ...e, id: uid() })) })) })), published: [], blockStart: "", blockEnd: "", blockNotes: "", blockUpdate: "", blockImageUrl: null }
      : { weeks: [{ label: "Week 1", days: [{ label: "Day 1", exercises: [] }] }], published: [], blockStart: "", blockEnd: "", blockNotes: "", blockUpdate: "", blockImageUrl: null };
    await dbUpsertPlan(selectedId, newPlan);
    // Clear progress in DB
    await sb.from("progress").upsert({ athlete_id: selectedId, data: {} });
    onPlanChange(selectedId, newPlan);
    // Force a fresh progress fetch so parent state reflects the cleared data
    if (onResetProgress) onResetProgress(selectedId);
    setArchiveSaving(false);
    setShowArchiveModal(false);
  };
  const openArchiveList = async () => {
    if (!selectedId) return;
    setLoadingArchives(true);
    setShowArchiveList(true);
    const data = await dbGetArchives(selectedId);
    setArchives(data);
    setLoadingArchives(false);
  };
  const restoreBackup = async (backup) => {
    if (!window.confirm("Restore this backup? Current plan will be overwritten.")) return;
    await dbUpsertPlan(selectedId, backup.data);
    onPlanChange(selectedId, backup.data);
    setShowBackups(false);
  };
  // v46: open the sheet right away (it used to wait on the admin-password
  // fetch, so a slow or failed request on a phone meant nothing appeared).
  // Passwords are write-only now: the boxes start empty, and typing a new
  // password replaces the old one. `credentials` only says who has one.
  const openPasswords = async (focusId = null) => {
    setDraftCreds({});
    setPwFocusId(focusId && athletes.some(a => a.id === focusId) ? focusId : null);
    setPwFilter("");
    setPwError("");
    setDraftCoachPw("");
    setShowPasswords(true);
  };
  const savePasswords = async () => {
    setSavingPw(true);
    setPwError("");
    try {
      // Trim stray spaces a phone keyboard adds; empty boxes change nothing.
      const adminPw = draftCoachPw.trim();
      if (isAdmin && adminPw) await dbSetPassword("admin", "admin", adminPw);
      const next = { ...credentials };
      for (const [aId, raw] of Object.entries(draftCreds)) {
        const pw = (raw || "").trim();
        if (!pw) continue;
        await dbSetPassword("athlete", aId, pw);
        next[aId] = true;
      }
      onUpdateCredentials(next);
      setShowPasswords(false);
    } catch (e) {
      setPwError("Couldn't save. Check your connection and try again.");
    }
    setSavingPw(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: C.black }}>
      {/* Header — mobile collapses overflow buttons under a hamburger */}
      {isMobile ? (
        <>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 12px", height: 52, borderBottom: `1px solid ${C.border}`, flexShrink: 0, gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              {selectedId && (
                <button onClick={() => setSelectedId(null)} title="Back to athletes"
                  style={{ ...mono, fontSize: 16, padding: "6px 10px", borderRadius: 4, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer", lineHeight: 1, flexShrink: 0 }}>‹</button>
              )}
              <div style={{ ...bebas, fontSize: 14, letterSpacing: 1.5, flexShrink: 0, color: C.white, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>RP <span style={{ color: C.orange }}>COACHING</span></div>
            </div>
            <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
              {saved && <span style={{ ...mono, fontSize: 10, color: "#2aaa5e", marginRight: 4 }}>✓</span>}
              <button onClick={() => setMode("coach")} style={btnS(mode==="coach")}>Coach</button>
              <button onClick={() => setMode("athlete")} style={btnS(mode==="athlete")}>Athlete</button>
              {SHOW_RECOVERY_TOOLS && selectedId === "bzmmql6" && <button onClick={() => setMode("fatigue")} style={btnS(mode==="fatigue")}>Volume</button>}
              {/* v46: set this athlete's login password from the phone */}
              {selected && athletes.some(a => a.id === selected.id) && (
                <button onClick={() => { setMobileMenuOpen(false); openPasswords(selected.id); }} title={`${selected.name}'s password`} style={btnS(false)}>🔑</button>
              )}
              {isAdmin && onViewAsAthlete && selected && (
                <button onClick={() => { setMobileMenuOpen(false); onViewAsAthlete(selected.id); }} title={`See the app as ${selected.name} sees it`} style={btnS(false)}>👁</button>
              )}
              {selected && selected.id !== TEMPLATE_CREATOR_ID && athletes.some(a => a.id === selected.id) && (
                <button onClick={() => { setMobileMenuOpen(false); setSeasonFor(selected.id); }} title={`${selected.name}'s season`} style={btnS(false)}>🗓</button>
              )}
              {/* v42: inbox on mobile (was desktop-only) */}
              <div style={{ position: "relative", display: "inline-block" }}>
                <button onClick={() => { setMobileMenuOpen(false); onOpenInbox(selectedId || null); }} title="Athlete notes" style={btnS(false)}>💬</button>
                {unreadComments?.length > 0 && <span style={{ position: "absolute", top: -4, right: -4, background: "#c0392b", color: "#fff", borderRadius: 8, minWidth: 16, height: 16, padding: "0 3px", boxSizing: "border-box", fontSize: 9, display: "flex", alignItems: "center", justifyContent: "center", ...mono, pointerEvents: "none" }}>{unreadComments.length > 99 ? "99+" : unreadComments.length}</span>}
              </div>
              <button onClick={() => setMobileMenuOpen(v => !v)} title="Menu"
                style={{ ...mono, fontSize: 16, padding: "6px 10px", borderRadius: 4, border: `1px solid ${mobileMenuOpen ? C.orange : C.border}`, background: mobileMenuOpen ? "rgba(224,122,58,0.08)" : "none", color: mobileMenuOpen ? C.orange : C.muted, cursor: "pointer", lineHeight: 1 }}>≡</button>
            </div>
          </div>
          {mobileMenuOpen && (
            <div style={{ borderBottom: `1px solid ${C.border}`, background: C.gray2, padding: "10px 12px", display: "flex", flexWrap: "wrap", gap: 6, flexShrink: 0 }}>
              <button onClick={() => { undo(); }} disabled={!canUndo} style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: canUndo ? C.white : C.gray3, cursor: canUndo ? "pointer" : "default" }}>↩ Undo</button>
              <button onClick={() => { redo(); }} disabled={!canRedo} style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: canRedo ? C.white : C.gray3, cursor: canRedo ? "pointer" : "default" }}>↪ Redo</button>
              <button onClick={() => { openPasswords(selectedId); setMobileMenuOpen(false); }} style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer" }}>🔑 Passwords</button>
              {selectedId && <button onClick={() => { openBackups(); setMobileMenuOpen(false); }} style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer" }}>↩ Backup</button>}
              {isAdmin && <button onClick={() => { setShowCoaches(true); setMobileMenuOpen(false); }} style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer" }}>Coaches</button>}
              {isAdmin && <button onClick={() => { setShowSorter(true); setMobileMenuOpen(false); }} style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer" }}>🃏 Sort library</button>}
              <button onClick={() => { openTemplates(); setMobileMenuOpen(false); }} style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer" }}>Templates</button>
              <button onClick={onToggleDark} style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: C.white, cursor: "pointer" }}>{darkMode ? "☀︎ Light" : "☾ Dark"}</button>
              <button onClick={onLogout} style={{ ...mono, fontSize: 11, padding: "8px 12px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: "#a05555", cursor: "pointer" }}>Log out</button>
            </div>
          )}
        </>
      ) : (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 16px", height: 56, borderBottom: `1px solid ${C.border}`, flexShrink: 0, gap: 6 }}>
          <div style={{ ...bebas, fontSize: 18, letterSpacing: 2, flexShrink: 0, color: C.white }}>Rock Point <span style={{ color: C.orange }}>Coaching</span></div>
          <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
            {saved && <span style={{ ...mono, fontSize: 10, color: "#2aaa5e" }}>✓</span>}
            <button onClick={undo} disabled={!canUndo} title="Undo" style={{ ...mono, fontSize: 13, padding: "4px 8px", borderRadius: 4, border: `1px solid ${C.border}`, background: "none", color: canUndo ? C.muted : C.gray3, cursor: canUndo ? "pointer" : "default" }}>↩</button>
            <button onClick={redo} disabled={!canRedo} title="Redo" style={{ ...mono, fontSize: 13, padding: "4px 8px", borderRadius: 4, border: `1px solid ${C.border}`, background: "none", color: canRedo ? C.muted : C.gray3, cursor: canRedo ? "pointer" : "default" }}>↪</button>
            <button onClick={() => openPasswords(selectedId)} style={btnS(false)}>🔑</button>
            {selected && selected.id !== TEMPLATE_CREATOR_ID && athletes.some(a => a.id === selected.id) && <button onClick={() => setSeasonFor(selected.id)} style={btnS(false)} title={`${selected.name}'s season phases`}>🗓 Season</button>}
            <div style={{ position: "relative", display: "inline-block" }}>
              <button onClick={() => onOpenInbox(selectedId || null)} style={btnS(false)}>💬 Messages</button>
              {unreadComments?.length > 0 && <span style={{ position: "absolute", top: -4, right: -4, background: "#c0392b", color: "#fff", borderRadius: "50%", width: 16, height: 16, fontSize: 9, display: "flex", alignItems: "center", justifyContent: "center" }}>{unreadComments.length}</span>}
            </div>
            {selectedId && <button onClick={openBackups} style={btnS(false)} title="Restore backup">↩ Backup</button>}
            {selectedId && selectedId !== TEMPLATE_CREATOR_ID && selectedId !== VOLUME_TIERS_PAGE_ID && selectedId !== SIMULATOR_PAGE_ID && selectedId !== ATHLETE_LOGS_PAGE_ID && selectedId !== CALENDAR_PAGE_ID && <button onClick={openArchiveModal} style={btnS(false)} title="Archive block">📦 Archive</button>}
            {selectedId && selectedId !== TEMPLATE_CREATOR_ID && selectedId !== VOLUME_TIERS_PAGE_ID && selectedId !== SIMULATOR_PAGE_ID && selectedId !== ATHLETE_LOGS_PAGE_ID && selectedId !== CALENDAR_PAGE_ID && <button onClick={openArchiveList} style={btnS(false)} title="View archives">🗂 Archives</button>}
            {isAdmin && <button onClick={() => setShowCoaches(true)} style={btnS(false)}>Coaches</button>}
            {isAdmin && (() => {
              const realAthletes = rosterAthletes.filter(a => ![TEMPLATE_CREATOR_ID, VOLUME_TIERS_PAGE_ID, SIMULATOR_PAGE_ID, ATHLETE_LOGS_PAGE_ID].includes(a.id));
              const dueCount = realAthletes.filter(a => billingInfo(billingMap[a.id]?.bill_day, billingMap[a.id]?.last_marked).state === 'due').length;
              return (
                <div style={{ position: "relative", display: "inline-block" }}>
                  <button onClick={() => setShowBilling(true)} style={btnS(false)} title="Billing reminders">💳 Billing</button>
                  {dueCount > 0 && <span style={{ position: "absolute", top: -4, right: -4, background: "#c0392b", color: "#fff", borderRadius: "50%", width: 16, height: 16, fontSize: 9, display: "flex", alignItems: "center", justifyContent: "center" }}>{dueCount}</span>}
                </div>
              );
            })()}
            <button onClick={openTemplates} style={btnS(false)}>Templates</button>
            {isAdmin && <button onClick={() => setShowLibrary(true)} style={btnS(false)}>📚 Library</button>}
            {isAdmin && <button onClick={() => setShowSorter(true)} style={btnS(false)} title="Go through every exercise in your plans and write its standard card">🃏 Sort library</button>}
            <div style={{ width: 1, height: 20, background: C.border }} />
            <button onClick={() => setMode("coach")} style={btnS(mode==="coach")}>Coach</button>
            <button onClick={() => setMode("athlete")} style={btnS(mode==="athlete")}>Athlete</button>
            {SHOW_RECOVERY_TOOLS && selectedId === "bzmmql6" && <button onClick={() => setMode("fatigue")} style={btnS(mode==="fatigue")}>Volume</button>}
            {isAdmin && onViewAsAthlete && selected && <button onClick={() => onViewAsAthlete(selected.id)} title={`See the app as ${selected.name} sees it`} style={btnS(false)}>👁 View as {(selected.name || "").split(" ")[0]}</button>}
            <div style={{ width: 1, height: 20, background: C.border }} />
            <button onClick={onToggleDark} style={{ ...mono, fontSize: 10, padding: "6px 8px", borderRadius: 4, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }} title="Toggle dark mode">{darkMode ? "☀︎" : "☾"}</button>
            <button onClick={onLogout} style={{ ...mono, fontSize: 10, padding: "6px 8px", borderRadius: 4, border: `1px solid ${C.border}`, background: "none", color: C.muted, cursor: "pointer" }}>↩</button>
          </div>
        </div>
      )}
      <div style={{ height: 2, background: `linear-gradient(90deg, ${C.orange}, ${C.purple}, transparent)`, flexShrink: 0 }} />

      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
        {/* Sidebar:
              Desktop: always visible, width toggles between 200 (open) and 36 (collapsed).
              Mobile: visible ONLY when nothing is selected, and takes the full viewport. */}
        {(!isMobile || !selectedId) && (
        <div style={{ width: isMobile ? "100%" : (sidebarOpen ? 200 : 36), borderRight: isMobile ? "none" : `1px solid ${C.border}`, display: "flex", flexDirection: "column", flexShrink: 0, transition: isMobile ? "none" : "width 0.2s ease", overflow: "hidden" }}>
          <div style={{ padding: "12px 8px 10px", borderBottom: `1px solid ${C.border}`, display: "flex", alignItems: "center", justifyContent: "space-between", minWidth: sidebarOpen ? 200 : 36 }}>
            {sidebarOpen && <span style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 2, color: C.muted, whiteSpace: "nowrap" }}>Athletes</span>}
            <div style={{ display: "flex", gap: 4, marginLeft: sidebarOpen ? 0 : "auto", marginRight: sidebarOpen ? 0 : "auto" }}>
              {sidebarOpen && <button onClick={toggleNamesOnly} title={namesOnly ? "Show full athlete cards" : "Show names only"} style={{ ...mono, background: namesOnly ? "rgba(224,122,58,0.12)" : "none", border: `1px solid ${namesOnly ? C.orange : C.border}`, color: namesOnly ? C.orange : C.muted, height: 22, borderRadius: 4, cursor: "pointer", fontSize: 9, letterSpacing: 0.5, textTransform: "uppercase", padding: "0 6px", whiteSpace: "nowrap" }}>{namesOnly ? "Expand" : "Names"}</button>}
              {sidebarOpen && <button onClick={() => setShowAdd(true)} style={{ background: C.orange, border: "none", color: "#fff", width: 22, height: 22, borderRadius: 4, cursor: "pointer", fontSize: 16, display: "flex", alignItems: "center", justifyContent: "center" }}>+</button>}
              <button onClick={() => setSidebarOpen(o => !o)} style={{ background: "none", border: `1px solid ${C.border}`, color: C.muted, width: 22, height: 22, borderRadius: 4, cursor: "pointer", fontSize: 12, display: "flex", alignItems: "center", justifyContent: "center" }}>{sidebarOpen ? "«" : "»"}</button>
            </div>
          </div>
          {sidebarOpen && isAdmin && (
            <div style={{ borderBottom: `1px solid ${C.border}`, minWidth: 200 }}>
              {otherCount > 0 && (
                <label title="Show athletes who don't count as yours" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: isMobile ? "10px 12px 4px" : "7px 10px 3px", cursor: "pointer", ...mono, fontSize: isMobile ? 12 : 10, letterSpacing: 0.5, color: showOthers ? C.orange : C.muted }}>
                  <span>Other coaches' athletes ({otherCount})</span>
                  <input type="checkbox" checked={showOthers} onChange={toggleShowOthers} style={{ width: isMobile ? 20 : 14, height: isMobile ? 20 : 14, margin: 0, accentColor: C.orange }} />
                </label>
              )}
              <button onClick={openChooseMine} style={{ ...mono, display: "block", background: "none", border: "none", color: C.muted, textDecoration: "underline", cursor: "pointer", fontSize: isMobile ? 12 : 10, letterSpacing: 0.5, padding: isMobile ? "4px 12px 10px" : "3px 10px 7px" }}>Choose my athletes</button>
            </div>
          )}
          {sidebarOpen && (
            <div style={{ flex: 1, overflowY: "auto", padding: 8 }}>
              {/* Template Creator — fixed entry */}
              <div style={{ marginBottom: 6 }}>
                <button onClick={() => setSelectedId(TEMPLATE_CREATOR_ID)} style={{ width: "100%", textAlign: "left", background: selectedId===TEMPLATE_CREATOR_ID?"rgba(91,127,166,0.12)":"none", border: `1px solid ${selectedId===TEMPLATE_CREATOR_ID?C.purple:"rgba(91,127,166,0.3)"}`, borderRadius: 6, padding: "9px 12px", cursor: "pointer" }}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: C.purple, marginBottom: 2 }}>Template Creator</div>
                  <div style={{ ...mono, fontSize: 10, color: C.muted }}>scratch pad → save as ★</div>
                </button>
              </div>
              {/* Calendar — fixed entry */}
              <div style={{ marginBottom: 6 }}>
                <button onClick={() => setSelectedId(CALENDAR_PAGE_ID)} style={{ width: "100%", textAlign: "left", background: selectedId===CALENDAR_PAGE_ID?"rgba(61,158,122,0.10)":"none", border: `1px solid ${selectedId===CALENDAR_PAGE_ID?C.orange:"rgba(61,158,122,0.3)"}`, borderRadius: 6, padding: "9px 12px", cursor: "pointer" }}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: C.orange, marginBottom: 2 }}>Calendar</div>
                  <div style={{ ...mono, fontSize: 10, color: C.muted }}>plan ends, block starts, deloads</div>
                </button>
              </div>
              {SHOW_RECOVERY_TOOLS && <>
              {/* Volume Tiers — fixed entry */}
              <div style={{ marginBottom: 6 }}>
                <button onClick={() => setSelectedId(VOLUME_TIERS_PAGE_ID)} style={{ width: "100%", textAlign: "left", background: selectedId===VOLUME_TIERS_PAGE_ID?"rgba(224,122,58,0.10)":"none", border: `1px solid ${selectedId===VOLUME_TIERS_PAGE_ID?C.orange:"rgba(224,122,58,0.3)"}`, borderRadius: 6, padding: "9px 12px", cursor: "pointer" }}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: C.orange, marginBottom: 2 }}>Volume Tiers</div>
                  <div style={{ ...mono, fontSize: 10, color: C.muted }}>set athlete training capacity</div>
                </button>
              </div>
              {/* Simulator — fixed entry */}
              <div style={{ marginBottom: 6 }}>
                <button onClick={() => setSelectedId(SIMULATOR_PAGE_ID)} style={{ width: "100%", textAlign: "left", background: selectedId===SIMULATOR_PAGE_ID?"rgba(224,122,58,0.10)":"none", border: `1px solid ${selectedId===SIMULATOR_PAGE_ID?C.orange:"rgba(224,122,58,0.3)"}`, borderRadius: 6, padding: "9px 12px", cursor: "pointer" }}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: C.orange, marginBottom: 2 }}>Simulator</div>
                  <div style={{ ...mono, fontSize: 10, color: C.muted }}>test fatigue model with hypothetical data</div>
                </button>
              </div>
              <div style={{ marginBottom: 6 }}>
                <button onClick={() => setSelectedId(ATHLETE_LOGS_PAGE_ID)} style={{ width: "100%", textAlign: "left", background: selectedId===ATHLETE_LOGS_PAGE_ID?"rgba(61,158,122,0.10)":"none", border: `1px solid ${selectedId===ATHLETE_LOGS_PAGE_ID?C.orange:"rgba(61,158,122,0.3)"}`, borderRadius: 6, padding: "9px 12px", cursor: "pointer" }}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: C.orange, marginBottom: 2 }}>Athlete Logs</div>
                  <div style={{ ...mono, fontSize: 10, color: C.muted }}>RecoverBuddy athletes — sleep, load, strength</div>
                </button>
              </div>
              </>}
              <div style={{ borderBottom: `1px solid ${C.border}`, marginBottom: 6 }} />
              {rosterAthletes.map((a, i) => (
                <React.Fragment key={a.id}>
                {othersOn && !isMine(a) && (i === 0 || isMine(rosterAthletes[i - 1]) || groupLabelFor(rosterAthletes[i - 1]) !== groupLabelFor(a)) && (
                  <div style={{ ...mono, fontSize: 9, textTransform: "uppercase", letterSpacing: 1.5, color: C.muted, padding: "10px 4px 4px", marginTop: 4, borderTop: `1px solid ${C.border}` }}>{groupLabelFor(a)}</div>
                )}
                <div style={{ position: "relative", marginBottom: 2 }}
                  onMouseEnter={e => { const b=e.currentTarget.querySelector(".athlete-actions"); if(b) b.style.opacity="1"; }}
                  onMouseLeave={e => { const b=e.currentTarget.querySelector(".athlete-actions"); if(b) b.style.opacity="0"; }}>
                  <button onClick={() => setSelectedId(a.id)} style={{ width: "100%", textAlign: "left", background: selectedId===a.id?C.gray2:"none", border: `1px solid ${selectedId===a.id?C.orange:"transparent"}`, borderRadius: 6, padding: namesOnly ? "7px 52px 7px 12px" : "10px 52px 10px 12px", cursor: "pointer" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: namesOnly ? 0 : 4 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, color: C.white }}>{a.name}</div>
                      {unreadComments?.some(c => c.athlete_id === a.id) && <div style={{ width: 8, height: 8, borderRadius: "50%", background: C.orange, flexShrink: 0 }} />}
                    </div>
                    {!namesOnly && <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}><Badge type={a.type} /><span style={{ ...mono, fontSize: 10, color: C.muted }}>{a.level}</span></div>}
                    {!namesOnly && plans[a.id]?.published?.length > 0 && (() => {
                      // v31 roster alerts: visible-weeks-left + inactivity
                      const left = visibleWeeksLeft(plans[a.id]);
                      const la = activityMap[a.id];
                      let idle = null;
                      if (la) {
                        const [ly, lm, ld] = String(la).slice(0, 10).split("-").map(Number);
                        const now = new Date(); now.setHours(0, 0, 0, 0);
                        idle = Math.round((now - new Date(ly, lm - 1, ld)) / 86400000);
                      }
                      return (
                        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center", marginTop: 3 }}>
                          <span style={{ ...mono, fontSize: 10, color: C.orange }}>{plans[a.id].published.length} week{plans[a.id].published.length !== 1 ? "s" : ""} live</span>
                          {(() => {
                            // v46: athlete hasn't acknowledged the current Update / Overview
                            const st = readStatus(plans[a.id], progress[a.id]);
                            const un = [st.update && !st.update.seen && "update", st.overview && !st.overview.seen && "overview"].filter(Boolean);
                            return un.length ? <span title={`Not seen: ${un.join(" + ")}`} style={{ ...mono, fontSize: 9, padding: "1px 6px", borderRadius: 4, color: "#fff", background: C.purple }}>📣 unseen {un.join(" + ")}</span> : null;
                          })()}
                          {left != null && left <= 2 && (
                            <span style={{ ...mono, fontSize: 9, padding: "1px 6px", borderRadius: 4, color: "#fff", background: left <= 1 ? "#c0392b" : "#b07d2b" }}>
                              {left <= 0 ? "⛔ Out of weeks" : left === 1 ? "⚠ Last week!" : "Ends next week"}
                            </span>
                          )}
                          {idle != null && idle >= 3 && (
                            <span style={{ ...mono, fontSize: 9, padding: "1px 6px", borderRadius: 4, color: "#c9d4de", background: "rgba(91,127,166,0.25)", border: "1px solid rgba(91,127,166,0.5)" }}>
                              💤 {idle}d quiet
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </button>
                  <div className="athlete-actions" style={{ position: "absolute", top: namesOnly ? 4 : 8, right: 4, opacity: 0, display: "flex", gap: 2, transition: "opacity 0.15s" }}>
                    <button title="Edit athlete" onClick={() => setEditingAthlete(a)} style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 12, padding: "2px 5px" }}>✎</button>
                    <button title="Remove athlete" onClick={() => setConfirmDelete(a.id)} style={{ background: "none", border: "none", color: "#a05555", cursor: "pointer", fontSize: 13, padding: "2px 5px" }}>✕</button>
                  </div>
                </div>
                </React.Fragment>
              ))}
            </div>
          )}
          {!sidebarOpen && !isMobile && (
            <div style={{ flex: 1, overflowY: "auto", padding: "8px 0" }}>
              <button onClick={() => { setSelectedId(TEMPLATE_CREATOR_ID); setSidebarOpen(true); }}
                title="Template Creator"
                style={{ width: "100%", height: 32, background: selectedId===TEMPLATE_CREATOR_ID?"rgba(91,127,166,0.15)":"none", border: "none", borderLeft: `2px solid ${selectedId===TEMPLATE_CREATOR_ID?C.purple:"transparent"}`, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: selectedId===TEMPLATE_CREATOR_ID?C.purple:C.muted, fontSize: 10 }}>
                ★
              </button>
              <button onClick={() => { setSelectedId(CALENDAR_PAGE_ID); setSidebarOpen(true); }}
                title="Calendar"
                style={{ width: "100%", height: 32, background: selectedId===CALENDAR_PAGE_ID?"rgba(61,158,122,0.15)":"none", border: "none", borderLeft: `2px solid ${selectedId===CALENDAR_PAGE_ID?C.orange:"transparent"}`, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: selectedId===CALENDAR_PAGE_ID?C.orange:C.muted, fontSize: 11 }}>
                ▦
              </button>
              {SHOW_RECOVERY_TOOLS && <button onClick={() => { setSelectedId(VOLUME_TIERS_PAGE_ID); setSidebarOpen(true); }}
                title="Volume Tiers"
                style={{ width: "100%", height: 32, background: selectedId===VOLUME_TIERS_PAGE_ID?"rgba(224,122,58,0.15)":"none", border: "none", borderLeft: `2px solid ${selectedId===VOLUME_TIERS_PAGE_ID?C.orange:"transparent"}`, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: selectedId===VOLUME_TIERS_PAGE_ID?C.orange:C.muted, fontSize: 10 }}>
                ⚖
              </button>}
              {rosterAthletes.map(a => (
                <button key={a.id} onClick={() => { setSelectedId(a.id); setSidebarOpen(true); }}
                  title={a.name}
                  style={{ width: "100%", height: 32, background: selectedId===a.id?"rgba(61,158,122,0.15)":"none", border: "none", borderLeft: `2px solid ${selectedId===a.id?C.orange:"transparent"}`, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: selectedId===a.id?C.orange:C.muted, fontSize: 10 }}>
                  {a.name.charAt(0)}
                </button>
              ))}
            </div>
          )}
        </div>
        )}

        {(!isMobile || selectedId) && (
        <div style={{ flex: 1, overflowY: "auto" }}>
          {!selected ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", gap: 10, color: C.muted }}>
              <div style={{ fontSize: 40, opacity: 0.25 }}>🧗</div>
              <p style={{ ...mono, fontSize: 12 }}>Select an athlete</p>
            </div>
          ) : selectedId === VOLUME_TIERS_PAGE_ID ? (
            <VolumeTiersPage athletes={athletes} onUpdateAthlete={onUpdateAthlete} />
          ) : selectedId === SIMULATOR_PAGE_ID ? (
            <SimulatorPage />
          ) : selectedId === CALENDAR_PAGE_ID ? (
            <CoachCalendarPage athletes={calendarAthletesFor(athletes, isAdmin, othersOn, isMine)} showOthers={showOthers} onToggleOthers={isAdmin ? toggleShowOthers : undefined} otherCount={otherCount} plans={plans} onOpenAthlete={(id) => { setMode("coach"); setSelectedId(id); }} onPlanChange={(id, p) => { pushHistory(id, plans[id]); onPlanChange(id, p); }} coachKey={coachNoteKey} seasons={seasons} onEditSeason={setSeasonFor} />
          ) : selectedId === ATHLETE_LOGS_PAGE_ID ? (
            <AthleteLogsPage athletes={athletes} getVolumeMultiplier={getVolumeMultiplier} />
          ) : mode === "coach" ? (
            <div style={{ display: "flex", flexDirection: "column", height: "100%", overflowY: "auto" }}>
              {isMobile && selected.id !== TEMPLATE_CREATOR_ID ? (
                <MobileCoachPlanEditor
                  coachKey={coachNoteKey}
                  athlete={selected}
                  plan={plans[selected.id]}
                  onPlanChange={(p, opts) => {
                    // Typing in one field (opts.coalesce) is one undo step, not one per keystroke.
                    const key = opts?.coalesce ? `${selected.id}:${opts.coalesce}` : null;
                    if (!key || key !== lastEditKeyRef.current) pushHistory(selected.id, plans[selected.id]);
                    lastEditKeyRef.current = key;
                    onPlanChange(selected.id, p);
                  }}
                  onPublish={(publishedIndices) => onPublish(selected.id, publishedIndices)}
                  sharedWeekIdx={sharedWeekIdx} setSharedWeekIdx={setSharedWeekIdx}
                  sharedDay={sharedDay} setSharedDay={setSharedDay}
                  athleteProgress={progress[selected.id]}
                />
              ) : (
                <CoachPlanEditor
                  coachKey={coachNoteKey}
                  athleteProgress={progress[selected.id]}
                  athlete={selected}
                  plan={plans[selected.id]}
                  onPlanChange={(p) => { pushHistory(selected.id, plans[selected.id]); onPlanChange(selected.id, p); }}
                  onPublish={(publishedIndices) => onPublish(selected.id, publishedIndices)}
                  templates={templates}
                  onSaveTemplate={onSaveTemplate}
                  sharedWeekIdx={sharedWeekIdx} setSharedWeekIdx={setSharedWeekIdx}
                  sharedDay={sharedDay} setSharedDay={setSharedDay}
                />
              )}
              {/* Skip day panel */}
              {(() => {
                const overflow = (progress[selected.id] || {}).overflow || [];
                if (overflow.length === 0) return null;
                return (
                  <div style={{ maxWidth: 700, margin: "0 auto", padding: "0 16px 28px", width: "100%" }}>
                    <div style={{ background: "rgba(91,127,166,0.07)", border: `1px solid rgba(91,127,166,0.3)`, borderRadius: 10, padding: "14px 16px" }}>
                      <div style={{ ...mono, fontSize: 10, color: "#4a7aab", textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>
                        Skip Day — {overflow.length} exercise{overflow.length !== 1 ? "s" : ""}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {overflow.map((ex, i) => (
                          <div key={i} style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "10px 14px" }}>
                            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                              <div style={{ flex: 1 }}>
                                <div style={{ fontSize: 13, fontWeight: 500, color: C.white, marginBottom: 3 }}>{ex.text}</div>
                                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                                  {ex.sets && <span style={{ ...mono, fontSize: 11, color: C.orange }}>{ex.sets}</span>}
                                  <span style={{ ...mono, fontSize: 10, color: C.muted }}>{ex.category}</span>
                                  {ex.fromWeek != null && <span style={{ ...mono, fontSize: 10, color: "#4a7aab", background: "rgba(91,127,166,0.1)", padding: "2px 6px", borderRadius: 3 }}>W{ex.fromWeek + 1} · Day {ex.fromDay + 1}</span>}
                                </div>
                                {ex.notes && <div style={{ ...mono, fontSize: 11, color: C.muted, fontStyle: "italic", marginTop: 4 }}>{ex.notes}</div>}
                              </div>
                              <button onClick={() => onOverflowChange(selected.id, overflow.filter((_, j) => j !== i))}
                                style={{ ...mono, fontSize: 11, padding: "4px 8px", borderRadius: 5, border: `1px solid ${C.border}`, background: "none", color: "#a05555", cursor: "pointer", flexShrink: 0 }}>✕</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : mode === "fatigue" ? (
            <div style={{ padding: "0 24px 40px", maxWidth: 700, margin: "0 auto", width: "100%" }}>
              <FatigueLog athlete={selected} isCoach={true} />
            </div>
          ) : (
            <AthleteView previewMode messages={messages} onOpenMessages={(exId, hint) => onOpenMessages(selected.id, exId, hint)} athlete={selected} plan={plans[selected.id]} progress={progress[selected.id]||{}}
              onProgressChange={(d,e,ep) => onProgressChange(selected.id,d,e,ep)}
              onOverflowChange={(ov) => onOverflowChange(selected.id,ov)}
              onEditExercise={(d,ex) => onEditExercise(selected.id,d,ex)}
              onLogout={()=>{}}
              sharedWeekIdx={sharedWeekIdx} setSharedWeekIdx={setSharedWeekIdx}
              sharedDay={sharedDay} setSharedDay={setSharedDay}
              darkMode={darkMode} onToggleDark={onToggleDark} />
          )}
        </div>
        )}
      </div>

      {editingAthlete && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, width: 380, maxWidth: "100%", padding: 28 }}>
            <div style={{ ...bebas, fontSize: 22, marginBottom: 18 }}>Edit Athlete</div>
            {[{label:"Name",key:"name"},{label:"Level",key:"level"}].map(f => (
              <div key={f.key} style={{ marginBottom: 14 }}>
                <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted, marginBottom: 5 }}>{f.label}</div>
                <input value={editingAthlete[f.key] || ""} onChange={e => setEditingAthlete(p=>({...p,[f.key]:e.target.value}))} style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "9px 12px", color: C.white, fontSize: 13, outline: "none" }} />
              </div>
            ))}
            <div style={{ marginBottom: 14 }}>
              <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted, marginBottom: 5 }}>Type</div>
              <select value={editingAthlete.type || "Youth Comp"} onChange={e => setEditingAthlete(p=>({...p,type:e.target.value}))} style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "9px 12px", color: C.white, fontSize: 13, outline: "none" }}>
                {["Youth Comp","Adult Performance","Adult Recreational"].map(t => <option key={t}>{t}</option>)}
              </select>
            </div>
            {SHOW_RECOVERY_TOOLS && <div style={{ marginBottom: 14 }}>
              <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted, marginBottom: 5 }}>Volume Tier</div>
              <select value={editingAthlete.volume_tier || DEFAULT_VOLUME_TIER} onChange={e => setEditingAthlete(p=>({...p,volume_tier:e.target.value}))} style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "9px 12px", color: C.white, fontSize: 13, outline: "none" }}>
                {VOLUME_TIERS.map(t => <option key={t.id} value={t.id}>{t.label} ({t.multiplier}×)</option>)}
              </select>
            </div>}
            <div style={{ marginBottom: 18 }}>
              <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted, marginBottom: 8 }}>Features</div>
              <label style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={editingAthlete.has_plan !== false} onChange={e => setEditingAthlete(p => ({ ...p, has_plan: e.target.checked }))} />
                <span style={{ fontSize: 13, color: C.white }}>Training plan</span>
              </label>
              {SHOW_RECOVERY_TOOLS && <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: !isAdmin && !editingAthlete.has_recoverbuddy ? "default" : "pointer", opacity: !isAdmin ? 0.6 : 1 }}>
                <input type="checkbox" checked={!!editingAthlete.has_recoverbuddy} disabled={!isAdmin} onChange={e => setEditingAthlete(p => ({ ...p, has_recoverbuddy: e.target.checked }))} />
                <span style={{ fontSize: 13, color: C.white }}>RecoverBuddy {!isAdmin && <span style={{ ...mono, fontSize: 9, color: C.muted, marginLeft: 6 }}>(admin only)</span>}</span>
              </label>}
              <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 6 }}>At least one feature must be enabled.</div>
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button onClick={() => setEditingAthlete(null)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
              <button onClick={() => {
                if (!editingAthlete.name.trim()) return;
                if (editingAthlete.has_plan === false && !editingAthlete.has_recoverbuddy) { alert(SHOW_RECOVERY_TOOLS ? "Enable at least one feature (Training plan or RecoverBuddy)." : "Training plan must be enabled."); return; }
                onUpdateAthlete({ ...editingAthlete, has_plan: editingAthlete.has_plan !== false, has_recoverbuddy: !!editingAthlete.has_recoverbuddy });
                setEditingAthlete(null);
              }} style={{ ...mono, fontSize: 11, padding: "8px 16px", background: C.orange, border: "none", borderRadius: 5, color: "#fff", cursor: "pointer" }}>Save</button>
            </div>
          </div>
        </div>
      )}

      {showAdd && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, width: 380, maxWidth: "100%", padding: 28 }}>
            <div style={{ ...bebas, fontSize: 22, marginBottom: 18 }}>Add Athlete</div>
            {[{label:"Name",key:"name",ph:"Alex Torres"},{label:"Level",key:"level",ph:"V7, 5.12a..."}].map(f => (
              <div key={f.key} style={{ marginBottom: 14 }}>
                <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted, marginBottom: 5 }}>{f.label}</div>
                <input value={newAthlete[f.key]} onChange={e => setNewAthlete(p=>({...p,[f.key]:e.target.value}))} placeholder={f.ph} style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "9px 12px", color: C.white, fontSize: 13, outline: "none" }} />
              </div>
            ))}
            <div style={{ marginBottom: 14 }}>
              <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted, marginBottom: 5 }}>Type</div>
              <select value={newAthlete.type} onChange={e => setNewAthlete(p=>({...p,type:e.target.value}))} style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "9px 12px", color: C.white, fontSize: 13, outline: "none" }}>
                {["Youth Comp","Adult Performance","Adult Recreational"].map(t => <option key={t}>{t}</option>)}
              </select>
            </div>
            {SHOW_RECOVERY_TOOLS && <div style={{ marginBottom: 14 }}>
              <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted, marginBottom: 5 }}>Volume Tier</div>
              <select value={newAthlete.volume_tier || DEFAULT_VOLUME_TIER} onChange={e => setNewAthlete(p=>({...p,volume_tier:e.target.value}))} style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "9px 12px", color: C.white, fontSize: 13, outline: "none" }}>
                {VOLUME_TIERS.map(t => <option key={t.id} value={t.id}>{t.label} ({t.multiplier}×)</option>)}
              </select>
            </div>}
            <div style={{ marginBottom: 18 }}>
              <div style={{ ...mono, fontSize: 10, textTransform: "uppercase", letterSpacing: 1, color: C.muted, marginBottom: 8 }}>Features</div>
              <label style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={newAthlete.has_plan !== false} onChange={e => setNewAthlete(p => ({ ...p, has_plan: e.target.checked }))} />
                <span style={{ fontSize: 13, color: C.white }}>Training plan</span>
              </label>
              {SHOW_RECOVERY_TOOLS && isAdmin && (
                <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
                  <input type="checkbox" checked={!!newAthlete.has_recoverbuddy} onChange={e => setNewAthlete(p => ({ ...p, has_recoverbuddy: e.target.checked }))} />
                  <span style={{ fontSize: 13, color: C.white }}>RecoverBuddy</span>
                </label>
              )}
              <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 6 }}>{SHOW_RECOVERY_TOOLS ? "RecoverBuddy adds the onboarding survey and recovery-only mode. " : ""}At least one feature must be enabled.</div>
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button onClick={() => setShowAdd(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
              <button onClick={() => {
                if (!newAthlete.name.trim()) return;
                if (newAthlete.has_plan === false && !newAthlete.has_recoverbuddy) { alert(SHOW_RECOVERY_TOOLS ? "Enable at least one feature (Training plan or RecoverBuddy)." : "Training plan must be enabled."); return; }
                onAddAthlete({ id: uid(), ...newAthlete, volume_tier: newAthlete.volume_tier || DEFAULT_VOLUME_TIER, has_plan: newAthlete.has_plan !== false, has_recoverbuddy: !!newAthlete.has_recoverbuddy, coach_id: coachId || 'admin' });
                setShowAdd(false);
                setNewAthlete({ name: "", type: "Youth Comp", level: "", volume_tier: DEFAULT_VOLUME_TIER, has_plan: true, has_recoverbuddy: false });
              }} style={{ ...mono, fontSize: 11, padding: "8px 16px", background: C.orange, border: "none", borderRadius: 5, color: "#fff", cursor: "pointer" }}>Add</button>
            </div>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, width: 340, maxWidth: "100%", padding: 28 }}>
            <div style={{ ...bebas, fontSize: 22, marginBottom: 8 }}>Remove Athlete?</div>
            <p style={{ fontSize: 13, color: C.muted, marginBottom: 20 }}>This will permanently remove <strong style={{ color: C.white }}>{athletes.find(x=>x.id===confirmDelete)?.name}</strong> and their plan.</p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button onClick={() => setConfirmDelete(null)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
              <button onClick={() => { onDeleteAthlete(confirmDelete); if(selectedId===confirmDelete) setSelectedId(null); setConfirmDelete(null); }} style={{ ...mono, fontSize: 11, padding: "8px 16px", background: "#a05555", border: "none", borderRadius: 5, color: "#fff", cursor: "pointer" }}>Remove</button>
            </div>
          </div>
        </div>
      )}

      {/* Archive block modal */}
      {showArchiveModal && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 12, width: "100%", maxWidth: 420, padding: 28 }}>
            {archiveStep === "label" ? (
              <>
                <div style={{ ...bebas, fontSize: 22, marginBottom: 6 }}>Archive This Block</div>
                <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 20, lineHeight: 1.6 }}>Give this block a name. All exercises, notes, and athlete progress will be saved.</p>
                <input autoFocus value={archiveLabel} onChange={e => setArchiveLabel(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && archiveLabel.trim() && setArchiveStep("structure")}
                  placeholder="e.g. Spring Block 2026..."
                  style={{ width: "100%", background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 6, padding: "10px 12px", color: C.white, fontSize: 14, outline: "none", marginBottom: 16 }} />
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <button onClick={() => setShowArchiveModal(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
                  <button onClick={() => { if (archiveLabel.trim()) setArchiveStep("structure"); }} disabled={!archiveLabel.trim()}
                    style={{ ...mono, fontSize: 11, padding: "8px 16px", background: archiveLabel.trim() ? C.orange : C.gray3, border: "none", borderRadius: 5, color: "#fff", cursor: archiveLabel.trim() ? "pointer" : "default" }}>Next →</button>
                </div>
              </>
            ) : (
              <>
                <div style={{ ...bebas, fontSize: 22, marginBottom: 6 }}>Start New Block</div>
                <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 20, lineHeight: 1.6 }}>How would you like to start the new block?</p>
                <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 20 }}>
                  <button onClick={() => saveArchive(false)} disabled={archiveSaving}
                    style={{ textAlign: "left", padding: "14px 16px", borderRadius: 8, border: `1px solid ${C.border}`, background: C.gray2, cursor: "pointer" }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: C.white, marginBottom: 3 }}>Start fresh</div>
                    <div style={{ ...mono, fontSize: 11, color: C.muted }}>Blank plan — one empty week and day</div>
                  </button>
                  <button onClick={() => saveArchive(true)} disabled={archiveSaving}
                    style={{ textAlign: "left", padding: "14px 16px", borderRadius: 8, border: `1px solid ${C.orange}`, background: "rgba(61,158,122,0.06)", cursor: "pointer" }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: C.orange, marginBottom: 3 }}>Keep structure</div>
                    <div style={{ ...mono, fontSize: 11, color: C.muted }}>Copy weeks, days, and exercises — clear progress and block info</div>
                  </button>
                </div>
                {archiveSaving && <div style={{ ...mono, fontSize: 11, color: C.muted, textAlign: "center" }}>Archiving...</div>}
                <button onClick={() => setArchiveStep("label")} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>← Back</button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Archive list modal */}
      {showArchiveList && !viewingArchive && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, width: 500, maxWidth: "100%", maxHeight: "80vh", overflow: "auto", padding: 28 }}>
            <div style={{ ...bebas, fontSize: 22, marginBottom: 4 }}>Archived Blocks</div>
            <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 20 }}>{athletes.find(a => a.id === selectedId)?.name} — tap a block to view it.</p>
            {loadingArchives && <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 24 }}>Loading...</div>}
            {!loadingArchives && archives.length === 0 && <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 24 }}>No archived blocks yet.</div>}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {archives.map(a => {
                const d = new Date(a.archived_at);
                const weekCount = a.plan_data?.weeks?.length || 0;
                const exCount = (a.plan_data?.weeks || []).reduce((n, w) => n + (w.days || []).reduce((m, d2) => m + (d2.exercises || []).length, 0), 0);
                return (
                  <button key={a.id} onClick={() => setViewingArchive(a)}
                    style={{ textAlign: "left", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 16px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: C.white, marginBottom: 3 }}>{a.label}</div>
                      <div style={{ ...mono, fontSize: 10, color: C.muted }}>{weekCount} weeks · {exCount} exercises · {d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</div>
                    </div>
                    <span style={{ ...mono, fontSize: 18, color: C.muted }}>›</span>
                  </button>
                );
              })}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
              <button onClick={() => setShowArchiveList(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* View archived block — read-only */}
      {viewingArchive && (
        <div style={{ position: "fixed", inset: 0, background: C.black, zIndex: 500, display: "flex", flexDirection: "column", overflowY: "auto" }}>
          <div style={{ background: C.gray, borderBottom: `1px solid ${C.border}`, padding: "14px 20px", display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
            <button onClick={() => setViewingArchive(null)} style={{ ...mono, fontSize: 13, padding: "8px 12px", background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: C.white, cursor: "pointer" }}>‹ Back</button>
            <div>
              <div style={{ ...bebas, fontSize: 20, color: C.white }}>{viewingArchive.label}</div>
              <div style={{ ...mono, fontSize: 10, color: C.muted }}>{athletes.find(a => a.id === selectedId)?.name} · Archived {new Date(viewingArchive.archived_at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}</div>
            </div>
          </div>
          <div style={{ flex: 1, padding: "24px 20px", maxWidth: 700, margin: "0 auto", width: "100%" }}>
            {viewingArchive.plan_data?.blockNotes && (
              <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "14px 16px", marginBottom: 20 }}>
                <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>Block Notes</div>
                <div style={{ fontSize: 13, color: C.white, lineHeight: 1.6 }}>{renderMarkdown(viewingArchive.plan_data.blockNotes, C.white)}</div>
              </div>
            )}
            {(viewingArchive.plan_data?.weeks || []).map((wk, wi) => (
              <div key={wi} style={{ marginBottom: 28 }}>
                <div style={{ ...bebas, fontSize: 20, color: C.orange, marginBottom: 12 }}>{wk.label}</div>
                {(wk.days || []).map((day, di) => {
                  const progKey = `w${wi}_d${di}`;
                  const dayProg = (viewingArchive.progress_data || {})[progKey] || {};
                  return (
                    <div key={di} style={{ marginBottom: 16 }}>
                      <div style={{ ...mono, fontSize: 11, color: C.muted, fontWeight: 600, marginBottom: 8, textTransform: "uppercase", letterSpacing: 1 }}>{day.label}</div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {(day.exercises || []).map(ex => {
                          const ep = dayProg[ex.id] || {};
                          return (
                            <div key={ex.id} style={{ background: ep.checked ? "rgba(61,158,122,0.06)" : C.gray, border: `1px solid ${ep.checked ? "rgba(61,158,122,0.4)" : C.border}`, borderRadius: 8, padding: "12px 14px" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: ex.notes || ep.note ? 6 : 0 }}>
                                <div style={{ width: 22, height: 22, borderRadius: 5, border: `2px solid ${ep.checked ? "#2aaa5e" : C.gray3}`, background: ep.checked ? "#2aaa5e" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                                  {ep.checked && <span style={{ color: "#fff", fontSize: 12, fontWeight: 700 }}>✓</span>}
                                </div>
                                <div style={{ flex: 1 }}>
                                  <div style={{ fontSize: 14, fontWeight: 500, color: ep.checked ? C.muted : C.white, textDecoration: ep.checked ? "line-through" : "none" }}>{ex.text}</div>
                                  {ex.sets && <div style={{ ...mono, fontSize: 12, color: C.orange }}>{ex.sets}</div>}
                                </div>
                              </div>
                              {ex.notes && <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5, marginBottom: ep.note ? 4 : 0 }}>{ex.notes}</div>}
                              {ep.note && (
                <div style={{ marginTop: 4 }}>
                  <div style={{ ...mono, fontSize: 11, color: C.purple, fontStyle: "italic", background: "rgba(91,127,166,0.08)", padding: "5px 8px", borderRadius: ep._coachReply ? "5px 5px 0 0" : 5 }}>📝 {ep.note}</div>
                  {ep._coachReply && <div style={{ ...mono, fontSize: 11, color: C.orange, background: "rgba(61,158,122,0.08)", padding: "5px 8px", borderRadius: "0 0 5px 5px", borderTop: `1px solid ${C.border}` }}>💬 Coach: {ep._coachReply}</div>}
                </div>
              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {showBackups && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, width: 480, maxWidth: "100%", maxHeight: "80vh", overflow: "auto", padding: 28 }}>
            <div style={{ ...bebas, fontSize: 22, marginBottom: 4 }}>Restore Backup</div>
            <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 20 }}>
              {athletes.find(a=>a.id===selectedId)?.name} — last 10 saves. Restoring will overwrite the current plan.
            </p>
            {loadingBackups && <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 24 }}>Loading...</div>}
            {!loadingBackups && backups.length === 0 && <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 24 }}>No backups yet. They appear after the first save.</div>}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {backups.map(b => {
                const d = new Date(b.saved_at);
                const weekCount = b.data?.weeks?.length || 0;
                const hasNotes = !!b.data?.blockNotes;
                const hasImage = !!b.data?.blockImageUrl;
                return (
                  <div key={b.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, color: C.white, marginBottom: 3 }}>
                        {d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} · {d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
                      </div>
                      <div style={{ ...mono, fontSize: 10, color: C.muted, display: "flex", gap: 10 }}>
                        <span>{weekCount} week{weekCount!==1?"s":""}</span>
                        {hasNotes && <span style={{ color: C.orange }}>● notes</span>}
                        {hasImage && <span style={{ color: C.purple }}>● image</span>}
                      </div>
                    </div>
                    <button onClick={() => restoreBackup(b)} style={{ ...mono, fontSize: 11, padding: "7px 14px", background: C.orange, border: "none", borderRadius: 5, color: "#fff", cursor: "pointer" }}>Restore</button>
                  </div>
                );
              })}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
              <button onClick={() => setShowBackups(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Close</button>
            </div>
          </div>
        </div>
      )}

      {showLibrary && isAdmin && <LibraryBoard isMobile={isMobile} plans={plans} onClose={() => setShowLibrary(false)} />}
      {showSorter && isAdmin && <LibrarySorter isMobile={isMobile} onClose={() => setShowSorter(false)} />}
      {showTemplates && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, width: 520, maxWidth: "100%", maxHeight: "85vh", overflow: "auto", padding: 28 }}>
            <div style={{ ...bebas, fontSize: 22, marginBottom: 4 }}>Templates</div>
            <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 20 }}>Save days, weeks, and full blocks as reusable templates. Apply them to any athlete.</p>
            {templates.length === 0 && (
              <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 24 }}>
                No templates yet. Save a day, week, or block using the ★ buttons in the plan editor.
              </div>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {["block","week","day"].map(type => {
                const group = templates.filter(t => t.type === type);
                if (group.length === 0) return null;
                return (
                  <div key={type}>
                    <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 6, marginTop: 4 }}>{type} templates</div>
                    {group.map(t => {
                      let summary;
                      if (t.type === "block") {
                        const ws = t.data?.weeks || [];
                        const totalDays = ws.reduce((n, w) => n + (w.days?.length || 0), 0);
                        const totalExs = ws.reduce((n, w) => n + (w.days?.reduce((m, d) => m + (d.exercises?.length || 0), 0) || 0), 0);
                        summary = `${ws.length} weeks · ${totalDays} days · ${totalExs} exercises`;
                      } else if (t.type === "week") {
                        summary = `${t.data.days?.length || 0} days · ${t.data.days?.reduce((n,d) => n + (d.exercises?.length||0), 0)} exercises`;
                      } else {
                        summary = `${t.data.exercises?.length || 0} exercises`;
                      }
                      return (
                        <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, marginBottom: 5 }}>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontSize: 13, fontWeight: 500, color: C.white }}>{t.name}</div>
                            <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 2 }}>{summary}</div>
                          </div>
                          <button onClick={() => onDeleteTemplate(t.id)} style={{ ...mono, fontSize: 10, padding: "5px 10px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: "#a05555", cursor: "pointer" }}>✕</button>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
              <button onClick={() => setShowTemplates(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* v32: floating per-coach to-do — stays open beside the plan editor */}
      <button onClick={() => setShowTodo(v => !v)} title="My to-do note"
        style={{ position: "fixed", bottom: 18, right: 18, zIndex: 740, width: 44, height: 44, borderRadius: "50%", border: `1px solid ${showTodo ? C.orange : C.border}`, background: showTodo ? "rgba(61,158,122,0.15)" : C.gray, color: showTodo ? C.orange : C.muted, fontSize: 18, cursor: "pointer", boxShadow: "0 2px 10px rgba(0,0,0,0.35)" }}>
        📝
      </button>
      {showTodo && (
        <div style={{ position: "fixed", bottom: 70, right: 18, zIndex: 740, width: 300, maxWidth: "calc(100vw - 36px)", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 10, boxShadow: "0 4px 18px rgba(0,0,0,0.45)", display: "flex", flexDirection: "column", overflow: "hidden" }}>
          <div style={{ padding: "10px 14px", borderBottom: `1px solid ${C.border}`, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>📝 My to-do</span>
            <span style={{ ...mono, fontSize: 9, color: todoSavedFlash ? "#2aaa5e" : "transparent" }}>saved ✓</span>
          </div>
          <textarea value={todoText} onChange={e => onTodoChange(e.target.value)}
            placeholder={todoLoaded ? "add rope training sessions to Tyrone's week…" : "loading…"}
            disabled={!todoLoaded}
            style={{ width: "100%", height: 190, background: C.gray2, border: "none", outline: "none", resize: "vertical", padding: "12px 14px", color: C.white, fontSize: 12.5, lineHeight: 1.55, fontFamily: "inherit", boxSizing: "border-box" }} />
        </div>
      )}
      {showBilling && isAdmin && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 800, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }} onClick={() => setShowBilling(false)}>
          <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 12, width: "100%", maxWidth: 520, maxHeight: "80vh", display: "flex", flexDirection: "column", overflow: "hidden" }} onClick={e => e.stopPropagation()}>
            <div style={{ padding: "20px 24px 16px", borderBottom: `1px solid ${C.border}`, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <div style={{ ...bebas, fontSize: 22, color: C.white }}>💳 Billing</div>
                <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 2 }}>Monthly, per-athlete bill day. Admin only.</div>
              </div>
              <button onClick={() => setShowBilling(false)} style={{ background: "none", border: "none", color: C.muted, fontSize: 22, cursor: "pointer", lineHeight: 1 }}>✕</button>
            </div>
            <div style={{ overflowY: "auto", flex: 1, padding: "16px 24px" }}>
              {rosterAthletes.filter(a => ![TEMPLATE_CREATOR_ID, VOLUME_TIERS_PAGE_ID, SIMULATOR_PAGE_ID, ATHLETE_LOGS_PAGE_ID].includes(a.id)).map(a => {
                const b = billingMap[a.id] || {};
                const info = billingInfo(b.bill_day, b.last_marked);
                const fmt = d => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
                return (
                  <div key={a.id} style={{ background: C.gray2, border: `1px solid ${info.state === "due" ? C.orange : C.border}`, borderRadius: 8, padding: "12px 14px", marginBottom: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                      <span style={{ ...bebas, fontSize: 16, color: C.white }}>{a.name}</span>
                      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <label style={{ ...mono, fontSize: 10, color: C.muted }}>Bill day</label>
                        <input type="number" min={1} max={31} value={b.bill_day || ""} placeholder="—"
                          onChange={e => {
                            const v = e.target.value ? Math.max(1, Math.min(31, parseInt(e.target.value, 10) || 0)) : null;
                            setBillingMap(prev => ({ ...prev, [a.id]: { ...(prev[a.id] || { athlete_id: a.id }), bill_day: v } }));
                            dbUpsertBilling(a.id, { bill_day: v });
                          }}
                          style={{ width: 52, background: C.gray, border: `1px solid ${C.border}`, borderRadius: 6, padding: "5px 8px", color: C.white, fontSize: 12, outline: "none", textAlign: "center" }} />
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 8, flexWrap: "wrap" }}>
                      {info.state === "unset" && <span style={{ ...mono, fontSize: 10, color: C.muted }}>No bill day set</span>}
                      {info.state === "paid" && <span style={{ ...mono, fontSize: 10, color: "#2aaa5e", background: "rgba(42,170,94,0.1)", border: "1px solid rgba(42,170,94,0.3)", borderRadius: 5, padding: "3px 8px" }}>✓ Charged — next due {fmt(info.nextDue)}</span>}
                      {info.state === "due" && <span style={{ ...mono, fontSize: 10, color: "#fff", background: info.daysOver > 0 ? "#c0392b" : C.orange, borderRadius: 5, padding: "3px 8px" }}>{info.daysOver > 0 ? `Overdue ${info.daysOver} day${info.daysOver === 1 ? "" : "s"} (was ${fmt(info.lastDue)})` : "Due today"}</span>}
                      {info.state === "due" && (
                        <button onClick={() => {
                          const today = new Date().toLocaleDateString("en-CA");
                          setBillingMap(prev => ({ ...prev, [a.id]: { ...(prev[a.id] || { athlete_id: a.id }), last_marked: today } }));
                          dbUpsertBilling(a.id, { last_marked: today, bill_day: b.bill_day || null });
                        }} style={{ ...mono, fontSize: 11, padding: "6px 12px", borderRadius: 6, border: "none", background: C.orange, color: "#fff", cursor: "pointer" }}>✓ Mark charged</button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {mineDraft && isAdmin && (() => {
        const groups = {};
        athletes.forEach(a => { const g = a.coach_id === "admin" ? "Assigned to you" : !a.coach_id ? "No coach" : `${coachNameFor(a.coach_id)}'s athletes`; (groups[g] = groups[g] || []).push(a); });
        const order = Object.keys(groups).sort((x, y) => (x === "Assigned to you" ? -1 : y === "Assigned to you" ? 1 : x.localeCompare(y)));
        const toggle = id => setMineDraft(d => { const n = new Set(d); n.has(id) ? n.delete(id) : n.add(id); return n; });
        return (
          <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 900, display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center", padding: isMobile ? 0 : 20 }}
            onClick={() => { if (!mineSaving) setMineDraft(null); }}>
            <div onClick={e => e.stopPropagation()} style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: isMobile ? "14px 14px 0 0" : 12, width: "100%", maxWidth: isMobile ? "none" : 440, maxHeight: isMobile ? "92dvh" : "80vh", display: "flex", flexDirection: "column" }}>
              <div style={{ padding: "18px 20px 12px", borderBottom: `1px solid ${C.border}` }}>
                <div style={{ ...bebas, fontSize: 22, color: C.white }}>My athletes</div>
                <div style={{ ...mono, fontSize: 11, color: C.muted, marginTop: 4, lineHeight: 1.5 }}>Ticked athletes show in your list, calendar, Messages, Billing and Passwords. The rest show only with "Other coaches' athletes" on. Nobody's coach changes.</div>
              </div>
              <div style={{ flex: 1, overflowY: "auto", padding: "8px 20px" }}>
                {order.map(g => (
                  <div key={g} style={{ marginBottom: 10 }}>
                    <div style={{ ...mono, fontSize: 9, textTransform: "uppercase", letterSpacing: 1.5, color: C.muted, padding: "8px 0 4px" }}>{g}</div>
                    {groups[g].map(a => (
                      <label key={a.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: isMobile ? "10px 2px" : "6px 2px", cursor: "pointer", fontSize: 14, color: mineDraft.has(a.id) ? C.white : C.muted }}>
                        <input type="checkbox" checked={mineDraft.has(a.id)} onChange={() => toggle(a.id)} style={{ width: 18, height: 18, margin: 0, accentColor: C.orange }} />
                        {a.name}
                      </label>
                    ))}
                  </div>
                ))}
              </div>
              <div style={{ padding: "12px 20px", borderTop: `1px solid ${C.border}`, display: "flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
                {mineError && <span style={{ ...mono, fontSize: 11, color: "#c0392b", marginRight: "auto" }}>{mineError}</span>}
                <button onClick={() => setMineDraft(null)} disabled={mineSaving} style={btnS(false)}>Cancel</button>
                <button onClick={saveChooseMine} disabled={mineSaving} style={{ ...btnS(true), background: C.orange, color: "#fff", border: "none" }}>{mineSaving ? "Saving…" : `Save (${mineDraft.size})`}</button>
              </div>
            </div>
          </div>
        );
      })()}
      {showCoaches && isAdmin && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 10, width: 480, maxWidth: "100%", maxHeight: "85vh", overflow: "auto", padding: 28 }}>
            <div style={{ ...bebas, fontSize: 22, marginBottom: 4 }}>Coaches</div>
            <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 20 }}>Each coach can only see and manage their own athletes.</p>

            {/* Existing coaches */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 20 }}>
              {coaches.map(c => (
                <div key={c.id} style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 14px" }}>
                  {editingCoach?.id === c.id ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <input value={editingCoach.name} onChange={e => setEditingCoach(ec => ({...ec, name: e.target.value}))}
                        style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "7px 10px", color: C.white, fontSize: 13, outline: "none" }} />
                      <input value={editingCoach.password || ""} onChange={e => setEditingCoach(ec => ({...ec, password: e.target.value}))}
                        placeholder="New password (leave blank to keep)" style={{ background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "7px 10px", color: C.white, fontSize: 13, outline: "none" }} />
                      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                        <button onClick={() => setEditingCoach(null)} style={{ ...mono, fontSize: 11, padding: "6px 12px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
                        <button onClick={() => { onUpdateCoach(editingCoach); setEditingCoach(null); }} style={{ ...mono, fontSize: 11, padding: "6px 14px", background: C.orange, border: "none", borderRadius: 5, color: "#fff", cursor: "pointer" }}>Save</button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, color: C.white }}>{c.name}</div>
                        <div style={{ ...mono, fontSize: 10, color: C.muted, marginTop: 2 }}>
                          {(allAthletes || athletes).filter(a => a.coach_id === c.id).length} athlete{(allAthletes || athletes).filter(a => a.coach_id === c.id).length !== 1 ? "s" : ""}
                        </div>
                      </div>
                      <button onClick={() => setEditingCoach({ id: c.id, name: c.name, password: "" })} style={{ ...mono, fontSize: 10, padding: "5px 10px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>✎ Edit</button>
                      <button onClick={() => { if(window.confirm(`Remove ${c.name}?`)) onDeleteCoach(c.id); }} style={{ ...mono, fontSize: 10, padding: "5px 10px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: "#a05555", cursor: "pointer" }}>✕</button>
                    </div>
                  )}
                </div>
              ))}
              {coaches.length === 0 && <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: "center", padding: 16 }}>No coaches yet.</div>}
            </div>

            {/* Add new coach */}
            <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 16, marginBottom: 16 }}>
              <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>Add Coach</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input value={newCoach.name} onChange={e => setNewCoach(c => ({...c, name: e.target.value}))}
                  placeholder="Name" style={{ flex: 1, minWidth: 120, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "8px 10px", color: C.white, fontSize: 13, outline: "none" }} />
                <input value={newCoach.password} onChange={e => setNewCoach(c => ({...c, password: e.target.value}))}
                  placeholder="Password" style={{ flex: 1, minWidth: 120, background: C.gray2, border: `1px solid ${C.border}`, borderRadius: 5, padding: "8px 10px", color: C.white, fontSize: 13, outline: "none" }} />
                <button onClick={() => {
                  if (!newCoach.name.trim() || !newCoach.password.trim()) return;
                  onAddCoach({ id: uid(), name: newCoach.name.trim(), password: newCoach.password.trim() });
                  setNewCoach({ name: "", password: "" });
                }} style={{ ...mono, fontSize: 11, padding: "8px 16px", background: C.orange, border: "none", borderRadius: 5, color: "#fff", cursor: "pointer" }}>Add</button>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button onClick={() => setShowCoaches(false)} style={{ ...mono, fontSize: 11, padding: "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Close</button>
            </div>
          </div>
        </div>
      )}

      {seasonFor && (() => {
        const a = athletes.find(x => x.id === seasonFor) || (allAthletes || []).find(x => x.id === seasonFor);
        return a ? <SeasonEditor key={seasonFor} athlete={a} entry={seasons[seasonFor]} onSave={entry => saveSeasonFor(seasonFor, entry)} onClose={() => setSeasonFor(null)} /> : null;
      })()}
      {showPasswords && (() => {
        // v46: phone-friendly. Inputs at 16px (iOS zooms anything smaller and
        // the PWA can't zoom back), no auto-capitalise/correct (iOS capitalised
        // the first letter, which then failed the login), name above
        // the box on phones, a filter, and Save pinned at the bottom so the
        // keyboard can't hide it.
        const pwInput = { width: "100%", boxSizing: "border-box", background: C.gray, border: `1px solid ${C.border}`, borderRadius: 6, padding: isMobile ? "11px 12px" : "7px 10px", color: C.white, fontSize: isMobile ? 16 : 12, outline: "none", ...mono };
        const noAuto = { autoCapitalize: "none", autoCorrect: "off", spellCheck: false, autoComplete: "off" };
        const q = pwFilter.trim().toLowerCase();
        const focusA = pwFocusId ? athletes.find(a => a.id === pwFocusId) : null;
        const rest = rosterAthletes.filter(a => a.id !== pwFocusId && (!q || (a.name || "").toLowerCase().includes(q)));
        const row = (a, highlight) => (
          <div key={a.id} style={{ display: "flex", flexDirection: isMobile ? "column" : "row", alignItems: isMobile ? "stretch" : "center", gap: isMobile ? 6 : 10, marginBottom: isMobile ? 14 : 10, ...(highlight ? { padding: 12, borderRadius: 8, border: `1px solid ${C.orange}`, background: "rgba(61,158,122,0.06)" } : {}) }}>
            <div style={{ flex: isMobile ? "none" : 1, fontSize: isMobile ? 14 : 13, fontWeight: 500, color: C.white, minWidth: 100 }}>
              {a.name}{!credentials[a.id] && !(draftCreds[a.id] || "").trim() && <span style={{ ...mono, fontSize: 10, color: "#a05555", marginLeft: 8 }}>no password</span>}
            </div>
            <input type="text" {...noAuto} value={draftCreds[a.id] || ""} onChange={e => setDraftCreds(d => ({ ...d, [a.id]: e.target.value }))} placeholder={credentials[a.id] ? "Set. Type a new one to change" : "Set password..."} style={{ ...pwInput, flex: isMobile ? "none" : 1 }} />
          </div>
        );
        return (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 400, display: "flex", alignItems: isMobile ? "stretch" : "center", justifyContent: "center", padding: isMobile ? 0 : 20 }}>
          <div style={{ background: C.gray2, border: isMobile ? "none" : `1px solid ${C.border}`, borderRadius: isMobile ? 0 : 10, width: isMobile ? "100%" : 440, maxWidth: "100%", height: isMobile ? "100%" : "auto", maxHeight: isMobile ? "100%" : "85vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
            <div style={{ flex: 1, overflowY: "auto", WebkitOverflowScrolling: "touch", padding: isMobile ? "20px 16px 12px" : "28px 28px 12px" }}>
              <div style={{ ...bebas, fontSize: 22, marginBottom: 6 }}>Passwords</div>
              <p style={{ ...mono, fontSize: 11, color: C.muted, marginBottom: 20 }}>Passwords are stored securely and can't be shown. Type a new one to replace it.</p>
              {focusA && row(focusA, true)}
              {isAdmin && !focusA && (
                <div style={{ marginBottom: 20, paddingBottom: 20, borderBottom: `1px solid ${C.border}` }}>
                  <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, marginBottom: 6 }}>Admin Password</div>
                  <input type="text" {...noAuto} value={draftCoachPw} onChange={e => setDraftCoachPw(e.target.value)} placeholder="Type a new admin password to change it" style={pwInput} />
                </div>
              )}
              <div style={{ ...mono, fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: 1, margin: focusA ? "8px 0 10px" : "0 0 10px" }}>{focusA ? "Other athletes" : "Athlete Passwords"}</div>
              <input type="search" {...noAuto} value={pwFilter} onChange={e => setPwFilter(e.target.value)} placeholder="Find athlete..." style={{ ...pwInput, marginBottom: 14, background: "none" }} />
              {rest.map(a => row(a, false))}
              {rest.length === 0 && <p style={{ ...mono, fontSize: 11, color: C.muted }}>No athletes match.</p>}
            </div>
            <div style={{ flexShrink: 0, borderTop: `1px solid ${C.border}`, padding: isMobile ? "12px 16px calc(12px + env(safe-area-inset-bottom))" : "14px 28px 20px", display: "flex", gap: 8, justifyContent: "flex-end", alignItems: "center", background: C.gray2 }}>
              {pwError && <span style={{ ...mono, fontSize: 11, color: "#a05555", marginRight: "auto" }}>{pwError}</span>}
              <button onClick={() => setShowPasswords(false)} style={{ ...mono, fontSize: isMobile ? 13 : 11, padding: isMobile ? "12px 18px" : "8px 14px", background: "none", border: `1px solid ${C.border}`, borderRadius: 5, color: C.muted, cursor: "pointer" }}>Cancel</button>
              <button onClick={savePasswords} disabled={savingPw} style={{ ...mono, fontSize: isMobile ? 13 : 11, padding: isMobile ? "12px 22px" : "8px 16px", background: C.orange, border: "none", borderRadius: 5, color: "#fff", cursor: "pointer" }}>{savingPw ? "Saving..." : "Save"}</button>
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}

// ── ERROR BOUNDARY ───────────────────────────────────────────────────────────
class AppErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { hasError: false }; }
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(err) { console.error('[AppErrorBoundary]', err); }
  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div style={{ minHeight: '100vh', background: C.black, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 32, gap: 20 }}>
        <div style={{ ...bebas, fontSize: 28, letterSpacing: 2, color: C.white }}>ROCK POINT <span style={{ color: C.orange }}>COACHING</span></div>
        <div style={{ fontSize: 14, color: C.muted, textAlign: 'center', lineHeight: 1.6, maxWidth: 300 }}>Something went wrong. Tap below to log out and try again.</div>
        <button onClick={() => {
          try { localStorage.removeItem('rp_session'); } catch(e) {}
          this.setState({ hasError: false });
          const reload = () => window.location.reload();
          sb.auth.signOut().then(reload, reload);
        }} style={{ ...mono, fontSize: 13, padding: '12px 28px', borderRadius: 8, border: 'none', background: C.orange, color: '#fff', cursor: 'pointer' }}>
          Log Out &amp; Reload
        </button>
      </div>
    );
  }
}

// ── MAIN APP ──────────────────────────────────────────────────────────────────
function AppInner() {
  const [darkMode, setDarkMode] = useState(_darkMode);
  C = darkMode ? DARK : LIGHT;
  updateGlobalStyles();
  const [loading, setLoading] = useState(true);
  const [athletes, setAthletes] = useState([]);
  const [plans, setPlans] = useState({});
  const [progress, setProgress] = useState({});
  const [credentials, setCredentials] = useState({});
  const [coaches, setCoaches] = useState([]);
  const [templates, setTemplates] = useState([]);
  // The session comes only from a real Supabase sign-in (the role and ids
  // are in the account's app_metadata, which only the server can set).
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  useEffect(() => {
    // The old sign-in kept a hand-made session in localStorage; drop it.
    try { localStorage.removeItem("rp_session"); } catch(e) {}
    let cancelled = false;
    sb.auth.getSession()
      .then(({ data }) => { if (!cancelled) setSession(sessionFromAuth(data?.session)); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setAuthReady(true); });
    const { data: sub } = sb.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") setSession(null);
    });
    return () => { cancelled = true; sub?.subscription?.unsubscribe(); };
  }, []);
  // Admin only: open any athlete's full app view without their password.
  // The access rules let the admin account read every athlete's data.
  const [viewAsId, setViewAsId] = useState(null);
  const signOut = useCallback(() => {
    setViewAsId(null);
    setSession(null);
    sb.auth.signOut().catch(() => {});
  }, []);
  const sessionKey = session ? `${session.role}:${session.athleteId || ""}:${session.coachId || ""}:${session.isAdmin ? 1 : 0}` : "";
  const [saved, setSaved] = useState(false);
  const sessionRoleRef = React.useRef(null);
  // Keep ref in sync so useCallback can read role without depending on session
  sessionRoleRef.current = session?.role || null;
  const [unreadComments, setUnreadComments] = useState([]);
  // v50: admin roster filter, shared by the coach view and Messages.
  const [showOthers, setShowOthers] = useState(() => { try { return localStorage.getItem("rp_show_other_coaches") === "1"; } catch (_) { return false; } });
  const toggleShowOthers = () => setShowOthers(v => { const n = !v; try { localStorage.setItem("rp_show_other_coaches", n ? "1" : "0"); } catch (_) {} return n; });
  const [myOverrides, setMyOverrides] = useState({ add: [], remove: [] });
  useEffect(() => {
    if (!session?.isAdmin) return;
    let alive = true;
    dbGetMyAthletes("admin").then(v => { if (alive) setMyOverrides(v); }).catch(() => {});
    return () => { alive = false; };
  }, [session?.isAdmin]);
  const saveMyOverrides = async ov => { await dbSaveMyAthletes("admin", ov); setMyOverrides(ov); };
  const isMine = React.useMemo(() => makeIsMine(myOverrides), [myOverrides]);
  const [athleteComments, setAthleteComments] = useState({});
  const [athleteUnreadReplies, setAthleteUnreadReplies] = useState([]); // coach replies the athlete hasn't seen
  const [showInbox, setShowInbox] = useState(false);
  const inboxMobile = useIsMobile(); // v42: inbox as a bottom sheet on phones
  // v49: messages
  const [messages, setMessages] = useState([]);
  const [messagesLoaded, setMessagesLoaded] = useState(false);
  const [msgView, setMsgView] = useState(null); // null = closed, else { athleteId, threadKey, hint }
  const plansRef = React.useRef({});
  const messagesRef = React.useRef([]); messagesRef.current = messages;
  const msgViewRef = React.useRef(null); msgViewRef.current = msgView;
  const sessionRef = React.useRef(null); sessionRef.current = session;
  const [inboxAthleteId, setInboxAthleteId] = useState(null);
  // Keyed by comment id — one draft per comment, not one shared string
  // (a single shared draft mirrored typing into every reply box).
  const [replyDrafts, setReplyDrafts] = useState({});
  const [replySavingId, setReplySavingId] = useState(null);

  // BUGFIX: the boot fetch previously had no error handling. If any of the
  // parallel Supabase requests rejected (flaky network on a cold PWA launch),
  // setLoading(false) was never reached and the app hung on "Loading..."
  // forever. Now: try/catch/finally + a visible retry state. bootAttempt in
  // the dependency array lets the Retry button re-run the whole effect.
  const [bootError, setBootError] = useState(false);
  const [bootAttempt, setBootAttempt] = useState(0);
  // v26: true only after the boot progress fetch succeeded. Guards every
  // whole-blob progress upsert — if progress never loaded, a single checkbox
  // tap would overwrite the athlete's entire history in the DB with just
  // that one entry. With this ref, such a write is refused instead.
  const progressLoadedRef = React.useRef(false);
  const [progressSaveFailures, setProgressSaveFailures] = useState(0);
  useEffect(() => onProgressSaveFailures(setProgressSaveFailures), []);
  // v46: coach read-receipts — refresh only the _meta part of each athlete's
  // progress (seen-state) on focus and every 60s. Never touches checkmarks.
  useEffect(() => {
    if (!session || session.role === "athlete") return;
    let cancelled = false;
    const pull = async () => {
      if (!progressLoadedRef.current) return;
      try {
        const { data, error } = await sb.from("progress").select("athlete_id, data");
        if (error || cancelled || !Array.isArray(data)) return;
        setProgress(prev => {
          let changed = false; const next = { ...prev };
          data.forEach(r => {
            const m = r?.data?._meta; if (!m) return;
            if (JSON.stringify((prev[r.athlete_id] || {})._meta) === JSON.stringify(m)) return;
            next[r.athlete_id] = { ...(prev[r.athlete_id] || {}), _meta: m }; changed = true;
          });
          return changed ? next : prev;
        });
      } catch (e) {}
    };
    const onVis = () => { if (document.visibilityState === "visible") pull(); };
    document.addEventListener("visibilitychange", onVis);
    const t = setInterval(pull, 60000);
    return () => { cancelled = true; document.removeEventListener("visibilitychange", onVis); clearInterval(t); };
  }, [session?.role]);
  useEffect(() => {
    if (!authReady) return;
    // Nothing loads until someone signs in: the data is only readable
    // by a signed-in coach or athlete.
    if (!session) {
      progressLoadedRef.current = false;
      setAthletes([]); setPlans({}); setProgress({}); setCredentials({}); setCoaches([]);
      setBootError(false);
      setLoading(false);
      return;
    }
    const isCoachSession = session.role === "coach";
    setLoading(true);
    (async () => {
      try {
      let [ath, pln, prg, creds, coachs, libCats, libExs] = await Promise.all([dbGetAthletes(), dbGetPlans(), dbGetProgress(), isCoachSession ? dbGetPasswordStatus() : Promise.resolve({}), dbGetCoaches(), dbGetLibraryCategories(), dbGetLibraryExercises()]);
      // Rebuild picker from the coach's sorted library (no-op until seeded)
      applyLibraryToPicker(libCats, libExs);
      setAthletes(ath);
      if (ath.length > 0) dbGetUnreadComments(ath.map(a => a.id)).then(setUnreadComments).catch(e => console.warn('[comments] unread fetch failed:', e)); setPlans(pln); setProgress(prg); progressLoadedRef.current = true; setCredentials(creds); setCoaches(coachs);
      // Validate sub-coach session — if coachId no longer exists, clear and show login
      setSession(prev => {
        if (!prev || prev.role !== 'coach' || prev.isAdmin) return prev;
        const valid = coachs.some(c => c.id === prev.coachId);
        if (!valid) { sb.auth.signOut().catch(() => {}); return null; }
        return prev;
      });
      // Daily backup on app load — runs once per day, uses 'daily' type so edit backups can't overwrite it
      const todayKey = localDateStr();
      // Guarded: localStorage throws in Safari private browsing / Lockdown
      // Mode; an uncaught throw here would abort the rest of the boot.
      let lastDailyBackup = null;
      try { lastDailyBackup = localStorage.getItem('lastDailyBackup'); } catch(_) {}
      if (lastDailyBackup !== todayKey) {
        Object.entries(pln).forEach(([aid, plan]) => {
          if (plan?.weeks?.length > 0) dbBackupPlan(aid, plan, 'daily');
        });
        Object.entries(prg).forEach(([aid, progress]) => {
          if (Object.keys(progress).length > 0) dbBackupProgress(aid, progress, 'daily');
        });
        // Daily fatigue log backup — fetch all logs per athlete and snapshot
        if (ath.length > 0) {
          sb.from("fatigue_logs").select("*").in("athlete_id", ath.map(a => a.id))
            .order("date", { ascending: false })
            .then(({ data: allFatigueLogs }) => {
              if (!allFatigueLogs) return;
              const byAthlete = {};
              allFatigueLogs.forEach(row => {
                (byAthlete[row.athlete_id] = byAthlete[row.athlete_id] || []).push(row);
              });
              Object.entries(byAthlete).forEach(([aid, logs]) => {
                if (logs.length > 0) dbBackupFatigueLogs(aid, logs, 'daily');
              });
            });
        }
        try { localStorage.setItem('lastDailyBackup', todayKey); } catch(_) {}
      }
      // ensure template creator has a plan
      if (isCoachSession && !pln[TEMPLATE_CREATOR_ID]) {
        const blankPlan = { weeks: [{ label: "Week 1", days: [{ label: "Day 1", exercises: [] }] }], published: [], blockStart: "", blockEnd: "", blockNotes: "" };
        await dbUpsertPlan(TEMPLATE_CREATOR_ID, blankPlan);
        pln[TEMPLATE_CREATOR_ID] = blankPlan;
      }
      setBootError(false);
      } catch(e) {
        console.error('[boot] initial data fetch failed:', e);
        setBootError(true);
      } finally {
        setLoading(false);
      }
    })();
  }, [bootAttempt, authReady, sessionKey]);

  // v26: auto-retry a failed boot every 8s — a PWA relaunched on flaky
  // Wi-Fi heals itself without the athlete tapping anything. Manual
  // Retry button remains for impatient thumbs.
  useEffect(() => {
    if (!bootError) return;
    const t = setTimeout(() => { setLoading(true); setBootAttempt(n => n + 1); }, 8000);
    return () => clearTimeout(t);
  }, [bootError, bootAttempt]);

  const flash = () => { setSaved(true); setTimeout(() => setSaved(false), 1800); };

  const lastBackup = React.useRef({});
  const lastProgressBackup = React.useRef({});
  const updatePlan = useCallback(async (id, plan) => {
    setPlans(prev => {
      const existing = prev[id];

      const merged = { ...existing, ...plan };
      // v50: date a block overview the moment it goes from empty to written.
      if (overviewKeyOf(merged) && !overviewKeyOf(existing) && !merged.blockOverviewCreatedAt) merged.blockOverviewCreatedAt = localDateStr();
      // Hard guard: never save a plan with no weeks
      if (merged.weeks && merged.weeks.length === 0) {
        console.warn('[updatePlan] Blocked: would save empty plan for', id);
        return prev;
      }
      // Hard guard: never save if weeks drop to less than half of existing
      if (existing?.weeks?.length > 2 && merged?.weeks?.length < Math.floor(existing.weeks.length / 2)) {
        console.warn('[updatePlan] Blocked: suspicious week drop from', existing.weeks.length, 'to', merged.weeks.length);
        return prev;
      }
      dbUpsertPlan(id, merged);
      // backup at most once per 2 min per athlete
      const now = Date.now();
      if (!lastBackup.current[id] || now - lastBackup.current[id] > 120000) {
        lastBackup.current[id] = now;
        dbBackupPlan(id, merged);
      }
      return { ...prev, [id]: merged };
    });
    flash();
  }, []);

  const publishWeeks = useCallback(async (id, publishedIndices) => {
    setPlans(prev => {
      const p = prev[id];
      // Guard: never publish if plan is missing or has no weeks
      if (!p || !p.weeks || p.weeks.length === 0) {
        console.warn('[publishWeeks] Blocked: plan missing or empty for', id);
        return prev;
      }
      // v33: store published indices sorted — canonical week order on disk
      const np = { ...prev, [id]: { ...p, published: [...publishedIndices].sort((a, b) => a - b) } };
      dbUpsertPlan(id, np[id]);
      return np;
    });
    flash();
  }, []);

  const updateProgress = useCallback(async (id, dayKey, exId, ep, commentDayKey = null) => {
    if (!progressLoadedRef.current) { console.warn('[progress] write blocked — progress was never successfully fetched this session'); return; }
    setProgress(prev => {
      const ap = prev[id] || {};
      const dp = ap[dayKey] || {};
      // v44: merge (not replace) so partial updates like a coach reply keep
      // the athlete's fields; the server merges the same way.
      const np = { ...prev, [id]: { ...ap, [dayKey]: { ...dp, [exId]: { ...(dp[exId] || {}), ...ep } } } };
      saveProgressEntry(id, dayKey, exId, ep);
      // Backup progress at most once per 2 min per athlete
      const now = Date.now();
      if (!lastProgressBackup.current[id] || now - lastProgressBackup.current[id] > 120000) {
        lastProgressBackup.current[id] = now;
        dbBackupProgress(id, np[id], 'edit');
      }
      return np;
    });
    if (ep?.note?.trim() && sessionRoleRef.current === 'athlete') {
      try {
        // Shared (multi-day) exercises save progress under "shared_<exId>",
        // which carries no week/day — commentDayKey supplies the day the
        // athlete was viewing so the note still reaches the coach inbox.
        const m = (commentDayKey || dayKey).match(/w(\d+)_d(\d+)/);
        if (m) dbSaveAthleteComment(id, parseInt(m[1]), parseInt(m[2]), exId, ep.note.trim());
      } catch(e) { console.warn('[comments] write failed:', e); }
    }
    // v49: the card note is also the athlete's training note in their message thread
    if (ep && typeof ep.note === "string" && sessionRoleRef.current === 'athlete') {
      const m = (commentDayKey || dayKey).match(/w(\d+)_d(\d+)/);
      if (m) {
        const week = parseInt(m[1]), day = parseInt(m[2]);
        const body = ep.note.trim();
        const name = findPlanExercise(plansRef.current[id], week, day, exId)?.text || null;
        queueNoteMessage({ athleteId: id, exerciseId: exId, week, day, name, body });
        setMessages(prev => {
          const i = prev.findIndex(x => x.athlete_id === id && x.exercise_id === exId && x.kind === "note");
          if (!body) return i < 0 ? prev : prev.filter((_, j) => j !== i);
          const now = new Date().toISOString();
          if (i >= 0) { const n = [...prev]; n[i] = { ...n[i], body, edited_at: now, done: false }; return n; }
          return [...prev, { id: "local-note-" + id + "-" + exId, athlete_id: id, author: "athlete", kind: "note", body, exercise_id: exId, plan_week: week, plan_day: day, exercise_name: name, created_at: now, read_by_athlete: true, read_by_coach: false, done: false }];
        });
      }
    }
  }, []);

  const updateOverflow = useCallback(async (id, ov) => {
    if (!progressLoadedRef.current) { console.warn('[progress] write blocked — progress was never successfully fetched this session'); return; }
    setProgress(prev => {
      const ap = prev[id] || {};
      const np = { ...prev, [id]: { ...ap, overflow: ov } };
      saveProgressEntry(id, "overflow", null, ov);
      return np;
    });
  }, []);

  const editExercise = useCallback(async (id, dayKey, updatedEx) => {
    if (dayKey === "overflow") {
      if (!progressLoadedRef.current) { console.warn('[progress] write blocked — progress was never successfully fetched this session'); return; }
      setProgress(prev => {
        const ap = prev[id] || {};
        const ov = (ap.overflow || []).map(e => e.id === updatedEx.id ? { ...e, ...updatedEx } : e);
        const np = { ...prev, [id]: { ...ap, overflow: ov } };
          saveProgressEntry(id, "overflow", null, ov);
        return np;
      });
    } else {
      // dayKey is like "w0_d2" for week 0, day 2
      const match = dayKey.match(/w(\d+)_d(\d+)/);
      if (match) {
        const wi = parseInt(match[1]), di = parseInt(match[2]);
        setPlans(prev => {
          const p = prev[id]; if (!p) return prev;
          const nw = p.weeks.map((wk, i) => i === wi ? { ...wk, days: wk.days.map((d, j) => j === di ? { ...d, exercises: d.exercises.map(e => e.id === updatedEx.id ? updatedEx : e) } : d) } : wk);
          const np = { ...prev, [id]: { ...p, weeks: nw } };
          dbUpsertPlan(id, np[id]);
          return np;
        });
      }
    }
    flash();
  }, []);

  const addAthlete = useCallback(async (a) => {
    const newPlan = { weeks: [{ label: "Week 1", days: [{ label: "Day 1", exercises: [] }] }], published: [], blockStart: "", blockEnd: "", blockNotes: "" };
    if (!a.coach_id) a = { ...a, coach_id: session?.isAdmin ? 'admin' : session?.coachId || null };
    await dbUpsertAthlete(a);
    await dbUpsertPlan(a.id, newPlan);
    setAthletes(prev => [...prev, a]);
    setPlans(prev => ({ ...prev, [a.id]: newPlan }));
  }, []);

  const saveTemplate = useCallback(async (name, type, data) => {
    const coachId = session?.coachId || null;
    const t = { id: uid(), coachId, name, type, data };
    await dbSaveTemplate(t);
    setTemplates(prev => [{ ...t, created_at: new Date().toISOString() }, ...prev]);
  }, [session]);

  const deleteTemplate = useCallback(async (id) => {
    await dbDeleteTemplate(id);
    setTemplates(prev => prev.filter(t => t.id !== id));
  }, []);

  const addCoach = useCallback(async (c) => {
    try { await dbAddCoach(c); } catch (e) { console.error('[coach] add failed:', e); window.alert("Couldn't add the coach. Check your connection and try again."); return; }
    setCoaches(prev => [...prev, { id: c.id, name: c.name }]);
  }, []);

  const deleteCoach = useCallback(async (id) => {
    await dbDeleteCoach(id);
    setCoaches(prev => prev.filter(c => c.id !== id));
  }, []);

  const updateCoach = useCallback(async (c) => {
    try {
      const name = (c.name || "").trim();
      if (name) await dbRenameCoach(c.id, name);
      const pw = (c.password || "").trim();
      if (pw) await dbSetPassword("coach", c.id, pw);
      if (name) setCoaches(prev => prev.map(x => x.id === c.id ? { ...x, name } : x));
    } catch (e) { console.error('[coach] update failed:', e); window.alert("Couldn't save the coach. Check your connection and try again."); }
  }, []);

  const deleteAthlete = useCallback(async (id) => {
    await dbDeleteAthlete(id);
    setAthletes(prev => prev.filter(a => a.id !== id));
  }, []);

  const updateAthlete = useCallback(async (a) => {
    await dbUpsertAthlete(a);
    setAthletes(prev => prev.map(x => x.id === a.id ? { ...x, ...a } : x));
  }, []);

  // load templates once session is known
  React.useEffect(() => {
    if (!session || session.role !== "coach") return;
    const coachId = session.isAdmin ? null : session.coachId;
    dbGetTemplates(coachId).then(setTemplates);
  }, [session?.coachId, session?.isAdmin]);

  // Fetch coach replies for athlete — must be before any conditional returns (Rules of Hooks)
  React.useEffect(() => {
    if (loading) return; // wait for plans so shared exercises are detectable
    if (session?.role !== 'athlete' || !session?.athleteId) return;
    dbGetCommentsForAthlete(session.athleteId).then(comments => {
      const replies = comments.filter(c => c.author === 'coach');
      if (!replies.length) return;
      const athletePlan = plans[session.athleteId];
      setProgress(prev => {
        const ap = { ...(prev[session.athleteId] || {}) };
        replies.forEach(r => {
          const dk = `w${r.plan_week}_d${r.plan_day}`;
          const exDef = findPlanExercise(athletePlan, r.plan_week, r.plan_day, r.exercise_id);
          const keys = exDef?.sharedDays?.length ? [dk, `shared_${r.exercise_id}`] : [dk];
          keys.forEach(k => {
            const dp = { ...(ap[k] || {}) };
            dp[r.exercise_id] = { ...(dp[r.exercise_id] || {}), _coachReply: r.body, _coachReplyUnread: r.read_by_athlete === false };
            ap[k] = dp;
          });
        });
        return { ...prev, [session.athleteId]: ap };
      });
      // Do NOT auto-mark read here — that silently wiped the unread state
      // before the athlete ever saw the reply. Marking happens via the
      // "new reply" banner in AthleteView (marked read per-reply via onReplySeen).
      setAthleteUnreadReplies(replies.filter(r => r.read_by_athlete === false));
    }).catch(e => console.warn('[comments] athlete fetch failed silently:', e));
  }, [loading, session?.athleteId, session?.role]);

  // v49: messages — load, keep live (realtime + 45s/foreground refresh)
  useEffect(() => { plansRef.current = plans; }, [plans]);
  const mergeMessages = useCallback((rows, replaceAll = false) => {
    setMessages(prev => {
      const byId = new Map((replaceAll ? prev.filter(m => String(m.id).startsWith("local-") || m._pending) : prev).map(m => [m.id, m]));
      rows.forEach(r => {
        if (r.kind === "note") {
          // a saved note replaces any optimistic copy of the same note
          for (const [k, v] of byId) if (v.kind === "note" && v.athlete_id === r.athlete_id && v.exercise_id === r.exercise_id && k !== r.id) byId.delete(k);
        }
        byId.set(r.id, { ...(byId.get(r.id) || {}), ...r, _pending: false });
      });
      return [...byId.values()];
    });
  }, []);
  useEffect(() => {
    if (loading || !session) return;
    const isAth = session.role === "athlete";
    const ids = isAth ? [session.athleteId] : (session.isAdmin ? null : athletes.filter(a => a.coach_id === session.coachId).map(a => a.id));
    if (!isAth && ids && !ids.length) { setMessagesLoaded(true); return; }
    let cancelled = false;
    const pull = async () => {
      try { const rows = await dbGetMessages(ids); if (!cancelled) { mergeMessages(rows, true); setMessagesLoaded(true); } }
      catch (e) { console.warn("[messages] load failed:", e); }
    };
    pull();
    let ch = null;
    try {
      ch = sb.channel("messages-" + (isAth ? session.athleteId : "coach"))
        .on("postgres_changes", { event: "*", schema: "public", table: "messages", ...(isAth ? { filter: `athlete_id=eq.${session.athleteId}` } : {}) }, (payload) => {
          if (payload.eventType === "DELETE") { const id = payload.old?.id; if (id) setMessages(prev => prev.filter(m => m.id !== id)); return; }
          const r = payload.new; if (!r) return;
          if (ids && !ids.includes(r.athlete_id)) return;
          mergeMessages([r]);
        })
        .subscribe();
    } catch (e) { console.warn("[messages] realtime unavailable:", e); }
    const onVis = () => { if (document.visibilityState === "visible") pull(); };
    document.addEventListener("visibilitychange", onVis);
    const t = setInterval(pull, 45000);
    return () => { cancelled = true; document.removeEventListener("visibilitychange", onVis); clearInterval(t); try { ch && sb.removeChannel(ch); } catch (e) {} };
  }, [loading, session?.role, session?.athleteId, session?.coachId, session?.isAdmin, athletes.length]);

  const sendMessage = useCallback(async (athleteId, exerciseId, body) => {
    const role = sessionRoleRef.current === "athlete" ? "athlete" : "coach";
    let loc = null;
    if (exerciseId) {
      const thread = sortMsgs(messagesRef.current.filter(m => m.athlete_id === athleteId && m.exercise_id === exerciseId));
      const withLoc = [...thread].reverse().find(m => m.plan_week != null);
      const hint = msgViewRef.current?.hint;
      loc = withLoc ? { week: withLoc.plan_week, day: withLoc.plan_day, name: [...thread].reverse().find(m => m.exercise_name)?.exercise_name }
                    : (hint ? { week: hint.week, day: hint.day, name: hint.name } : null);
      if (loc && !loc.name) loc.name = findPlanExercise(plansRef.current[athleteId], loc.week, loc.day, exerciseId)?.text || null;
    }
    const row = {
      id: newMsgId(), athlete_id: athleteId, author: role, kind: "message", body,
      coach_id: role === "coach" ? (sessionRef.current?.coachId || "admin") : null,
      exercise_id: exerciseId || null, plan_week: loc?.week ?? null, plan_day: loc?.day ?? null, exercise_name: loc?.name ?? null,
      created_at: new Date().toISOString(), read_by_coach: role === "coach", read_by_athlete: role === "athlete",
    };
    setMessages(prev => [...prev, { ...row, _pending: true }]);
    try { await dbInsertMessage(row); }
    catch (e) { setMessages(prev => prev.filter(m => m.id !== row.id)); throw e; }
    setMessages(prev => prev.map(m => m.id === row.id ? { ...m, _pending: false } : m));
    // Keep the old comment system in step so rolling back to the previous app loses nothing.
    if (role === "coach" && exerciseId && loc) {
      dbSaveCoachReply(athleteId, loc.week, loc.day, exerciseId, body);
      const exDef = findPlanExercise(plansRef.current[athleteId], loc.week, loc.day, exerciseId);
      updateProgress(athleteId, `w${loc.week}_d${loc.day}`, exerciseId, { _coachReply: body });
      if (exDef?.sharedDays?.length) updateProgress(athleteId, `shared_${exerciseId}`, exerciseId, { _coachReply: body });
    }
  }, []);
  const markMessagesRead = useCallback((ids) => {
    const role = sessionRoleRef.current === "athlete" ? "athlete" : "coach";
    const real = ids.filter(id => !String(id).startsWith("local-"));
    setMessages(prev => prev.map(m => ids.includes(m.id) ? { ...m, ...(role === "coach" ? { read_by_coach: true } : { read_by_athlete: true }) } : m));
    dbMarkMessagesRead(real, role);
  }, []);
  const markThreadDone = useCallback((athleteId, threadKey, done) => {
    const exId = threadKey === "general" ? null : threadKey;
    setMessages(prev => prev.map(m => m.athlete_id === athleteId && m.author === "athlete" && (m.exercise_id || null) === exId ? { ...m, done } : m));
    dbMarkThreadDone(athleteId, exId, done);
  }, []);

  // Clear a stale athlete session (athlete deleted from DB) — replaces the
  // old setSession(null)-during-render in the guard below. Only fires once
  // athletes have actually loaded, so it can't wipe a valid session mid-boot.
  React.useEffect(() => {
    if (loading || bootError) return;
    if (session?.role !== 'athlete') return;
    if (athletes.length === 0) return;
    if (!athletes.some(a => a.id === session.athleteId)) signOut();
  }, [loading, bootError, session?.role, session?.athleteId, athletes]);

  if (loading) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", ...mono, fontSize: 12, color: C.muted, background: C.black, flexDirection: "column", gap: 12 }}>
      <div style={{ ...bebas, fontSize: 28, letterSpacing: 2, color: C.white }}>ROCK POINT <span style={{ color: C.orange }}>COACHING</span></div>
      <div>Loading...</div>
    </div>
  );

  // Boot fetch failed — show a retry screen instead of hanging on "Loading..."
  if (bootError) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", ...mono, fontSize: 12, color: C.muted, background: C.black, flexDirection: "column", gap: 16, padding: 24, textAlign: "center" }}>
      <div style={{ ...bebas, fontSize: 28, letterSpacing: 2, color: C.white }}>ROCK POINT <span style={{ color: C.orange }}>COACHING</span></div>
      <div style={{ lineHeight: 1.6, maxWidth: 280 }}>Couldn't connect. Retrying automatically — or tap below.</div>
      <button onClick={() => { setLoading(true); setBootAttempt(n => n + 1); }}
        style={{ ...mono, fontSize: 13, padding: "12px 28px", borderRadius: 8, border: "none", background: C.orange, color: "#fff", cursor: "pointer" }}>
        Retry
      </button>
    </div>
  );

  if (!session) return <LoginScreen onLogin={(s) => { setLoading(true); setSession(s); }} />;

  // v44: visible when progress saves failed after retries (they also retry on reconnect)
  const saveToast = progressSaveFailures > 0 ? (
    <div role="alert" style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: "calc(20px + env(safe-area-inset-bottom, 0px))", zIndex: 2000, display: "flex", alignItems: "center", gap: 12, background: "#a33a2e", color: "#fff", borderRadius: 10, padding: "10px 14px", boxShadow: "0 6px 24px rgba(0,0,0,0.25)", maxWidth: "calc(100vw - 32px)", ...mono, fontSize: 12 }}>
      <span>⚠ {progressSaveFailures === 1 ? "1 change" : `${progressSaveFailures} changes`} not saved — check your connection.</span>
      <button onClick={retryFailedProgress} style={{ ...mono, fontSize: 11, padding: "6px 12px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.6)", background: "none", color: "#fff", cursor: "pointer", whiteSpace: "nowrap" }}>Retry</button>
    </div>
  ) : null;

  // v49: Messages panel (both roles)
  const msgAthletes = session.role === "athlete"
    ? athletes.filter(a => a.id === session.athleteId)
    : (session.isAdmin
      ? (showOthers ? athletes : athletes.filter(a => isMine(a) || a.id === msgView?.athleteId))
      : athletes.filter(a => a.coach_id === session.coachId));
  const messagesPanel = msgView ? (
    <MessagesPanel role={session.role === "athlete" ? "athlete" : "coach"} mobile={inboxMobile}
      athletes={msgAthletes} plans={plans} messages={messages}
      view={msgView} setView={v => setMsgView(v)} onClose={() => setMsgView(null)}
      onSend={sendMessage} onMarkRead={markMessagesRead} onMarkDone={markThreadDone} />
  ) : null;
  const openMessages = (athleteId, exerciseId, hint) => setMsgView({ athleteId: athleteId || null, threadKey: exerciseId || null, hint: hint || null });

  const viewAsAthlete = session.isAdmin && viewAsId ? athletes.find(a => a.id === viewAsId) : null;
  // Drawn over the coach view (which stays mounted, so going back keeps
  // the athlete you had open). The athlete view's own log-out button also
  // just closes this. Read receipts aren't marked (previewMode).
  const viewAsLayer = viewAsAthlete ? (() => {
    const vid = viewAsAthlete.id;
    return (
    <div style={{ position: "fixed", inset: 0, zIndex: 900, overflowY: "auto", WebkitOverflowScrolling: "touch", background: C.black }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 14px", paddingTop: "calc(8px + env(safe-area-inset-top, 0px))", background: C.orange, color: "#fff", ...mono, fontSize: 12 }}>
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Viewing as {viewAsAthlete.name}</span>
        <button onClick={() => setViewAsId(null)} style={{ ...mono, fontSize: 11, padding: "6px 12px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.7)", background: "none", color: "#fff", cursor: "pointer", whiteSpace: "nowrap" }}>Back to coach view</button>
      </div>
      <AthleteView key={vid} previewMode athlete={viewAsAthlete} plan={plans[vid]} progress={progress[vid] || {}}
      messages={messagesLoaded ? messages : undefined}
      onOpenMessages={(exId, hint) => openMessages(vid, exId, hint)}
      onProgressChange={(d, e, ep, cdk) => updateProgress(vid, d, e, ep, cdk)}
      darkMode={darkMode} onToggleDark={() => { const n = !darkMode; setDarkMode(n); try { localStorage.setItem("rp_dark", n?"1":"0"); } catch(_) {} }}
      onOverflowChange={(ov) => updateOverflow(vid, ov)}
      onEditExercise={(d, ex) => editExercise(vid, d, ex)}
      unreadReplies={[]}
      onReplySeen={() => {}}
      onLogout={() => setViewAsId(null)} />
    </div>);
  })() : null;

  if (session.role === "athlete") {
    const athlete = athletes.find(a => a.id === session.athleteId);
    // Guard: if athletes haven't loaded yet, show loading screen
    if (!athlete && athletes.length === 0) return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: C.black, flexDirection: 'column', gap: 12 }}>
        <div style={{ ...bebas, fontSize: 28, letterSpacing: 2, color: C.white }}>ROCK POINT <span style={{ color: C.orange }}>COACHING</span></div>
        <div style={{ ...mono, fontSize: 12, color: C.muted }}>Loading...</div>
      </div>
    );
    // Guard: athlete not found — clear session and show login.
    // The actual setSession(null) happens in the effect below (calling
    // setState during render is discouraged); here we just render nothing
    // for the single frame before that effect runs.
    if (!athlete) return null;
    return <>{saveToast}{messagesPanel}<InstallPrompt hidden={!!msgView} /><AthleteView athlete={athlete} plan={plans[session.athleteId]} progress={progress[session.athleteId] || {}}
      messages={messagesLoaded ? messages : undefined}
      onOpenMessages={(exId, hint) => openMessages(session.athleteId, exId, hint)}
      onProgressChange={(d, e, ep, cdk) => { dbTouchActivity(session.athleteId); updateProgress(session.athleteId, d, e, ep, cdk); }}
      darkMode={darkMode} onToggleDark={() => { const n = !darkMode; setDarkMode(n); try { localStorage.setItem("rp_dark", n?"1":"0"); } catch(_) {} }}
      onOverflowChange={(ov) => { dbTouchActivity(session.athleteId); updateOverflow(session.athleteId, ov); }}
      onEditExercise={(d, ex) => editExercise(session.athleteId, d, ex)}
      unreadReplies={messagesLoaded ? [] : athleteUnreadReplies}
      onReplySeen={(r) => {
        dbMarkReplyRead(r.id);
        setAthleteUnreadReplies(prev => prev.filter(x => x.id !== r.id));
        // clear the NEW badge on the card display state
        setProgress(prev => {
          const ap = { ...(prev[session.athleteId] || {}) };
          const dk = `w${r.plan_week}_d${r.plan_day}`;
          if (ap[dk]?.[r.exercise_id]) ap[dk] = { ...ap[dk], [r.exercise_id]: { ...ap[dk][r.exercise_id], _coachReplyUnread: false } };
          const sk = `shared_${r.exercise_id}`;
          if (ap[sk]?.[r.exercise_id]) ap[sk] = { ...ap[sk], [r.exercise_id]: { ...ap[sk][r.exercise_id], _coachReplyUnread: false } };
          return { ...prev, [session.athleteId]: ap };
        });
      }}
      onLogout={signOut} /></>;
  }

  // filter athletes by coach if sub-coach
  const visibleAthletes = session.isAdmin ? athletes : athletes.filter(a => a.coach_id === session.coachId);

  const inboxOverlay = showInbox ? (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 800, display: 'flex', alignItems: inboxMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: inboxMobile ? 0 : 20 }}
      onClick={() => setShowInbox(false)}>
      <div style={{ background: C.gray, border: `1px solid ${C.border}`, borderRadius: inboxMobile ? '14px 14px 0 0' : 12, width: '100%', maxWidth: inboxMobile ? 'none' : 520, maxHeight: inboxMobile ? '92dvh' : '80vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        onClick={e => e.stopPropagation()}>
        <div style={{ padding: inboxMobile ? '16px 16px 12px' : '20px 24px 16px', borderBottom: `1px solid ${C.border}`, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ ...bebas, fontSize: 22, color: C.white }}>Athlete Notes</div>
            {inboxAthleteId && (
              <button onClick={async () => {
                setInboxAthleteId(null);
                const all = await dbGetAllComments();
                const grouped = {};
                all.forEach(cc => { (grouped[cc.athlete_id] = grouped[cc.athlete_id] || []).push(cc); });
                setAthleteComments(grouped);
              }} style={{ ...mono, fontSize: 11, color: C.orange, background: 'none', border: 'none', cursor: 'pointer', padding: 0, marginTop: 2 }}>
                ‹ All athletes
              </button>
            )}
            {inboxAthleteId && <div style={{ ...mono, fontSize: 11, color: C.muted, marginTop: 2 }}>{athletes.find(a => a.id === inboxAthleteId)?.name}</div>}
          </div>
          <button onClick={() => setShowInbox(false)} style={{ background: 'none', border: 'none', color: C.muted, fontSize: 22, cursor: 'pointer', lineHeight: 1 }}>✕</button>
        </div>
        <div style={{ overflowY: 'auto', flex: 1, padding: inboxMobile ? '12px 14px calc(16px + env(safe-area-inset-bottom, 0px))' : '16px 24px', WebkitOverflowScrolling: 'touch' }}>
          {/* v28: athlete-separated inbox. Unscoped = list of athletes with
              unread counts + latest note preview; tap opens that athlete's
              thread (and marks their notes read, same as before). */}
          {!inboxAthleteId && (() => {
            const rows = Object.entries(athleteComments)
              .map(([aid, comments]) => {
                const notes = comments.filter(c => c.author === 'athlete');
                if (!notes.length) return null;
                const unread = notes.filter(c => !c.read_by_coach).length;
                const latest = notes[0]; // rows arrive newest-first
                return { aid, name: athletes.find(a => a.id === aid)?.name || aid, count: notes.length, unread, latest };
              })
              .filter(Boolean)
              .sort((a, b) => (b.unread - a.unread) || String(b.latest.created_at).localeCompare(String(a.latest.created_at)));
            if (!rows.length) return <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: 'center', padding: 32 }}>No athlete notes yet.</div>;
            return rows.map(r => (
              <button key={r.aid} onClick={async () => {
                setInboxAthleteId(r.aid);
                await dbMarkCommentsReadByCoach(r.aid);
                setUnreadComments(prev => prev.filter(c => c.athlete_id !== r.aid));
                setAthleteComments(prev => ({ ...prev, [r.aid]: (prev[r.aid] || []).map(c => c.author === 'athlete' ? { ...c, read_by_coach: true } : c) }));
              }} style={{ display: 'block', width: '100%', textAlign: 'left', background: C.gray2, border: `1px solid ${r.unread ? C.orange : C.border}`, borderRadius: 8, padding: '13px 14px', marginBottom: 10, cursor: 'pointer' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ ...bebas, fontSize: 16, color: C.white }}>{r.name}</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {r.unread > 0 && <span style={{ ...mono, fontSize: 10, background: C.orange, color: '#fff', borderRadius: 10, padding: '2px 8px' }}>{r.unread} new</span>}
                    <span style={{ ...mono, fontSize: 10, color: C.muted }}>{r.count} note{r.count === 1 ? '' : 's'} ›</span>
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 5 }}>
                  <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: C.muted, fontStyle: 'italic', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>📝 {r.latest.body}</div>
                  {r.latest.created_at && <span style={{ ...mono, fontSize: 9, color: C.muted, whiteSpace: 'nowrap', flexShrink: 0 }}>{fmtCommentTime(r.latest.created_at)}</span>}
                </div>
              </button>
            ));
          })()}
          {inboxAthleteId && Object.entries(athleteComments).filter(([aid]) => aid === inboxAthleteId).length === 0 && <div style={{ ...mono, fontSize: 12, color: C.muted, textAlign: 'center', padding: 32 }}>No athlete notes yet.</div>}
          {inboxAthleteId && Object.entries(athleteComments).filter(([aid]) => aid === inboxAthleteId).map(([aid, comments]) => {
            const aName = athletes.find(a => a.id === aid)?.name || aid;
            const plan = plans[aid];
            // Dedupe by exercise: duplicate rows can exist from a past
            // double-save race; rows arrive newest-first, keep the first.
            const seenEx = new Set();
            const notes = comments.filter(c => {
              if (c.author !== 'athlete') return false;
              if (seenEx.has(c.exercise_id)) return false;
              seenEx.add(c.exercise_id);
              return true;
            });
            if (!notes.length) return null;
            return (
              <div key={aid} style={{ marginBottom: 24 }}>
                {!inboxAthleteId && <div style={{ ...bebas, fontSize: 16, color: C.orange, marginBottom: 10 }}>{aName}</div>}
                {notes.map(c => {
                  const wk = plan?.weeks?.[c.plan_week]; const dy = wk?.days?.[c.plan_day];
                  const ex = findPlanExercise(plan, c.plan_week, c.plan_day, c.exercise_id);
                  const reply = comments.find(r => r.author === 'coach' && r.exercise_id === c.exercise_id);
                  return (
                    <div key={c.id} style={{ background: C.gray2, border: `1px solid ${!c.read_by_coach ? C.orange : C.border}`, borderRadius: 8, padding: '12px 14px', marginBottom: 10 }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 6 }}>
                        <div style={{ ...mono, fontSize: 9, color: C.muted, textTransform: 'uppercase', letterSpacing: 1 }}>
                          {!inboxAthleteId && <span style={{ color: C.orange }}>{aName} · </span>}{wk?.label || `Week ${c.plan_week + 1}`} · {dy?.label || `Day ${c.plan_day + 1}`} · {ex?.text || ex?.name || "Removed exercise"}
                        </div>
                        {c.created_at && <span style={{ ...mono, fontSize: 9, color: C.muted, whiteSpace: 'nowrap', flexShrink: 0 }} title={new Date(c.created_at).toLocaleString()}>{fmtCommentTime(c.created_at)}</span>}
                      </div>
                      <div style={{ fontSize: 13, color: C.purple, fontStyle: 'italic', marginBottom: reply ? 10 : 8, lineHeight: 1.5 }}>📝 {c.body}</div>
                      {reply ? (
                        <div style={{ fontSize: 12, color: C.orange, lineHeight: 1.5, paddingTop: 8, borderTop: `1px solid ${C.border}` }}>
                          💬 You: {reply.body}
                          {/* v28: read receipt — read_by_athlete was tracked in the DB but never shown */}
                          <span style={{ ...mono, fontSize: 9, marginLeft: 8, padding: '2px 7px', borderRadius: 5, whiteSpace: 'nowrap', ...(reply.read_by_athlete ? { color: '#2aaa5e', background: 'rgba(42,170,94,0.1)', border: '1px solid rgba(42,170,94,0.3)' } : { color: C.muted, background: 'none', border: `1px solid ${C.border}` }) }}>
                            {reply.read_by_athlete ? '✓ Seen' : 'Not seen yet'}
                          </span>
                        </div>
                      ) : (() => {
                        const draft = replyDrafts[c.id] || '';
                        const saving = replySavingId === c.id;
                        const setResolved = async (val) => {
                          const { error } = await sb.from('exercise_comments').update({ resolved: val, read_by_coach: true }).eq('id', c.id);
                          if (error) { alert("Resolve failed — if you haven't yet, run this in Supabase SQL Editor:\n\nalter table exercise_comments add column if not exists resolved boolean default false;"); return; }
                          setAthleteComments(prev => ({ ...prev, [aid]: (prev[aid] || []).map(x => x.id === c.id ? { ...x, resolved: val, read_by_coach: true } : x) }));
                          setUnreadComments(prev => prev.filter(x => x.id !== c.id));
                        };
                        if (c.resolved) return (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 8, borderTop: `1px solid ${C.border}` }}>
                            <span style={{ ...mono, fontSize: 10, color: '#2aaa5e', background: 'rgba(42,170,94,0.1)', border: '1px solid rgba(42,170,94,0.3)', borderRadius: 5, padding: '4px 9px' }}>✓ Resolved — no reply needed</span>
                            <button onClick={() => setResolved(false)} style={{ ...mono, fontSize: 10, background: 'none', border: 'none', color: C.muted, cursor: 'pointer', textDecoration: 'underline', padding: 0 }}>Reply instead</button>
                          </div>
                        );
                        return (
                        <div>
                          <textarea value={draft} onChange={e => setReplyDrafts(prev => ({ ...prev, [c.id]: e.target.value }))} placeholder='Reply to athlete...' rows={2}
                            style={{ width: '100%', background: C.gray, border: `1px solid ${C.border}`, borderRadius: 6, padding: '8px 10px', color: C.white, fontSize: inboxMobile ? 16 : 12, outline: 'none', resize: 'none', fontFamily: "'Plus Jakarta Sans',sans-serif", boxSizing: 'border-box', marginBottom: 6 }} />
                          <button disabled={saving || !draft.trim()} onClick={async () => {
                            if (!draft.trim()) return;
                            setReplySavingId(c.id);
                            await dbSaveCoachReply(aid, c.plan_week, c.plan_day, c.exercise_id, draft.trim());
                            const updated = await dbGetCommentsForAthlete(aid);
                            setAthleteComments(prev => ({ ...prev, [aid]: updated }));
                            const dk = `w${c.plan_week}_d${c.plan_day}`;
                            // v44: only the reply field — the coach's copy of this entry may be stale
                            updateProgress(aid, dk, c.exercise_id, { _coachReply: draft.trim() });
                            if (ex?.sharedDays?.length) {
                              const sk = `shared_${c.exercise_id}`;
                              updateProgress(aid, sk, c.exercise_id, { _coachReply: draft.trim() });
                            }
                            setReplyDrafts(prev => { const n = { ...prev }; delete n[c.id]; return n; });
                            setReplySavingId(null);
                          }} style={{ ...mono, fontSize: 11, padding: '7px 14px', borderRadius: 6, border: 'none', background: draft.trim() ? C.orange : C.gray3, color: '#fff', cursor: draft.trim() ? 'pointer' : 'default' }}>
                            {saving ? 'Sending...' : 'Send Reply'}
                          </button>
                          <button onClick={() => setResolved(true)} title="Acknowledge without replying — the note stays on the exercise"
                            style={{ ...mono, fontSize: 11, padding: '7px 14px', borderRadius: 6, border: `1px solid ${C.border}`, background: 'none', color: C.muted, cursor: 'pointer', marginLeft: 8 }}>
                            ✓ Resolve
                          </button>
                        </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  ) : null;

  const myIdSet = new Set(athletes.filter(isMine).map(a => a.id));
  return <>{saveToast}{viewAsLayer}{messagesPanel}<CoachDashboard
    messages={messagesLoaded ? messages : undefined}
    onOpenMessages={openMessages}
    athletes={visibleAthletes} allAthletes={athletes} plans={plans} progress={progress} credentials={credentials}
    coaches={coaches} isAdmin={session.isAdmin} coachId={session.coachId || null}
    templates={templates}
    onSaveTemplate={saveTemplate}
    onDeleteTemplate={deleteTemplate}
    onUpdateCredentials={setCredentials}
    onPlanChange={updatePlan}
    onPublish={publishWeeks}
    unreadComments={(messagesLoaded ? messages.filter(m => m.author === "athlete" && !m.read_by_coach) : unreadComments).filter(m => !session.isAdmin || showOthers || myIdSet.has(m.athlete_id))}
    showOthers={showOthers} onToggleOthers={toggleShowOthers} isMine={isMine} onSaveMyOverrides={saveMyOverrides}
    onViewAsAthlete={session.isAdmin ? (id) => { setMsgView(null); setViewAsId(id); } : undefined}
    onOpenInbox={(athleteId) => openMessages(athleteId || null) /* v49: the inbox is now Messages */}
    onProgressChange={updateProgress}
    onResetProgress={async (id) => {
      await sb.from("progress").upsert({ athlete_id: id, data: {} });
      setProgress(prev => ({ ...prev, [id]: {} }));
    }}
    darkMode={darkMode} onToggleDark={() => { const n = !darkMode; setDarkMode(n); try { localStorage.setItem("rp_dark", n?"1":"0"); } catch(_) {} }}
    onOverflowChange={updateOverflow}
    onEditExercise={editExercise}
    onAddAthlete={addAthlete}
    onUpdateAthlete={updateAthlete}
    onDeleteAthlete={deleteAthlete}
    onAddCoach={addCoach}
    onDeleteCoach={deleteCoach}
    onUpdateCoach={updateCoach}
    onLogout={signOut}
    saved={saved}
  /></>;

  // Inbox rendered as overlay when showInbox is true — NOT an early return (Rules of Hooks)
}

export default function App() {
  return <AppErrorBoundary><AppInner /></AppErrorBoundary>;
}
