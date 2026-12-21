import React from 'react'
import ReactDOM from 'react-dom/client'
import App, { AthleteView } from './App.jsx'

// TEMP test harness (throwaway branch, never merged): renders the athlete
// view with made-up data so the overview UI can be checked without signing in.
function Harness() {
  const today = new Date().toISOString().slice(0, 10);
  const para = "This block builds your base. Keep every session at about 70% effort, focus on clean movement, and rest fully between sets. ";
  const [progress, setProgress] = React.useState({});
  const plan = {
    weeks: [{ label: "Week 1", days: [{ label: "Day 1", exercises: [{ id: "e1", text: "Weighted Pull-Ups", category: "Strength (pull-ups, rows, etc.)", sets: "3x5" }, { id: "e2", text: "4x4s", category: "ARC / Endurance", sets: "1" }] }] }],
    published: [0], blockStart: today, blockEnd: "",
    blockNotes: "# **Base Block** (test overview)\n\n" + Array.from({ length: 12 }, (_, i) => `**Part ${i + 1}.** ` + para.repeat(2)).join("\n\n") + "\n\nEnd of the overview.",
    blockImageUrl: null,
    blockOverviewShowNew: true, blockOverviewNotifyAt: "2026-12-21T20:30:00.000Z",
    blockOverviewCreatedAt: "2026-12-14",
  };
  return <AthleteView athlete={{ id: "harness", name: "Test Athlete" }} plan={plan} progress={progress}
    onProgressChange={(k, f, v) => { console.log("progress", k, f, JSON.stringify(v)); setProgress(p => ({ ...p, [k]: { ...(p[k] || {}), [f]: v } })); }}
    onOverflowChange={() => {}} onEditExercise={() => {}} onLogout={() => {}} sharedWeekIdx={0} setSharedWeekIdx={() => {}} sharedDay={0} setSharedDay={() => {}} darkMode={true} onToggleDark={() => {}} messages={[]} />;
}
const isHarness = new URLSearchParams(location.search).has('harness');
ReactDOM.createRoot(document.getElementById('root')).render(isHarness ? <Harness /> : <React.StrictMode><App /></React.StrictMode>)
