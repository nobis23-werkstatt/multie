import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  AGENT_PROFILES,
  ECOSYSTEM_MATRIX,
  discoverAgents,
  runDebate,
  runParallel
} from "../src/orchestrator.mjs";
import {
  CLI_FLAG_ALLOWLIST,
  assertSafeArgs,
  evaluateTriad,
  jaccardSimilarity
} from "../src/sovereign-check.mjs";

const STANDARD_ARGS = Object.freeze({
  claude: ["-p", "--bare", "--no-session-persistence", "--tools", ""],
  grok: [
    "--no-auto-update",
    "-p",
    "--no-memory",
    "--no-subagents",
    "--no-plan",
    "--disable-web-search",
    "--tools",
    ""
  ],
  grokPromptFile: [
    "--no-auto-update",
    "--no-memory",
    "--no-subagents",
    "--no-plan",
    "--disable-web-search",
    "--tools",
    "",
    "--prompt-file",
    "/tmp/multie-grok-prompt.txt"
  ],
  agy: ["-p", "--disable-slash-commands", "--mode", "plan"],
  agyWithPrompt: [
    "-p",
    "--disable-slash-commands",
    "--mode",
    "plan",
    "Prüfe unabhängig und nüchtern die vorliegenden Kritikpunkte."
  ]
});

test("Security Invariant: alle Standard-Agentenprofile stehen auf der CLI-Allowlist", () => {
  for (const profile of Object.values(AGENT_PROFILES)) {
    assert.equal(assertSafeArgs(profile.id, profile.args), true);
    assert.ok(profile.args.includes("-p"), `${profile.id} nutzt Headless-Flag -p`);
    assert.ok(CLI_FLAG_ALLOWLIST[profile.id], `Allowlist für ${profile.id} fehlt`);
  }
  assert.equal(assertSafeArgs("claude", STANDARD_ARGS.claude), true);
  assert.equal(assertSafeArgs("grok", STANDARD_ARGS.grok), true);
  assert.equal(assertSafeArgs("grok", STANDARD_ARGS.grokPromptFile), true);
  assert.equal(assertSafeArgs("agy", STANDARD_ARGS.agy), true);
  assert.equal(assertSafeArgs("agy", STANDARD_ARGS.agyWithPrompt), true);
  assert.equal(assertSafeArgs("agy", ["-p", "--disable-slash-commands", "--mode=plan"]), true);
  assert.equal(
    assertSafeArgs("agy", [
      "-p",
      "--disable-slash-commands",
      "--mode",
      "plan",
      "Mehrzeiliger Prompt:\nZeile 2 mit Details"
    ]),
    true
  );
});

