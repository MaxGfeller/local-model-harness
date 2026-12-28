import assert from "node:assert/strict";
import { test } from "node:test";
import { LoopDetector } from "../src/loop-detector.js";

test("stream alerts ignore chunk boundaries, reset between steps and separate channels", () => {
  const text = "I should examine that assumption again. ".repeat(60);
  for (const size of [1, 13, text.length]) {
    const detector = new LoopDetector();
    const alerts = [];
    for (let i = 0; i < text.length; i += size) {
      const alert = detector.observe({ type: "reasoning.delta", text: text.slice(i, i + size) });
      if (alert) alerts.push(alert);
    }
    assert.deepEqual(alerts, ["reasoning"]);
    assert.equal(detector.observe({ type: "text.delta", text }), "text");
    detector.observe({ type: "step.start", stepNumber: 2 });
    assert.equal(detector.observe({ type: "reasoning.delta", text: text.slice(0, 400) }), undefined);
    assert.equal(detector.observe({ type: "text.delta", text: text.slice(0, 400) }), undefined);
  }
});

test("long ordinary output and a changing series of results do not trigger", () => {
  const detector = new LoopDetector();
  const text = Array.from({ length: 1500 }, (_, i) => "check " + i).join(" ");
  assert.equal(detector.observe({ type: "text.delta", text }), undefined);
  for (let i = 0; i < 20; i++) assert.equal(action(detector, "test", i), undefined);
});

function action(detector: LoopDetector, command: string, output = 0) {
  const call = { toolName: "bash", toolCallId: "id" };
  detector.observe({ ...call, type: "tool.start", input: { command } });
  return detector.observe({ ...call, type: "tool.done", output });
}

test("four unchanged action cycles produce one alert until progress", () => {
  const detector = new LoopDetector();
  for (const sequence of [["test"], ["read", "test"], ["read", "test", "list"]]) {
    action(detector, "changed");
    const alerts = Array.from({ length: 6 }, () => sequence).flat().map(c => action(detector, c));
    assert.equal(alerts.indexOf("tools"), 4 * sequence.length - 1);
    assert.equal(alerts.filter(Boolean).length, 1);
  }
});
