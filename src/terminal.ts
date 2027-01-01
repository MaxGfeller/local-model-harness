import { LoopDetector } from "./loop-detector.js";
import {
  CombinedAutocompleteProvider,
  Container,
  Editor,
  Loader,
  ProcessTerminal,
  Text,
  TuiMainScreen,
  matchesKey,
  replaceControlCharacters,
} from "@earendil-works/pi-tui";
import { AISDKError } from "ai";
import type { ToolCallInfo } from "@openharness/core";
import { Evidence, sendTurn } from "./verification.js";
import { createSession } from "./agent.js";
import { createModel, type Provider } from "./model.js";
import { accent, editorTheme, muted } from "./theme.js";
import { changePreview, Transcript } from "./transcript.js";

const commands = [
  { name: "clear", description: "Start a fresh conversation" },
  { name: "exit", description: "Close the harness" },
];

export function startTerminal(
  directory: string,
  provider: Provider,
  modelName: string,
  maxSteps: number,
) {
  const model = createModel(provider, modelName);
  const ui = new TuiMainScreen(new ProcessTerminal());
  const transcript = new Transcript();
  const controls = new Container();
  const editor = new Editor(ui, editorTheme, { paddingX: 1 });
  editor.setAutocompleteProvider(new CombinedAutocompleteProvider(commands, directory));

  const title =
    accent.bold("◆ Local Harness") +
    muted(`  /  ${provider}  /  `) +
    replaceControlCharacters(modelName);
  ui.addChild(new Text(title + "\n" + muted(replaceControlCharacters(directory)), 1, 1));
  ui.addChild(transcript);
  ui.addChild(controls);

  let turn: AbortController | undefined;
  let answer: ((allowed: boolean) => void) | undefined;
  let session = createSession(directory, model, confirmChange, maxSteps);

  function showEditor() {
    controls.clear();
    controls.addChild(editor);
    controls.addChild(
      new Text(
        muted("Enter send  ·  Ctrl+J newline  ·  ↑ history  ·  / commands  ·  Ctrl+C exit"),
        1,
        0,
      ),
    );
    ui.setFocus(editor);
    ui.requestRender();
  }

  // A single model step can request multiple changes concurrently. Give each
  // one its own decision, and discard queued prompts when the turn is stopped.
  let queue = Promise.resolve();
  function confirmChange(call: ToolCallInfo) {
    const current = turn;
    const decision = queue.then(() => {
      if (!current || current.signal.aborted || current !== turn) return false;
      return new Promise<boolean>((resolve) => {
        const preview = changePreview(call);
        controls.addChild(preview);
        ui.requestRender();
        answer = (allowed) => {
          answer = undefined;
          controls.removeChild(preview);
          ui.requestRender();
          resolve(allowed);
        };
      });
    });
    queue = decision.then(() => {});
    return decision;
  }

  async function send(prompt: string) {
    const controller = new AbortController();
    turn = controller;
    transcript.begin(prompt);
    ui.setFocus(null);
    controls.clear();
    const loader = new Loader(ui, accent, muted, "Working  ·  Esc cancel");
    controls.addChild(loader);

    // streamText logs SDK errors to stderr as well as emitting them. Let the
    // transcript render those errors once without corrupting the active screen.
    const logError = console.error;
    console.error = (...args) => {
      if (args.length !== 1 || !AISDKError.isInstance(args[0])) logError(...args);
    };
    try {
      const evidence = new Evidence();
      const events = sendTurn(session, prompt, evidence, controller.signal);
      const detector = new LoopDetector();
      let announcedFollowUp = 0;
      for await (const event of events) {
        if (controller.signal.aborted) continue;
        if (evidence.continuations > announcedFollowUp) {
          announcedFollowUp = evidence.continuations;
          if (evidence.review === "summary") {
            transcript.notice("Summarizing changes and remaining issues…");
          } else if (evidence.review === "final") {
            transcript.notice("Checking the saved result against the original requirements…");
          } else if (evidence.review === "caller") {
            transcript.notice("Checking an untested case from the caller’s perspective…");
          } else if (announcedFollowUp === 2) {
            transcript.notice("Output limit reached twice. Trying smaller writes.");
          } else {
            transcript.notice("Output limit reached. Resuming…");
          }
        }
        const loop = detector.observe(event);
        if (loop) {
          transcript.notice("Possible loop (" + loop + "). Press Esc to stop this turn.");
          ui.requestRender();
        }
        if (event.type === "reasoning.delta") continue;
        if (event.type === "step.start")
          loader.setMessage(`Step ${event.stepNumber}${Number.isFinite(maxSteps) ? "/" + maxSteps : ""}  ·  Esc cancel`);
        if (event.type === "retry") loader.setMessage(`Retry ${event.attempt}  ·  Esc cancel`);
        transcript.append(event);
        ui.requestRender();
      }
    } catch (error) {
      if (!controller.signal.aborted) transcript.notice(String(error));
    } finally {
      console.error = logError;
      transcript.finish();
      if (controller.signal.aborted) transcript.notice("Cancelled. Completed changes are kept.");
      answer?.(false);
      loader.stop();
      turn = undefined;
      showEditor();
    }
  }

  editor.onSubmit = (prompt) => {
    if (!prompt || turn) return;
    if (prompt === "/exit") return ui.stop();
    if (prompt === "/clear") {
      session = createSession(directory, model, confirmChange, maxSteps);
      transcript.clear();
      ui.requestRender();
      return;
    }
    editor.addToHistory(prompt);
    void send(prompt);
  };

  ui.addInputListener((key) => {
    const interrupt = matchesKey(key, "ctrl+c");
    if (turn) {
      if (interrupt || matchesKey(key, "escape")) {
        turn.abort();
        answer?.(false);
      } else if (answer && (matchesKey(key, "y") || matchesKey(key, "n"))) {
        answer(matchesKey(key, "y"));
      }
      return { consume: true };
    }
    if (interrupt || matchesKey(key, "ctrl+d")) {
      ui.stop();
      return { consume: true };
    }
    return undefined;
  });

  showEditor();
  ui.start();
}