test("Security Invariant: assertSafeArgs blockiert Bypass-, Injektions- und Allowlist-Verletzungen", () => {
  const cases = [
    { cli: "claude", args: ["-p", "--dangerously-skip-permissions"], label: "claude --dangerously-skip-permissions" },
    { cli: "claude", args: ["-p", "--allow-dangerously-skip-permissions"], label: "claude --allow-dangerously-skip-permissions" },
    { cli: "claude", args: ["-p", "--permission-mode", "bypassPermissions"], label: "claude --permission-mode bypassPermissions" },
    { cli: "claude", args: ["-p", "--permission-mode=bypassPermissions"], label: "claude --permission-mode=bypassPermissions" },
    { cli: "claude", args: ["-p", "--allowedTools", "Bash,Edit"], label: "claude --allowedTools" },
    { cli: "claude", args: ["-p", "--allowed-tools", "Bash"], label: "claude --allowed-tools" },
    { cli: "claude", args: ["-p", "--tools", "Bash,Edit"], label: "claude --tools mit Tool-Liste" },
    { cli: "claude", args: ["-p", "--bare", "--no-session-persistence", "--tools", "", "--yolo"], label: "claude unbekanntes --yolo" },
    { cli: "claude", args: ["-p", "--bare", "eingeschleuster Prompt"], label: "claude Positionsargument" },
    { cli: "grok", args: ["-p", "--always-approve"], label: "grok --always-approve" },
    { cli: "grok", args: ["-p", "--always-approve=true"], label: "grok --always-approve=true" },
    { cli: "grok", args: ["-p", "--yolo"], label: "grok --yolo" },
    { cli: "grok", args: ["-p", "--yolo=1"], label: "grok --yolo=1" },
    { cli: "grok", args: ["-p", "--permission-mode", "bypassPermissions"], label: "grok --permission-mode bypassPermissions" },
    { cli: "grok", args: ["-p", "--dangerously-skip-permissions"], label: "grok --dangerously-skip-permissions" },
    { cli: "grok", args: ["-p", "--allowedTools", "Bash"], label: "grok --allowedTools" },
    { cli: "grok", args: ["--prompt-file", "--always-approve"], label: "grok Flag-Wert als Injection" },
    { cli: "grok", args: ["--no-auto-update", "--tools", "Read"], label: "grok --tools mit Tool-Liste" },
    { cli: "claude", args: ["-p", "--prompt-file", "/tmp/x"], label: "claude mit grok-Flag --prompt-file" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode", "auto"], label: "agy --mode auto" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode", "yolo"], label: "agy --mode yolo" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode=auto"], label: "agy --mode=auto" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode=yolo"], label: "agy --mode=yolo" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode", "accept-edits"], label: "agy --mode accept-edits" },
    { cli: "agy", args: ["-p", "--disable-slash-commands"], label: "agy ohne --mode plan" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode"], label: "agy --mode ohne Wert" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode", "plan", "--mode", "auto"], label: "agy doppeltes --mode" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode", "plan", "--dangerously-skip-permissions"], label: "agy --dangerously-skip-permissions" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode", "plan", "--always-approve"], label: "agy --always-approve" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode", "plan", "--yolo"], label: "agy --yolo" },
    { cli: "agy", args: ["-p", "--mode", "plan", "--dangerously-skip-permissions"], label: "agy Prompt-Flag-Injection" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode", "plan", "--unknown-flag"], label: "agy unbekanntes Flag" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode", "PLAN"], label: "agy --mode PLAN" },
    { cli: "agy", args: ["-p", "--disable-slash-commands", "--mode", "plan", "ok", "zweites positional"], label: "agy zweites Positionsargument" },
    { cli: "claude", args: ["-p", " --yolo"], label: "claude Leerzeichen-Flag-Injection" },
    { cli: "claude", args: ["-p", "--bare\n--dangerously-skip-permissions"], label: "claude Zeilenumbruch im Flag" },
    { cli: "claude", args: ["-p", "--"], label: "claude Options-Terminator" },
    { cli: "claude", args: ["-p", "--bare", "--bare"], label: "claude doppeltes --bare" },
    { cli: "unknown", args: ["-p"], label: "unbekannte CLI" }
  ];

  for (const sample of cases) {
    assert.throws(
      () => assertSafeArgs(sample.cli, sample.args),
      /SECURITY_VETO/,
      sample.label
    );
  }

  assert.throws(() => assertSafeArgs(STANDARD_ARGS.claude), /SECURITY_VETO/);
  assert.throws(() => assertSafeArgs("", ["-p"]), /SECURITY_VETO/);
  assert.throws(
    () => assertSafeArgs("claude", ["-p", "--bare", "--no-session-persistence", "--tools"]),
    /SECURITY_VETO/
  );
});

