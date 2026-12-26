import React from 'react'
import ReactDOM from 'react-dom/client'
import App, { CoachPlanEditor, MobileCoachPlanEditor } from './App.jsx'

// TEMP test harness (throwaway branch, never merged): coach plan editor with
// made-up data; the archive is kept in this browser's localStorage only.
function Harness() {
  const mobile = new URLSearchParams(location.search).has('mobile');
  const [plan, setPlan] = React.useState({
    weeks: [{ label: "Week 1", days: [{ label: "Day 1", exercises: [{ id: "e1", text: "Weighted Pull-Ups", category: "Strength (pull-ups, rows, etc.)", sets: "3x5" }] }] }],
    published: [0], blockStart: "2026-11-02", blockEnd: "2026-12-20",
    blockNotes: "# **Base 1** (test overview)\n\nThis block builds your base. Keep sessions around 70% effort.\n\n- Point one\n- Point two",
    blockImageUrl: null, blockOverviewCreatedAt: "2026-11-02",
  });
  const props = { athlete: { id: "harness", name: "Test Athlete" }, plan, onPlanChange: p => { console.log("plan", JSON.stringify({ blockNotes: p.blockNotes, blockOverviewCreatedAt: p.blockOverviewCreatedAt, blockOverviewShowNew: p.blockOverviewShowNew })); setPlan(p); },
    onPublish: () => {}, sharedWeekIdx: 0, setSharedWeekIdx: () => {}, sharedDay: 0, setSharedDay: () => {}, athleteProgress: {}, coachKey: "admin", templates: [], onSaveTemplate: () => {} };
  return mobile ? <MobileCoachPlanEditor {...props} /> : <CoachPlanEditor {...props} />;
}
const isHarness = new URLSearchParams(location.search).has('harness');
ReactDOM.createRoot(document.getElementById('root')).render(isHarness ? <Harness /> : <React.StrictMode><App /></React.StrictMode>)
