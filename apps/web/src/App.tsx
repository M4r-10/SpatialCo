import { inchesToMm } from "@spatialco/engine";

export function App() {
  return (
    <main style={{ fontFamily: "system-ui", padding: 24 }}>
      <h1>Room Planner</h1>
      <p>Scaffold is running. Default walkway minimum: {inchesToMm(30)} mm.</p>
    </main>
  );
}