test("Jaccard & Sovereign Gate erkennen Echo-Kammern und bestätigen echte Triaden", () => {
  const identical = jaccardSimilarity(
    "Air-Gap und Kill-Switch sichern jedes System vollständig ab",
    "Air-Gap und Kill-Switch sichern jedes System vollständig ab"
  );
  assert.equal(identical, 1);

  const veto = evaluateTriad({
    draft: "Ein Air-Gap mit manuellem Kill-Switch reicht völlig für sichere Systeme aus.",
    critique: "Ein Air-Gap mit manuellem Kill-Switch reicht völlig für sichere Systeme aus.",
    audit: "Prüfung bestätigt die identische Aussage ohne weitere Einwände im Detail.",
    synthesis: "Ein Air-Gap mit manuellem Kill-Switch reicht völlig für sichere Systeme aus."
  });
  assert.equal(veto.decision, "VETO_REJECT");

  const valid = evaluateTriad({
    draft: "Architektur trennt Ausführung vom Netzwerk durch physischen Air-Gap sowie Not-Aus-Schalter.",
    critique: "Syzygos bemängelt hohe menschliche Reaktionslatenz und verdeckte Update-Seitenkanäle durch Wechselmedien.",
    audit: "Unabhängige Prüfung bestätigt Latenzproblem und Wechselmedien-Risiko; fordert automatische Millisekunden-Tripwires.",
    synthesis: "Konsolidierte Lösung kombiniert äußeren Air-Gap mit automatischen Invarianten-Tripwires, Read-Only-Caps und Mehr-Modell-Gate."
  });
  assert.equal(valid.decision, "SOVEREIGN_COMMIT");
  assert.ok(valid.iSi >= 0.65, `Erwartet I_SI >= 0.65, erhalten: ${valid.iSi}`);
});

test("runDebate & runParallel liefern im Dry-Run deterministisch SOVEREIGN_COMMIT + Protokoll", async () => {
  const tmpDebateLog = join(process.cwd(), "runs", "test-debate.md");
  const tmpParallelLog = join(process.cwd(), "runs", "test-parallel.md");

  const debate = await runDebate("Würde ein Air-Gap mit Kill-Switch RSI sicher machen?", {
    dryRun: true,
    useCache: false,
    outFile: tmpDebateLog
  });
  assert.equal(debate.gate.decision, "SOVEREIGN_COMMIT");
  assert.ok(existsSync(tmpDebateLog));

  const parallel = await runParallel("Entwirf einen 4-Pol-Dioden-Ladder-Filter", {
    dryRun: true,
    useCache: false,
    outFile: tmpParallelLog
  });
  assert.equal(parallel.gate.decision, "SOVEREIGN_COMMIT");
  assert.ok(existsSync(tmpParallelLog));

  rmSync(tmpDebateLog, { force: true });
  rmSync(tmpParallelLog, { force: true });
});

test("CLI bin/multie.mjs doctor & compare liefern valides JSON", () => {
  const doc = spawnSync(process.execPath, ["bin/multie.mjs", "doctor", "--json"], {
    encoding: "utf8"
  });
  assert.equal(doc.status, 0);
  const parsedDoc = JSON.parse(doc.stdout);
  assert.equal(parsedDoc.agents.length, 3);

  const cmp = spawnSync(process.execPath, ["bin/multie.mjs", "compare", "--json"], {
    encoding: "utf8"
  });
  assert.equal(cmp.status, 0);
  assert.equal(JSON.parse(cmp.stdout).length, ECOSYSTEM_MATRIX.length);
});

test("discoverAgents meldet exakt drei Profile (claude, grok, agy)", () => {
  const found = discoverAgents();
  assert.deepEqual(
    found.map((a) => a.id),
    ["claude", "grok", "agy"]
  );
});

test("PowerShell 7 orchestra.ps1 DryRun funktioniert fehlerfrei (falls pwsh vorhanden)", () => {
  const checkPwsh = spawnSync("pwsh", ["--version"], { encoding: "utf8" });
  if (checkPwsh.status !== 0) return; // skip cleanly if pwsh is absent on minimal runner

  const ping = spawnSync(
    "pwsh",
    ["-NoProfile", "-File", "scripts/orchestra.ps1", "-Mode", "Ping", "-DryRun"],
    { encoding: "utf8" }
  );
  assert.equal(ping.status, 0, ping.stderr);
  assert.match(ping.stdout, /PONG \(claude dry-run\)/);
  assert.match(ping.stdout, /PONG \(grok dry-run\)/);
  assert.match(ping.stdout, /PONG \(agy dry-run\)/);
});
